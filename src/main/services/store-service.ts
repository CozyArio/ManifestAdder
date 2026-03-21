import Store from "electron-store";
import os from "node:os";
import path from "node:path";
import type { AppSettings, CaptureEvent, UserAccount } from "../../shared/types";

const DEFAULT_WATCHED_FOLDER = "C:\\Program Files (x86)\\Steam\\config\\stplug-in";
const LEGACY_SAVE_FOLDER = "C:\\LuaCapture";
const DEFAULT_SAVE_FOLDER = path.join(os.homedir(), "Documents", "SteamLuaWatcher", "Captures");
const MAX_HISTORY_ITEMS = 2000;
const DEFAULT_ACCOUNT_ID = "local-owner";

function createDefaultAccount(): UserAccount {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_ACCOUNT_ID,
    displayName: "Owner",
    email: "owner@local.app",
    role: "developer",
    accent: "cyan",
    createdAt: now,
    lastActiveAt: now
  };
}

interface StoreSchema {
  settings: AppSettings;
  history: CaptureEvent[];
  devUnlocked: boolean;
  migration?: {
    saveFolderFromLegacy?: boolean;
  };
}

export class StoreService {
  private readonly store = new Store<StoreSchema>({
    name: "steam-lua-watcher",
    defaults: {
      settings: {
        watchedFolder: DEFAULT_WATCHED_FOLDER,
        saveFolder: DEFAULT_SAVE_FOLDER,
        websiteWorkspacePath: "",
        theme: "dark",
        uiAccent: "blue",
        watcherDelayMs: 250,
        remoteAdminSyncEnabled: false,
        remoteAdminUrl: "",
        remoteAdminToken: "",
        syncBotAnnouncementsEnabled: false,
        syncBotBridgeUrl: "",
        syncBotBridgeToken: "",
        notificationsEnabled: true,
        devKeyUnlocked: false,
        activeAccountId: DEFAULT_ACCOUNT_ID,
        accounts: [createDefaultAccount()]
      },
      history: [],
      devUnlocked: false
    }
  });

  constructor() {
    this.migrateLegacySaveFolder();
  }

  getSettings(): AppSettings {
    const settings = this.store.get("settings");
    const existingAccounts = Array.isArray(settings.accounts) ? settings.accounts : [];
    const accounts = existingAccounts.length > 0 ? existingAccounts : [createDefaultAccount()];
    const activeAccountId =
      typeof settings.activeAccountId === "string" && accounts.some((account) => account.id === settings.activeAccountId)
        ? settings.activeAccountId
        : accounts[0].id;
    const hasDeveloper = accounts.some((account) => account.role === "developer");

    return {
      watchedFolder: settings.watchedFolder,
      saveFolder: settings.saveFolder,
      websiteWorkspacePath: settings.websiteWorkspacePath ?? "",
      theme: settings.theme,
      uiAccent: settings.uiAccent ?? "blue",
      watcherDelayMs: Math.max(0, Number(settings.watcherDelayMs ?? 250)),
      remoteAdminSyncEnabled: Boolean(settings.remoteAdminSyncEnabled ?? false),
      remoteAdminUrl: settings.remoteAdminUrl ?? "",
      remoteAdminToken: settings.remoteAdminToken ?? "",
      syncBotAnnouncementsEnabled: Boolean(settings.syncBotAnnouncementsEnabled ?? false),
      syncBotBridgeUrl: settings.syncBotBridgeUrl ?? "",
      syncBotBridgeToken: settings.syncBotBridgeToken ?? "",
      notificationsEnabled: settings.notificationsEnabled,
      devKeyUnlocked: settings.devKeyUnlocked ?? hasDeveloper,
      activeAccountId,
      accounts
    };
  }

  setSettings(settings: AppSettings): void {
    this.store.set("settings", settings);
  }

  getHistory(): CaptureEvent[] {
    return this.store.get("history", []);
  }

  upsertHistory(event: CaptureEvent): void {
    const existing = this.getHistory();
    const index = existing.findIndex((item) => item.id === event.id);
    if (index >= 0) {
      existing[index] = event;
    } else {
      existing.unshift(event);
    }
    this.store.set("history", existing.slice(0, MAX_HISTORY_ITEMS));
  }

  clearHistory(): void {
    this.store.set("history", []);
  }

  getDevUnlocked(): boolean {
    return this.store.get("devUnlocked", false);
  }

  setDevUnlocked(value: boolean): void {
    this.store.set("devUnlocked", value);
  }

  private migrateLegacySaveFolder(): void {
    const migrated = this.store.get("migration.saveFolderFromLegacy", false);
    if (migrated) {
      return;
    }

    const settings = this.getSettings();
    if (settings.saveFolder.trim().toLowerCase() === LEGACY_SAVE_FOLDER.toLowerCase()) {
      this.store.set("settings", { ...settings, saveFolder: DEFAULT_SAVE_FOLDER });
    }

    this.store.set("migration.saveFolderFromLegacy", true);
  }
}
