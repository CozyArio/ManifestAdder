import { contextBridge, ipcRenderer } from "electron";
import { z } from "zod";
import type { AppSettings, AppStatus, CaptureEvent, InitialState, ToastMessage } from "../shared/types";
import { IPC_CHANNELS } from "../shared/ipc";

const folderPayload = z.object({ path: z.string().min(1) });
const copyPayload = z.object({ value: z.string().min(1) });
const revealPayload = z.object({ path: z.string().min(1) });
const exportPayload = z.object({ format: z.enum(["json", "txt"]) });
const pickFolderPayload = z.object({ purpose: z.enum(["watched", "save", "workspace"]) });
const removeGamePayload = z.object({ fileName: z.string().min(1) });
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

function onTypedEvent<T>(channel: string, handler: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T) => {
    handler(payload);
  };
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api = {
  getInitialState: () => ipcRenderer.invoke(IPC_CHANNELS.getInitialState) as Promise<InitialState>,
  startWatching: () => ipcRenderer.invoke(IPC_CHANNELS.startWatching) as Promise<{ ok: boolean }>,
  stopWatching: () => ipcRenderer.invoke(IPC_CHANNELS.stopWatching) as Promise<{ ok: boolean }>,
  rescan: () => ipcRenderer.invoke(IPC_CHANNELS.rescan) as Promise<{ ok: boolean; message?: string }>,
  clearHistory: () => ipcRenderer.invoke(IPC_CHANNELS.clearHistory) as Promise<{ ok: boolean }>,
  openSaveFolder: () => ipcRenderer.invoke(IPC_CHANNELS.openSaveFolder) as Promise<{ ok: boolean }>,
  exportLog: (format: "json" | "txt") => {
    const data = exportPayload.parse({ format });
    return ipcRenderer.invoke(IPC_CHANNELS.exportLog, data) as Promise<{ canceled: boolean; path?: string }>;
  },
  setSaveFolder: (targetPath: string) => {
    const data = folderPayload.parse({ path: targetPath });
    return ipcRenderer.invoke(IPC_CHANNELS.setSaveFolder, data) as Promise<{ ok: boolean }>;
  },
  setWatchedFolder: (targetPath: string) => {
    const data = folderPayload.parse({ path: targetPath });
    return ipcRenderer.invoke(IPC_CHANNELS.setWatchedFolder, data) as Promise<{ ok: boolean }>;
  },
  pickFolder: (purpose: "watched" | "save" | "workspace") => {
    const data = pickFolderPayload.parse({ purpose });
    return ipcRenderer.invoke(IPC_CHANNELS.pickFolder, data) as Promise<{ canceled: boolean; path?: string }>;
  },
  updateSettings: (settings: Partial<AppSettings>) => {
    const data = settingsPayload.parse(settings);
    return ipcRenderer.invoke(IPC_CHANNELS.settingsUpdate, data) as Promise<{
      ok: boolean;
      settings: AppSettings;
    }>;
  },
  revealInExplorer: (targetPath: string) => {
    const data = revealPayload.parse({ path: targetPath });
    return ipcRenderer.invoke(IPC_CHANNELS.revealInExplorer, data) as Promise<{ ok: boolean }>;
  },
  copyToClipboard: (value: string) => {
    const data = copyPayload.parse({ value });
    return ipcRenderer.invoke(IPC_CHANNELS.copyToClipboard, data) as Promise<{ ok: boolean }>;
  },
  websiteSync: () =>
    ipcRenderer.invoke(IPC_CHANNELS.websiteSync) as Promise<{
      ok: boolean;
      total?: number;
      sourceDir?: string;
      websiteRoot?: string;
      message?: string;
    }>,
  websiteRelease: () =>
    ipcRenderer.invoke(IPC_CHANNELS.websiteRelease) as Promise<{
      ok: boolean;
      output?: string;
      message?: string;
    }>,
  websitePublishManifests: () =>
    ipcRenderer.invoke(IPC_CHANNELS.websitePublishManifests) as Promise<{
      ok: boolean;
      output?: string;
      message?: string;
    }>,
  // Read the current catalog.json from the website/public/data folder
  websiteReadCatalog: () =>
    ipcRenderer.invoke(IPC_CHANNELS.websiteReadCatalog) as Promise<{
      ok: boolean;
      items?: CatalogEntry[];
      message?: string;
    }>,
  // Delete a .lua file from save folder and re-sync the catalog
  websiteRemoveGame: (fileName: string) => {
    const data = removeGamePayload.parse({ fileName });
    return ipcRenderer.invoke(IPC_CHANNELS.websiteRemoveGame, data) as Promise<{
      ok: boolean;
      message?: string;
    }>;
  },
  onStatus: (handler: (status: AppStatus) => void) =>
    onTypedEvent<AppStatus>(IPC_CHANNELS.eventsStatus, handler),
  onHistoryEvent: (handler: (event: CaptureEvent) => void) =>
    onTypedEvent<CaptureEvent>(IPC_CHANNELS.eventsHistory, handler),
  onToast: (handler: (toast: ToastMessage) => void) => onTypedEvent<ToastMessage>(IPC_CHANNELS.eventsToast, handler)
};

contextBridge.exposeInMainWorld("api", api);

export interface CatalogEntry {
  appId: string;
  gameName: string;
  fileName: string;
  sizeBytes: number;
  sizeLabel: string;
  updatedAt: string;
  downloadPath: string;
}

declare global {
  interface Window {
    api: typeof api;
  }
}
