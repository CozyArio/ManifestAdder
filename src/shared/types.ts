export type WatcherState = "watching" | "stopped" | "error";
export type CopyStatus = "pending" | "success" | "failed";
export type Theme = "dark" | "light" | "catppuccin-latte" | "catppuccin-frappe" | "catppuccin-macchiato" | "catppuccin-mocha";
export type UiAccent = "blue" | "purple" | "light-pink" | "rose-red" | "aqua-blue" | "orange";
export type AccountRole = "developer" | "operator" | "viewer";
export type AccountAccent = "cyan" | "emerald" | "amber" | "rose";

export interface UserAccount {
  id: string;
  displayName: string;
  email: string;
  role: AccountRole;
  accent: AccountAccent;
  createdAt: string;
  lastActiveAt: string;
}

export interface CaptureEvent {
  id: string;
  timestamp: string;
  appId: string;
  gameName: string;
  gameNameKnown: boolean;
  sourcePath: string;
  sourceFileName: string;
  targetPath?: string;
  copyStatus: CopyStatus;
  errorCode?: string;
  errorMessage?: string;
}

export interface AppStatus {
  watcherState: WatcherState;
  watchedFolder: string;
  saveFolder: string;
  lastError?: string;
}

export interface AppSettings {
  watchedFolder: string;
  saveFolder: string;
  websiteWorkspacePath: string;
  theme: Theme;
  uiAccent: UiAccent;
  watcherDelayMs: number;
  remoteAdminSyncEnabled: boolean;
  remoteAdminUrl: string;
  remoteAdminToken: string;
  syncBotAnnouncementsEnabled: boolean;
  syncBotBridgeUrl: string;
  syncBotBridgeToken: string;
  notificationsEnabled: boolean;
  devKeyUnlocked: boolean;
  activeAccountId: string;
  accounts: UserAccount[];
}

export interface InitialState {
  status: AppStatus;
  settings: AppSettings;
  history: CaptureEvent[];
}

export interface ToastMessage {
  id: string;
  level: "success" | "error" | "info";
  message: string;
}

export interface ExportResult {
  canceled: boolean;
  path?: string;
}
