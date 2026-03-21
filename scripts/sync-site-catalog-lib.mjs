import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";

const FILE_PATTERN = /^(\d+)_([^]+)\.lua$/i;
const APP_DETAILS_URL = "https://store.steampowered.com/api/appdetails";
const steamMetaCache = new Map();
const FALLBACK_GAME_NAMES = {
  "333600": "NEKOPARA Vol.1",
  "385800": "NEKOPARA Vol.0",
  "899970": "NEKOPARA Extra",
  "947650": "NEKOPARA Vol.1",
  "947660": "NEKOPARA Vol.2"
};
const META_OVERRIDES_PATH = path.resolve(process.cwd(), "scripts", "game-meta-overrides.json");
let cachedOverrides = null;

const STEAM_HTTP_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
};

async function getAppMetaOverrides() {
  if (cachedOverrides) return cachedOverrides;
  try {
    const raw = await fs.readFile(META_OVERRIDES_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    cachedOverrides = parsed && typeof parsed === "object" ? parsed : {};
    return cachedOverrides;
  } catch {
    cachedOverrides = {};
    return cachedOverrides;
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

async function ensureFolder(folderPath) {
  await fs.mkdir(folderPath, { recursive: true });
}

async function clearFolder(folderPath) {
  await ensureFolder(folderPath);
  const entries = await fs.readdir(folderPath, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const target = path.join(folderPath, entry.name);
      if (entry.isDirectory()) {
        await fs.rm(target, { recursive: true, force: true });
      } else {
        await fs.unlink(target);
      }
    })
  );
}

export function getDefaultSourceDir() {
  if (process.env.LUA_CAPTURE_DIR) {
    return process.env.LUA_CAPTURE_DIR;
  }

  const modernDefault = path.join(os.homedir(), "Documents", "SteamLuaWatcher", "Captures");
  const legacyDefault = "C:\\LuaCapture";

  if (hasLuaFiles(modernDefault)) {
    return modernDefault;
  }
  if (hasLuaFiles(legacyDefault)) {
    return legacyDefault;
  }
  return modernDefault;
}

function hasLuaFiles(dirPath) {
  if (!fsSync.existsSync(dirPath)) {
    return false;
  }
  try {
    const entries = fsSync.readdirSync(dirPath);
    return entries.some((name) => name.toLowerCase().endsWith(".lua"));
  } catch {
    return false;
  }
}

async function getSteamMeta(appId) {
  if (!appId || appId === "Unknown") {
    return { shortDescription: "", steamName: "" };
  }
  if (steamMetaCache.has(appId)) {
    return steamMetaCache.get(appId);
  }

  try {
    const response = await getWithRetry(APP_DETAILS_URL, {
      params: { appids: appId, l: "english", cc: "us" },
      timeout: 6000,
      headers: STEAM_HTTP_HEADERS
    });
    const payload = response.data?.[appId];
    const success = Boolean(payload?.success);
    const data = success ? payload?.data ?? {} : {};
    const shortDescription = String(data?.short_description ?? "").trim();
    const steamName = String(data?.name ?? "").trim();
    const steamUrl = appId !== "Unknown" ? `https://store.steampowered.com/app/${encodeURIComponent(appId)}/` : "";
    const thumbnailUrl = String(data?.header_image ?? "").trim();
    const capsuleUrl = String(data?.capsule_image ?? "").trim();
    let gameSize = extractGameSizeFromRequirements(
      data?.pc_requirements,
      data?.mac_requirements,
      data?.linux_requirements
    );
    if (!gameSize) {
      gameSize = await getGameSizeFromStorePage(appId);
    }

    const meta = { shortDescription, steamName, steamUrl, thumbnailUrl, capsuleUrl, gameSize };
    steamMetaCache.set(appId, meta);
    return meta;
  } catch {
    const fallback = {
      shortDescription: "",
      steamName: "",
      steamUrl: appId !== "Unknown" ? `https://store.steampowered.com/app/${encodeURIComponent(appId)}/` : "",
      thumbnailUrl: "",
      capsuleUrl: "",
      gameSize: ""
    };
    steamMetaCache.set(appId, fallback);
    return fallback;
  }
}

async function getWithRetry(url, options, maxAttempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await axios.get(url, options);
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) {
        await sleep(300 * attempt);
      }
    }
  }
  throw lastError;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectRequirementFields(requirements) {
  if (!requirements) return [];
  if (typeof requirements === "string") return [requirements];
  if (typeof requirements !== "object") return [];

  const fields = [];
  if (requirements.minimum) fields.push(String(requirements.minimum));
  if (requirements.recommended) fields.push(String(requirements.recommended));
  for (const value of Object.values(requirements)) {
    if (typeof value === "string" && value.trim()) {
      fields.push(value);
    }
  }
  return fields;
}

function extractGameSizeFromRequirements(...requirementGroups) {
  const fields = requirementGroups.flatMap((group) => collectRequirementFields(group));
  if (fields.length === 0) return "";

  const raw = fields.join("\n");
  const text = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const patterns = [
    /(?:storage|hard\s*drive|disk\s*space)\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))/i,
    /available\s+(?:hard\s*drive\s+)?space\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))/i,
    /([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))\s+(?:available\s+)?(?:hard\s*drive|disk|storage)\s+space/i,
    /requires?\s+([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))\s+available\s+space/i
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      return match[1].replace(",", ".").toUpperCase().replace(/\s+/g, " ");
    }
  }

  return "";
}

function extractGameSizeFromText(rawText) {
  const text = String(rawText || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";

  const patterns = [
    /(?:storage|hard\s*drive|disk\s*space)\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))/i,
    /available\s+(?:hard\s*drive\s+)?space\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))/i,
    /([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))\s+(?:available\s+)?(?:hard\s*drive|disk|storage)\s+space/i,
    /requires?\s+([0-9]+(?:[.,][0-9]+)?\s*(?:TB|GB|MB|TIB|GIB|MIB))\s+available\s+space/i
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      return match[1].replace(",", ".").toUpperCase().replace(/\s+/g, " ");
    }
  }
  return "";
}

async function getGameSizeFromStorePage(appId) {
  try {
    const response = await getWithRetry(`https://store.steampowered.com/app/${encodeURIComponent(appId)}/`, {
      params: { l: "english", cc: "us" },
      timeout: 6000,
      headers: STEAM_HTTP_HEADERS
    });
    if (typeof response?.data !== "string") return "";
    return extractGameSizeFromText(response.data);
  } catch {
    return "";
  }
}

function normalizeFileGameName(value, appId) {
  const cleaned = String(value ?? "").replaceAll("_", " ").trim();
  if (!cleaned) return "";
  if (cleaned.toLowerCase() === "unknown") return "";
  if (appId && cleaned === String(appId)) return "";
  return cleaned;
}

export async function syncCatalog({
  sourceDir = getDefaultSourceDir(),
  websiteRoot = path.resolve(process.cwd(), "website")
} = {}) {
  const publicRoot = path.join(websiteRoot, "public");
  const filesDir = path.join(publicRoot, "files");
  const dataDir = path.join(publicRoot, "data");
  const catalogPath = path.join(dataDir, "catalog.json");

  await ensureFolder(dataDir);
  await clearFolder(filesDir);

  let sourceEntries = [];
  try {
    sourceEntries = await fs.readdir(sourceDir, { withFileTypes: true });
  } catch (error) {
    const catalog = {
      generatedAt: new Date().toISOString(),
      sourceDir,
      total: 0,
      items: [],
      error: error instanceof Error ? error.message : String(error)
    };
    await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2), "utf-8");
    return catalog;
  }

  const luaFiles = sourceEntries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".lua"));
  const items = [];
  const appMetaOverrides = await getAppMetaOverrides();

  for (const file of luaFiles) {
    const sourcePath = path.join(sourceDir, file.name);
    const match = file.name.match(FILE_PATTERN);
    const appId = match?.[1] ?? "Unknown";
    const rawName = match?.[2] ?? file.name.replace(/\.lua$/i, "");
    const stat = await fs.stat(sourcePath);
    const steamMeta = await getSteamMeta(appId);
    const override = appMetaOverrides[appId] ?? {};
    const gameName =
      normalizeFileGameName(rawName, appId) ||
      normalizeFileGameName(override.steamName ?? steamMeta.steamName, appId) ||
      FALLBACK_GAME_NAMES[appId] ||
      "Unknown";

    const targetName = file.name;
    const targetPath = path.join(filesDir, targetName);
    await fs.copyFile(sourcePath, targetPath);

    items.push({
      appId,
      gameName,
      fileName: targetName,
      sizeBytes: stat.size,
      sizeLabel: formatBytes(stat.size),
      updatedAt: stat.mtime.toISOString(),
      downloadPath: `./files/${encodeURIComponent(targetName)}`,
      steamUrl: steamMeta.steamUrl,
      description: steamMeta.shortDescription || "",
      gameSize: override.gameSize || steamMeta.gameSize || "",
      thumbnailUrl: override.thumbnailUrl || steamMeta.thumbnailUrl || "",
      capsuleUrl: steamMeta.capsuleUrl || ""
    });
  }

  items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const catalog = {
    generatedAt: new Date().toISOString(),
    sourceDir,
    total: items.length,
    items
  };

  await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2), "utf-8");
  return catalog;
}
