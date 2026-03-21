import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  shell
} from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { format } from "date-fns";
import axios from "axios";
import electronUpdater from "electron-updater";
import { IPC_CHANNELS } from "../shared/ipc";
import type { AppSettings, AppStatus, CaptureEvent, InitialState, ToastMessage } from "../shared/types";
import { StoreService } from "./services/store-service";
import { WatcherService } from "./services/watcher-service";

const isDev = !app.isPackaged;
const REMOTE_SYNC_INTERVAL_MS = 20000;
const { autoUpdater } = electronUpdater;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let remoteSyncTimer: NodeJS.Timeout | null = null;
const storeService = new StoreService();

let settings: AppSettings = storeService.getSettings();
let appStatus: AppStatus = {
  watcherState: "stopped",
  watchedFolder: settings.watchedFolder,
  saveFolder: settings.saveFolder
};

const watcherService = new WatcherService({
  onEvent: (event) => {
    storeService.upsertHistory(event);
    broadcast(IPC_CHANNELS.eventsHistory, event);
  },
  onError: (message) => {
    setStatus({ watcherState: "error", lastError: message });
    pushToast({ level: "error", message });
  },
  onInfo: (message) => {
    pushToast({ level: "info", message });
  },
  onCaptureResult: (success, event) => {
    const msg = success
      ? `Captured ${event.sourceFileName} to ${event.targetPath}`
      : `Capture failed for ${event.sourceFileName}`;
    pushToast({ level: success ? "success" : "error", message: msg });

    if (settings.notificationsEnabled) {
      new Notification({
        title: success ? "Steam Lua Watcher" : "Steam Lua Watcher: Capture Failed",
        body: success ? `${event.appId} ${event.gameName}` : `${event.appId} ${event.errorMessage ?? ""}`.trim()
      }).show();
    }
  }
});

function createWindow(): BrowserWindow {
  const preloadPath = resolvePreloadPath();
  const appIconPath = resolveAppIconPath();
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: "#0b111f",
    title: "Steam Lua Watcher",
    show: false,
    icon: appIconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      // Keep renderer isolated, but disable Chromium sandbox for preload stability
      // across environments where sandboxed preload fails to initialize.
      sandbox: false
    }
  });

  window.webContents.on("preload-error", (_event, preloadPathValue, error) => {
    const detail = `Preload failed: ${preloadPathValue}\n${error?.message ?? String(error)}`;
    setStatus({ watcherState: "error", lastError: detail });
    pushToast({ level: "error", message: "Preload initialization failed. Check app logs." });
    console.error(detail);
  });

  window.once("ready-to-show", () => {
    window.show();
  });
  window.setMenuBarVisibility(false);
  window.removeMenu();

  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void window.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  return window;
}

function resolvePreloadPath(): string {
  const roots = [__dirname, app.getAppPath(), process.cwd()];
  const suffixes = [
    "../preload/preload.mjs",
    "../preload/preload.js",
    "../preload/preload.cjs",
    "../preload/index.mjs",
    "../preload/index.js",
    "../preload/index.cjs",
    "dist/preload/preload.mjs",
    "dist/preload/preload.js",
    "dist/preload/preload.cjs",
    "dist/preload/index.mjs",
    "dist/preload/index.js",
    "dist/preload/index.cjs",
    "out/preload/preload.mjs",
    "out/preload/preload.js",
    "out/preload/preload.cjs",
    "out/preload/index.mjs",
    "out/preload/index.js",
    "out/preload/index.cjs"
  ];

  for (const root of roots) {
    for (const suffix of suffixes) {
      const candidate = path.resolve(root, suffix);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return path.resolve(__dirname, "../preload/preload.mjs");
}

function resolveAppIconPath(): string | undefined {
  const projectRoot = resolveProjectRoot(settings.websiteWorkspacePath);
  if (!projectRoot) return undefined;
  const candidate = path.join(projectRoot, "build", "icon.ico");
  return existsSync(candidate) ? candidate : undefined;
}

function resolveProjectRoot(preferredPath?: string): string | null {
  const candidates = [
    preferredPath,
    process.cwd(),
    app.getAppPath(),
    path.resolve(__dirname, "../.."),
    path.resolve(__dirname, "../../..")
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "package.json"))) {
      return candidate;
    }
  }
  return null;
}

function resolveWebsiteRoot(): string | null {
  const projectRoot = resolveProjectRoot(settings.websiteWorkspacePath);
  if (!projectRoot) {
    return null;
  }
  const candidate = path.join(projectRoot, "website");
  return existsSync(candidate) ? candidate : null;
}

async function runNpmScript(scriptName: string, cwd: string, extraEnv?: Record<string, string>): Promise<string> {
  const command = process.platform === "win32" ? "cmd.exe" : "npm";
  const args = process.platform === "win32" ? ["/d", "/s", "/c", `npm run ${scriptName}`] : ["run", scriptName];

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        ...extraEnv
      }
    });
    let output = "";

    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("error", (error: Error) => {
      reject(error);
    });
    child.on("close", (code: number | null) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(output || `Command failed: npm run ${scriptName} (exit ${code})`));
      }
    });
  });
}

function createTray(): void {
  const icon = nativeImage.createFromDataURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAQAAAC1+jfqAAAAfElEQVR4AWOgGvrAwMDA0Gv4z8DAwMCqM4YBYgYGBgY+hyMDA8P/DPwP4b8R8M+I+GfEfDOCPxnwz4j4Z8Q8M4I/GfDPiPhnxHwzgj8Z8M+I+GfEfDOCPxnwz4j4Z8Q8M4I/GfDPiPgfoD4j4n8GBgYGBr4fRwMDAwAAj4QHbQK7fo4AAAAASUVORK5CYII="
  );
  tray = new Tray(icon);
  tray.setToolTip("Steam Lua Watcher");
  tray.on("double-click", () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  refreshTrayMenu();
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const watching = appStatus.watcherState === "watching";
  const contextMenu = Menu.buildFromTemplate([
    {
      label: watching ? "Stop Watching" : "Start Watching",
      click: () => {
        if (watching) {
          void handleStopWatching();
        } else {
          void handleStartWatching();
        }
      }
    },
    {
      label: "Show App",
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      }
    },
    {
      type: "separator"
    },
    {
      label: "Quit",
      click: () => {
        void app.quit();
      }
    }
  ]);
  tray.setContextMenu(contextMenu);
}

function pushToast(input: Omit<ToastMessage, "id">): void {
  const message: ToastMessage = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    ...input
  };
  broadcast(IPC_CHANNELS.eventsToast, message);
}

function setStatus(partial: Partial<AppStatus>): void {
  appStatus = {
    ...appStatus,
    ...partial,
    watchedFolder: settings.watchedFolder,
    saveFolder: settings.saveFolder
  };
  broadcast(IPC_CHANNELS.eventsStatus, appStatus);
  refreshTrayMenu();
}

function broadcast(channel: string, payload: unknown): void {
  BrowserWindow.getAllWindows().forEach((window) => {
    window.webContents.send(channel, payload);
  });
}

async function handleStartWatching(): Promise<{ ok: boolean }> {
  if (appStatus.watcherState === "watching") {
    return { ok: true };
  }
  try {
    await watcherService.startWatching(settings.watchedFolder, settings.saveFolder);
    setStatus({ watcherState: "watching", lastError: undefined });
    pushToast({ level: "success", message: "Watching started." });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start watcher.";
    setStatus({ watcherState: "error", lastError: message });
    pushToast({ level: "error", message });
    return { ok: false };
  }
}

async function handleStopWatching(): Promise<{ ok: boolean }> {
  if (appStatus.watcherState === "stopped") {
    return { ok: true };
  }
  try {
    await watcherService.stopWatching();
    setStatus({ watcherState: "stopped", lastError: undefined });
    pushToast({ level: "info", message: "Watching stopped." });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to stop watcher.";
    setStatus({ watcherState: "error", lastError: message });
    pushToast({ level: "error", message });
    return { ok: false };
  }
}

async function applyRuntimeAdminSettings(remote: {
  watcherEnabled?: boolean;
  watcherDelayMs?: number;
}): Promise<void> {
  const nextDelay = Math.max(0, Math.min(60000, Math.round(Number(remote.watcherDelayMs ?? settings.watcherDelayMs))));
  watcherService.setCaptureDelayMs(nextDelay);

  if (nextDelay !== settings.watcherDelayMs) {
    settings = { ...settings, watcherDelayMs: nextDelay };
    storeService.setSettings(settings);
    setStatus({});
    pushToast({ level: "info", message: `Remote watcher delay applied: ${nextDelay} ms` });
  }

  const shouldWatch = Boolean(remote.watcherEnabled);
  if (shouldWatch && appStatus.watcherState !== "watching") {
    await handleStartWatching();
  }
  if (!shouldWatch && appStatus.watcherState === "watching") {
    await handleStopWatching();
  }
}

async function syncFromRemoteAdmin(): Promise<void> {
  if (!settings.remoteAdminSyncEnabled) return;
  const url = settings.remoteAdminUrl.trim();
  if (!url) return;

  try {
    const headers: Record<string, string> = {};
    if (settings.remoteAdminToken.trim()) {
      headers.Authorization = `Bearer ${settings.remoteAdminToken.trim()}`;
    }
    const response = await axios.get(url, {
      timeout: 4500,
      headers
    });
    const payload = response.data as { ok?: boolean; settings?: { watcherEnabled?: boolean; watcherDelayMs?: number } };
    if (!payload?.settings) return;
    await applyRuntimeAdminSettings(payload.settings);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Remote admin sync failed.";
    pushToast({ level: "error", message: `Remote sync: ${message}` });
  }
}

type SyncCatalogItem = {
  appId: string;
  gameName: string;
  fileName: string;
};

async function readCatalogItems(catalogPath: string): Promise<SyncCatalogItem[]> {
  try {
    const raw = await fs.readFile(catalogPath, "utf-8");
    const parsed = JSON.parse(raw) as { items?: Array<Partial<SyncCatalogItem>> };
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    return items
      .map((item) => ({
        appId: String(item.appId ?? "").trim(),
        gameName: String(item.gameName ?? "").trim(),
        fileName: String(item.fileName ?? "").trim()
      }))
      .filter((item) => item.appId.length > 0);
  } catch {
    return [];
  }
}

function resolveSyncReportUrl(rawUrl: string): string {
  const url = rawUrl.trim();
  if (!url) return url;
  if (url.endsWith("/request-game")) {
    return `${url.slice(0, -"/request-game".length)}/sync-report`;
  }
  return url;
}

async function sendSyncReportToBot(input: {
  totalManifests: number;
  newManifests: number;
  lastSyncIso: string;
  appIds?: string[];
  newApps?: string[];
  newGames?: Array<{ appId: string; gameName: string }>;
}): Promise<{ ok: boolean; message?: string }> {
  if (!settings.syncBotAnnouncementsEnabled) return { ok: true };

  const url = resolveSyncReportUrl(settings.syncBotBridgeUrl);
  const token = settings.syncBotBridgeToken.trim();
  if (!url || !token) {
    return { ok: false, message: "Sync bot bridge URL/token is missing." };
  }

  try {
    await axios.post(
      url,
      {
        totalGames: input.totalManifests,
        totalManifests: input.totalManifests,
        newManifests: input.newManifests,
        lastSyncIso: input.lastSyncIso,
        appIds: input.appIds ?? [],
        newApps: input.newApps ?? [],
        newGames: input.newGames ?? []
      },
      {
        timeout: 6000,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        }
      }
    );
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to post sync report.";
    return { ok: false, message };
  }
}

function startRemoteAdminSyncLoop(): void {
  if (remoteSyncTimer) {
    clearInterval(remoteSyncTimer);
    remoteSyncTimer = null;
  }
  remoteSyncTimer = setInterval(() => {
    void syncFromRemoteAdmin();
  }, REMOTE_SYNC_INTERVAL_MS);
}

function initAutoUpdater(): void {
  if (isDev) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("checking-for-update", () => {
    pushToast({ level: "info", message: "Checking for app updates..." });
  });

  autoUpdater.on("update-available", (info) => {
    pushToast({ level: "info", message: `Update found: v${info.version}. Downloading...` });
  });

  autoUpdater.on("update-not-available", () => {
    // Keep this quiet to avoid noisy startup toasts.
  });

  autoUpdater.on("error", (error) => {
    pushToast({ level: "error", message: `Auto-update error: ${error.message}` });
  });

  autoUpdater.on("update-downloaded", async () => {
    const window = mainWindow;
    if (!window) {
      autoUpdater.quitAndInstall();
      return;
    }

    const result = await dialog.showMessageBox(window, {
      type: "info",
      title: "Update Ready",
      message: "A new app update has been downloaded.",
      detail: "Restart now to install it?",
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1
    });

    if (result.response === 0) {
      autoUpdater.quitAndInstall();
    }
  });

  void autoUpdater.checkForUpdates();
}

function registerIpc(): void {
  const folderPayload = z.object({ path: z.string().min(1) });
  const pickFolderPayload = z.object({ purpose: z.enum(["watched", "save", "workspace"]) });
  const copyPayload = z.object({ value: z.string().min(1) });
  const revealPayload = z.object({ path: z.string().min(1) });
  const exportPayload = z.object({ format: z.enum(["json", "txt"]) });
  const settingsPayload = z.object({
    theme: z.enum(["dark", "light", "catppuccin-latte", "catppuccin-frappe", "catppuccin-macchiato", "catppuccin-mocha"]).optional(),
    uiAccent: z.enum(["blue", "purple", "light-pink", "rose-red", "aqua-blue", "orange"]).optional(),
    watcherDelayMs: z.number().min(0).max(60000).optional(),
    remoteAdminSyncEnabled: z.boolean().optional(),
    remoteAdminUrl: z.string().optional(),
    remoteAdminToken: z.string().optional(),
    syncBotAnnouncementsEnabled: z.boolean().optional(),
    syncBotBridgeUrl: z.string().optional(),
    syncBotBridgeToken: z.string().optional(),
    notificationsEnabled: z.boolean().optional(),
    watchedFolder: z.string().min(1).optional(),
    saveFolder: z.string().min(1).optional(),
    websiteWorkspacePath: z.string().optional(),
    devKeyUnlocked: z.boolean().optional(),
    activeAccountId: z.string().min(1).optional(),
    accounts: z
      .array(
        z.object({
          id: z.string().min(1),
          displayName: z.string().min(1),
          email: z.string().min(1),
          role: z.enum(["developer", "operator", "viewer"]),
          accent: z.enum(["cyan", "emerald", "amber", "rose"]),
          createdAt: z.string().min(1),
          lastActiveAt: z.string().min(1)
        })
      )
      .optional()
  });

  ipcMain.handle(IPC_CHANNELS.getInitialState, async (): Promise<InitialState> => {
    const history = storeService.getHistory();
    return {
      status: appStatus,
      settings,
      history
    };
  });

  ipcMain.handle(IPC_CHANNELS.startWatching, async () => handleStartWatching());
  ipcMain.handle(IPC_CHANNELS.stopWatching, async () => handleStopWatching());

  ipcMain.handle(IPC_CHANNELS.rescan, async () => {
    try {
      await watcherService.rescanNow(settings.watchedFolder, settings.saveFolder);
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Rescan failed.";
      pushToast({ level: "error", message });
      return { ok: false, message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.setSaveFolder, async (_event, payload) => {
    const data = folderPayload.parse(payload);
    settings = { ...settings, saveFolder: data.path };
    storeService.setSettings(settings);
    if (appStatus.watcherState === "watching") {
      await watcherService.stopWatching();
      await watcherService.startWatching(settings.watchedFolder, settings.saveFolder);
    }
    setStatus({});
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.setWatchedFolder, async (_event, payload) => {
    const data = folderPayload.parse(payload);
    settings = { ...settings, watchedFolder: data.path };
    storeService.setSettings(settings);
    if (appStatus.watcherState === "watching") {
      await watcherService.stopWatching();
      await watcherService.startWatching(settings.watchedFolder, settings.saveFolder);
    }
    setStatus({});
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.pickFolder, async (_event, payload) => {
    const data = pickFolderPayload.parse(payload);
    const defaultPath =
      data.purpose === "watched"
        ? settings.watchedFolder
        : data.purpose === "save"
          ? settings.saveFolder
          : settings.websiteWorkspacePath || process.cwd();
    const result = await dialog.showOpenDialog(mainWindow!, {
      title:
        data.purpose === "watched"
          ? "Choose Watched Folder"
          : data.purpose === "save"
            ? "Choose Save Folder"
            : "Choose Website Workspace Folder",
      defaultPath,
      properties: ["openDirectory", "createDirectory"]
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle(IPC_CHANNELS.settingsUpdate, async (_event, payload) => {
    const data = settingsPayload.parse(payload);
    const needsRestart =
      appStatus.watcherState === "watching" &&
      (data.watchedFolder !== undefined || data.saveFolder !== undefined);
    settings = { ...settings, ...data };
    watcherService.setCaptureDelayMs(settings.watcherDelayMs);
    storeService.setSettings(settings);
    if (needsRestart) {
      await watcherService.stopWatching();
      await watcherService.startWatching(settings.watchedFolder, settings.saveFolder);
    }
    if (data.remoteAdminSyncEnabled !== undefined || data.remoteAdminUrl !== undefined || data.remoteAdminToken !== undefined) {
      startRemoteAdminSyncLoop();
      void syncFromRemoteAdmin();
    }
    setStatus({});
    return { ok: true, settings };
  });

  ipcMain.handle(IPC_CHANNELS.clearHistory, async () => {
    storeService.clearHistory();
    pushToast({ level: "info", message: "History cleared." });
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.exportLog, async (_event, payload) => {
    const { format: outputFormat } = exportPayload.parse(payload);
    const history = storeService.getHistory();
    const time = format(new Date(), "yyyyMMdd_HHmmss");
    const ext = outputFormat === "json" ? "json" : "txt";
    const defaultPath = path.join(settings.saveFolder, `steam-lua-history_${time}.${ext}`);

    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "Export Capture History",
      defaultPath,
      filters:
        outputFormat === "json"
          ? [{ name: "JSON", extensions: ["json"] }]
          : [{ name: "Text", extensions: ["txt"] }]
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    const content =
      outputFormat === "json"
        ? JSON.stringify(history, null, 2)
        : history
            .map(
              (item) =>
                `[${item.timestamp}] appId=${item.appId} game=${item.gameName} file=${item.sourceFileName} status=${item.copyStatus} target=${item.targetPath ?? "-"} error=${item.errorMessage ?? "-"}`
            )
            .join("\n");

    await fs.writeFile(result.filePath, content, "utf-8");
    pushToast({ level: "success", message: `History exported to ${result.filePath}` });
    return { canceled: false, path: result.filePath };
  });

  ipcMain.handle(IPC_CHANNELS.openSaveFolder, async () => {
    await fs.mkdir(settings.saveFolder, { recursive: true });
    await shell.openPath(settings.saveFolder);
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.revealInExplorer, async (_event, payload) => {
    const data = revealPayload.parse(payload);
    shell.showItemInFolder(data.path);
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.copyToClipboard, async (_event, payload) => {
    const data = copyPayload.parse(payload);
    clipboard.writeText(data.value);
    return { ok: true };
  });

  ipcMain.handle(IPC_CHANNELS.websiteReadCatalog, async () => {
    try {
      const websiteRoot = resolveWebsiteRoot();
      if (!websiteRoot) {
        return { ok: false, message: "Website folder not found. Set Website Workspace Folder in Settings." };
      }
      const catalogPath = path.join(websiteRoot, "public", "data", "catalog.json");
      const raw = await fs.readFile(catalogPath, "utf-8");
      const parsed = JSON.parse(raw) as { items?: unknown[] };
      return { ok: true, items: parsed.items ?? [] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.websiteRemoveGame, async (_event, payload) => {
    try {
      const { fileName } = z.object({ fileName: z.string().min(1) }).parse(payload);

      // Delete the .lua file from the save folder
      const luaFilePath = path.join(settings.saveFolder, fileName);
      try {
        await fs.unlink(luaFilePath);
      } catch (err) {
        // If file is already gone, that's fine — still re-sync
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }

      // Re-sync the catalog so website reflects the deletion
      const websiteRoot = resolveWebsiteRoot();
      if (!websiteRoot) {
        const message = "Website folder not found. Set Website Workspace Folder in Settings.";
        pushToast({ level: "error", message });
        return { ok: false, message };
      }

      const syncModulePath = path.join(websiteRoot, "..", "scripts", "sync-site-catalog-lib.mjs");
      const syncModule = (await import(pathToFileURL(syncModulePath).href)) as {
        syncCatalog: (args: { sourceDir: string; websiteRoot: string }) => Promise<{
          total: number;
          sourceDir: string;
        }>;
      };

      const result = await syncModule.syncCatalog({
        sourceDir: settings.saveFolder,
        websiteRoot
      });

      const message = `Removed. Catalog updated: ${result.total} file(s) remaining.`;
      pushToast({ level: "success", message });
      return { ok: true, message };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ level: "error", message: `Remove failed: ${message}` });
      return { ok: false, message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.websiteSync, async () => {
    try {
      const websiteRoot = resolveWebsiteRoot();
      if (!websiteRoot) {
        const message = "Website folder not found. Set Website Workspace Folder in Settings.";
        pushToast({ level: "error", message });
        return { ok: false, message };
      }

      const syncModulePath = path.join(websiteRoot, "..", "scripts", "sync-site-catalog-lib.mjs");
      const syncModule = (await import(pathToFileURL(syncModulePath).href)) as {
        syncCatalog: (args: { sourceDir: string; websiteRoot: string }) => Promise<{
          total: number;
          sourceDir: string;
        }>;
      };

      const catalogPath = path.join(websiteRoot, "public", "data", "catalog.json");
      const beforeItems = await readCatalogItems(catalogPath);

      const result = await syncModule.syncCatalog({
        sourceDir: settings.saveFolder,
        websiteRoot
      });

      const afterItems = await readCatalogItems(catalogPath);
      const beforeIds = new Set(beforeItems.map((item) => item.appId));
      const newItems = afterItems.filter((item) => !beforeIds.has(item.appId));

      let announceNote = "";
      const report = await sendSyncReportToBot({
        totalManifests: afterItems.length,
        newManifests: newItems.length,
        lastSyncIso: new Date().toISOString(),
        appIds: afterItems.map((item) => item.appId),
        newApps: newItems.map((item) => item.appId).slice(0, 3),
        newGames: newItems.map((item) => ({ appId: item.appId, gameName: item.gameName })).slice(0, 3)
      });
      if (report.ok) {
        announceNote = " | Discord report posted";
      } else if (report.message) {
        announceNote = ` | Discord report failed: ${report.message}`;
      }

      const message = `Website synced: ${result.total} file(s).${announceNote}`;
      pushToast({ level: "success", message });
      return { ok: true, total: result.total, sourceDir: result.sourceDir, websiteRoot };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ level: "error", message: `Website sync failed: ${message}` });
      return { ok: false, message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.websiteRelease, async () => {
    try {
      const projectRoot = resolveProjectRoot(settings.websiteWorkspacePath);
      if (!projectRoot) {
        const message = "Project workspace not found. Set Website Workspace Folder in Settings.";
        pushToast({ level: "error", message });
        return { ok: false, message };
      }

      const output = await runNpmScript("site:release", projectRoot, {
        LUA_CAPTURE_DIR: settings.saveFolder
      });
      pushToast({ level: "success", message: "Website release completed." });
      return { ok: true, output };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ level: "error", message: `Website release failed: ${message}` });
      return { ok: false, message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.websitePublishManifests, async () => {
    try {
      const projectRoot = resolveProjectRoot(settings.websiteWorkspacePath);
      if (!projectRoot) {
        const message = "Project workspace not found. Set Website Workspace Folder in Settings.";
        pushToast({ level: "error", message });
        return { ok: false, message };
      }

      const output = await runNpmScript("site:publish-manifests", projectRoot, {
        LUA_CAPTURE_DIR: settings.saveFolder
      });
      pushToast({ level: "success", message: "Manifest-only publish completed." });
      return { ok: true, output };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ level: "error", message: `Manifest publish failed: ${message}` });
      return { ok: false, message };
    }
  });
}

async function bootstrap(): Promise<void> {
  mainWindow = createWindow();
  createTray();
  registerIpc();
  initAutoUpdater();
  watcherService.setCaptureDelayMs(settings.watcherDelayMs);
  startRemoteAdminSyncLoop();
  void syncFromRemoteAdmin();

  try {
    await watcherService.preloadExisting(settings.watchedFolder, settings.saveFolder);
    await handleStartWatching();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Initialization failed.";
    setStatus({ watcherState: "error", lastError: message });
    pushToast({ level: "error", message });
  }
}

app.whenReady().then(() => {
  void bootstrap();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", async () => {
  if (remoteSyncTimer) {
    clearInterval(remoteSyncTimer);
    remoteSyncTimer = null;
  }
  await watcherService.stopWatching();
});
