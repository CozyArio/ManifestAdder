import { basename, extname } from "node:path";
import { constants } from "node:fs";
import fs from "node:fs/promises";

export const APP_ID_REGEX = /^(\d+).*\.lua$/i;

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9"
]);

export function extractAppIdFromFilename(fileName: string): string | null {
  const match = fileName.match(APP_ID_REGEX);
  return match?.[1] ?? null;
}

export async function saveFolderHasAppId(saveFolder: string, appId: string): Promise<boolean> {
  try {
    const entries = await fs.readdir(saveFolder);
    const appPrefix = `${appId}_`;
    const legacyFile = `${appId}.lua`;
    return entries.some((entry) => {
      const lower = entry.toLowerCase();
      return lower === legacyFile.toLowerCase() || (lower.startsWith(appPrefix.toLowerCase()) && lower.endsWith(".lua"));
    });
  } catch {
    return false;
  }
}

export function sanitizeForWindowsFileName(input: string): string {
  const base = input
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/g, "");

  const value = base || "Unknown";
  if (WINDOWS_RESERVED_NAMES.has(value.toUpperCase())) {
    return `${value}_game`;
  }
  return value;
}

export async function getUniqueTargetPath(baseTargetPath: string): Promise<string> {
  const extension = extname(baseTargetPath);
  const fileBaseName = basename(baseTargetPath, extension);
  const directory = baseTargetPath.slice(0, -basename(baseTargetPath).length);

  let attempt = 0;
  while (attempt < 9999) {
    const suffix = attempt === 0 ? "" : `_${attempt + 1}`;
    const candidate = `${directory}${fileBaseName}${suffix}${extension}`;
    try {
      await fs.access(candidate, constants.F_OK);
      attempt += 1;
    } catch {
      return candidate;
    }
  }

  throw new Error("Unable to generate unique target path.");
}

export function classifyFsError(error: unknown): { code: string; message: string } {
  const maybeNodeError = error as NodeJS.ErrnoException;
  const code = maybeNodeError?.code ?? "UNKNOWN";

  switch (code) {
    case "EACCES":
    case "EPERM":
      return {
        code,
        message: "Permission denied while accessing Steam or save folder."
      };
    case "ENOENT":
      return {
        code,
        message: "File was not found. It may have been removed before capture."
      };
    case "EBUSY":
      return {
        code,
        message: "File is busy or locked by another process."
      };
    default:
      return {
        code,
        message: maybeNodeError?.message ?? "Unexpected filesystem error."
      };
  }
}
