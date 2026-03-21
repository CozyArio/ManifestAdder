import { format } from "date-fns";
import {
  CheckCircle2,
  CircleAlert,
  ClipboardCopy,
  FolderSearch,
  FolderUp,
  Globe,
  LoaderCircle,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import type {
  AccountAccent,
  AccountRole,
  AppSettings,
  AppStatus,
  CaptureEvent,
  ToastMessage,
  UserAccount
} from "../../shared/types";

type ExportFormat = "json" | "txt";
type AccountDraft = {
  displayName: string;
  email: string;
  role: AccountRole;
  accent: AccountAccent;
};

export interface CatalogEntry {
  appId: string;
  gameName: string;
  fileName: string;
  sizeBytes: number;
  sizeLabel: string;
  updatedAt: string;
  downloadPath: string;
}

const statusToTone: Record<AppStatus["watcherState"], "ok" | "warn" | "err"> = {
  watching: "ok",
  stopped: "warn",
  error: "err"
};

const ROLE_COPY: Record<AccountRole, string> = {
  developer: "Full control and dev-level tools.",
  operator: "Operational controls without dev privileges.",
  viewer: "Read-only profile for review and monitoring."
};

function upsertHistory(list: CaptureEvent[], event: CaptureEvent): CaptureEvent[] {
  const index = list.findIndex((item) => item.id === event.id);
  if (index >= 0) {
    const copy = list.slice();
    copy[index] = event;
    return copy.sort((a, b) => (a.timestamp > b.timestamp ? -1 : 1));
  }
  return [event, ...list].sort((a, b) => (a.timestamp > b.timestamp ? -1 : 1));
}

function badgeText(status: AppStatus["watcherState"]): string {
  if (status === "watching") return "Watching";
  if (status === "stopped") return "Stopped";
  return "Error";
}

function formatTime(value: string): string {
  return format(new Date(value), "yyyy-MM-dd HH:mm:ss");
}

function createAccountFromDraft(draft: AccountDraft): UserAccount {
  const now = new Date().toISOString();
  const slug = draft.displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  return {
    id: `${slug || "user"}-${Math.random().toString(36).slice(2, 8)}`,
    displayName: draft.displayName.trim(),
    email: draft.email.trim(),
    role: draft.role,
    accent: draft.accent,
    createdAt: now,
    lastActiveAt: now
  };
}

export function App(): ReactElement {
  const bridge = (window as unknown as { api?: Window["api"] }).api;
  const [status, setStatus] = useState<AppStatus>({
    watcherState: "stopped",
    watchedFolder: "",
    saveFolder: ""
  });
  const [settings, setSettings] = useState<AppSettings>({
    watchedFolder: "",
    saveFolder: "",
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
    activeAccountId: "",
    accounts: []
  });
  const [history, setHistory] = useState<CaptureEvent[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("Working...");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  const deferredSearch = useDeferredValue(searchText);

  useEffect(() => {
    let bootTimer: ReturnType<typeof setTimeout> | undefined;
    const bootStartedAt = Date.now();

    if (!bridge) {
      setStatus((prev) => ({
        ...prev,
        watcherState: "error",
        lastError: "Electron preload bridge was not initialized. Restart the app."
      }));
      setBooting(false);
      return;
    }

    void bridge
      .getInitialState()
      .then((state) => {
        setStatus(state.status);
        setSettings(state.settings);
        setHistory(state.history);
        setSelectedId(state.history[0]?.id ?? null);
        document.body.dataset.theme = state.settings.theme;
        document.body.dataset.accent = state.settings.uiAccent;
      })
      .catch((error) => {
        setStatus((prev) => ({
          ...prev,
          watcherState: "error",
          lastError: error instanceof Error ? error.message : "Failed to initialize app state."
        }));
      })
      .finally(() => {
        const elapsedMs = Date.now() - bootStartedAt;
        const minVisibleMs = 1200;
        const waitMs = Math.max(0, minVisibleMs - elapsedMs);
        bootTimer = setTimeout(() => {
          setBooting(false);
        }, waitMs);
      });

    const disposeStatus = bridge.onStatus((next) => setStatus(next));
    const disposeHistory = bridge.onHistoryEvent((event) => {
      setHistory((prev) => upsertHistory(prev, event));
      setSelectedId((prev) => prev ?? event.id);
    });
    const disposeToast = bridge.onToast((toast) => {
      setToasts((prev) => [toast, ...prev].slice(0, 4));
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== toast.id));
      }, 4200);
    });

    return () => {
      if (bootTimer) {
        clearTimeout(bootTimer);
      }
      disposeStatus();
      disposeHistory();
      disposeToast();
    };
  }, [bridge]);

  const filteredHistory = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter((item) =>
      [item.appId, item.gameName, item.sourceFileName, item.copyStatus, item.targetPath ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [history, deferredSearch]);

  const selected = filteredHistory.find((item) => item.id === selectedId) ?? filteredHistory[0] ?? null;
  const activeAccount = useMemo(
    () => settings.accounts.find((account) => account.id === settings.activeAccountId) ?? settings.accounts[0] ?? null,
    [settings.accounts, settings.activeAccountId]
  );

  async function runAsync(
    action: () => Promise<unknown>,
    label = "Working...",
    actionKey: string | null = null
  ): Promise<void> {
    setBusy(true);
    setBusyLabel(label);
    setBusyAction(actionKey);
    try {
      await action();
    } finally {
      setBusy(false);
      setBusyAction(null);
    }
  }

  async function onToggleWatch(): Promise<void> {
    if (status.watcherState === "watching") {
      await runAsync(async () => {
        await bridge?.stopWatching();
      }, "Stopping watcher...", "watch-toggle");
      return;
    }
    await runAsync(async () => {
      await bridge?.startWatching();
    }, "Starting watcher...", "watch-toggle");
  }

  async function onRescan(): Promise<void> {
    await runAsync(async () => {
      await bridge?.rescan();
    }, "Scanning folders...", "rescan");
  }

  async function onClearHistory(): Promise<void> {
    await runAsync(async () => {
      await bridge?.clearHistory();
      setHistory([]);
      setSelectedId(null);
    }, "Clearing history...", "clear-history");
  }

  async function onExport(fmt: ExportFormat): Promise<void> {
    await runAsync(async () => {
      await bridge?.exportLog(fmt);
    }, `Exporting ${fmt.toUpperCase()}...`, "export");
  }

  async function onCopy(value: string): Promise<void> {
    await bridge?.copyToClipboard(value);
  }

  async function onReveal(path: string): Promise<void> {
    await bridge?.revealInExplorer(path);
  }

  async function onPickFolder(purpose: "watched" | "save" | "workspace"): Promise<void> {
    if (!bridge) return;
    const result = await bridge.pickFolder(purpose);
    if (result.canceled || !result.path) {
      return;
    }
    if (purpose === "watched") {
      await bridge.setWatchedFolder(result.path);
      setSettings((prev) => ({ ...prev, watchedFolder: result.path! }));
      return;
    }
    if (purpose === "save") {
      await bridge.setSaveFolder(result.path);
      setSettings((prev) => ({ ...prev, saveFolder: result.path! }));
      return;
    }
    await bridge.updateSettings({ websiteWorkspacePath: result.path });
    setSettings((prev) => ({ ...prev, websiteWorkspacePath: result.path! }));
  }

  async function onWebsiteSync(): Promise<void> {
    await runAsync(async () => {
      await bridge?.websiteSync();
    }, "Syncing website files...", "website-sync");
  }

  async function onWebsiteRelease(): Promise<void> {
    await runAsync(async () => {
      await bridge?.websiteRelease();
    }, "Publishing website...", "website-release");
  }

  async function onPublishManifests(): Promise<void> {
    await runAsync(async () => {
      await bridge?.websitePublishManifests();
    }, "Publishing manifests...", "website-manifests");
  }

  async function onRemoveGame(fileName: string): Promise<void> {
    await bridge?.websiteRemoveGame(fileName);
  }

  return (
    <div className="app-shell">
      {booting && (
        <div className="boot-overlay">
          <div className="boot-card">
            <LoaderCircle size={30} className="spinner" />
            <h2>Preparing Steam Lua Watcher</h2>
            <p>Loading your folders, history, and watcher status...</p>
            <div className="boot-progress" />
          </div>
        </div>
      )}
      {!booting && busy && (
        <div className="work-overlay" role="status" aria-live="polite">
          <div className="work-card">
            <LoaderCircle size={26} className="spinner" />
            <h3>{busyLabel}</h3>
            <div className="loading-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>
      )}

      <header className="header card">
        <div>
          <h1>Steam Lua Watcher</h1>
          <p>Capture short-lived Steam Lua plugin files with resilient retries.</p>
          {activeAccount && (
            <span className={`account-chip accent-${activeAccount.accent}`}>
              {activeAccount.displayName} · {activeAccount.role}
            </span>
          )}
        </div>
        <div className={`status-badge ${statusToTone[status.watcherState]} ${busy ? "busy" : ""}`}>
          {busy ? busyLabel : badgeText(status.watcherState)}
        </div>
      </header>

      <section className="toolbar card">
        <div className="path-block">
          <span className="label">Watched folder</span>
          <code>{settings.watchedFolder}</code>
        </div>
        <div className="path-block">
          <span className="label">Save folder</span>
          <code>{settings.saveFolder}</code>
        </div>
        <div className="button-row">
          <button disabled={busy} onClick={onToggleWatch} className="primary">
            {status.watcherState === "watching" ? <PauseCircle size={16} /> : <PlayCircle size={16} />}
            {status.watcherState === "watching" ? "Stop Watching" : "Start Watching"}
          </button>
          <button disabled={busy} onClick={onRescan}>
            <RefreshCw size={16} className={busyAction === "rescan" ? "spinner" : ""} />
            Rescan
          </button>
          <button disabled={busy} onClick={onClearHistory}>
            <Trash2 size={16} />
            Clear History
          </button>
          <button disabled={busy} onClick={() => void bridge?.openSaveFolder()}>
            <FolderUp size={16} />
            Open Save Folder
          </button>
          <button disabled={busy} onClick={() => void onPickFolder("watched")}>
            Choose Watched Folder
          </button>
          <button disabled={busy} onClick={() => void onPickFolder("save")}>
            Choose Save Folder
          </button>
          <button disabled={busy} onClick={() => void onExport("json")}>
            Export JSON
          </button>
          <button disabled={busy} onClick={() => void onExport("txt")}>
            Export TXT
          </button>
          <button disabled={busy} onClick={() => void onWebsiteSync()}>
            <Globe size={16} />
            Sync Website
          </button>
          <button disabled={busy} onClick={() => void onWebsiteRelease()}>
            <Globe size={16} />
            Publish Website
          </button>
          <button disabled={busy} onClick={() => void onPublishManifests()}>
            <Globe size={16} />
            Publish Manifests
          </button>
          <button disabled={busy} onClick={() => setCatalogOpen(true)}>
            <Trash2 size={16} />
            Manage Site
          </button>
          <button onClick={() => setSettingsOpen(true)} className="settings-trigger">
            <Settings size={16} />
            Settings
          </button>
        </div>
      </section>

      <section className="content">
        <div className="history-pane card">
          <div className="history-header">
            <h2>Capture History</h2>
            <label className="search">
              <Search size={14} />
              <input
                placeholder="Search app id, game, filename..."
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
              />
            </label>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="empty-state">
              <FolderSearch size={40} />
              <h3>No captures yet</h3>
              <p>When a new Steam Lua file appears, it will be listed here with capture result details.</p>
            </div>
          ) : (
            <div className="history-list">
              {filteredHistory.map((item) => (
                <button
                  key={item.id}
                  className={`history-row ${selected?.id === item.id ? "active" : ""}`}
                  onClick={() => setSelectedId(item.id)}
                  onDoubleClick={() => item.targetPath && void onReveal(item.targetPath)}
                >
                  <span className="time">{formatTime(item.timestamp)}</span>
                  <span className="app-id">{item.appId}</span>
                  <span className="game-name">{item.gameName}</span>
                  <span className={`pill ${item.copyStatus}`}>{item.copyStatus}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="details-pane card">
          <h2>Details</h2>
          {!selected ? (
            <p className="muted">Select an item to inspect its full capture details.</p>
          ) : (
            <div className="details-grid">
              <DetailItem label="Timestamp" value={formatTime(selected.timestamp)} />
              <DetailItem
                label="App ID"
                value={
                  <span className="inline-action">
                    {selected.appId}
                    <button onClick={() => void onCopy(selected.appId)}>
                      <ClipboardCopy size={14} />
                      Copy
                    </button>
                  </span>
                }
              />
              <DetailItem label="Game Name" value={selected.gameName} />
              <DetailItem label="Source File" value={selected.sourceFileName} />
              <DetailItem label="Source Path" value={selected.sourcePath} />
              <DetailItem
                label="Target Path"
                value={
                  selected.targetPath ? (
                    <span className="inline-action">
                      {selected.targetPath}
                      <button onClick={() => void onCopy(selected.targetPath!)}>
                        <ClipboardCopy size={14} />
                        Copy
                      </button>
                      <button onClick={() => void onReveal(selected.targetPath!)}>Open</button>
                    </span>
                  ) : (
                    "-"
                  )
                }
              />
              <DetailItem label="Status" value={selected.copyStatus} />
              <DetailItem label="Error" value={selected.errorMessage ?? "-"} />
            </div>
          )}
        </aside>
      </section>

      <footer className="footer">
        <span>
          {status.watcherState === "error" ? <CircleAlert size={14} /> : <CheckCircle2 size={14} />}
          {status.lastError ?? `Watching ${status.watchedFolder}`}
        </span>
      </footer>

      <div className="toast-stack">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.level}`}>
            {toast.message}
          </div>
        ))}
      </div>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onPickWorkspace={async () => {
            await onPickFolder("workspace");
          }}
          onSave={async (next) => {
            const active = next.accounts.find((account) => account.id === next.activeAccountId) ?? next.accounts[0];
            const normalized = {
              ...next,
              activeAccountId: active?.id ?? "",
              devKeyUnlocked: active?.role === "developer"
            };
            const result = await bridge?.updateSettings(normalized);
            const saved = result?.settings ?? normalized;
            setSettings(saved);
            document.body.dataset.theme = saved.theme;
            document.body.dataset.accent = saved.uiAccent;
            setSettingsOpen(false);
          }}
        />
      )}

      {catalogOpen && (
        <ManageSiteModal
          bridge={bridge}
          onClose={() => setCatalogOpen(false)}
          onRemove={onRemoveGame}
        />
      )}
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: ReactNode }): ReactElement {
  return (
    <div className="detail-item">
      <span className="label">{label}</span>
      <div className="value">{value}</div>
    </div>
  );
}

// ─── Manage Site Modal ───────────────────────────────────────────────────────

function ManageSiteModal({
  bridge,
  onClose,
  onRemove
}: {
  bridge: Window["api"] | undefined;
  onClose: () => void;
  onRemove: (fileName: string) => Promise<void>;
}): ReactElement {
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [confirmEntry, setConfirmEntry] = useState<CatalogEntry | null>(null);
  const [removingFile, setRemovingFile] = useState<string | null>(null);

  useEffect(() => {
    async function load(): Promise<void> {
      if (!bridge) {
        setLoadError("Bridge not available.");
        setLoading(false);
        return;
      }
      const result = await bridge.websiteReadCatalog();
      if (result.ok && result.items) {
        setEntries(result.items as CatalogEntry[]);
      } else {
        setLoadError(result.message ?? "Failed to load catalog. Try syncing first.");
      }
      setLoading(false);
    }
    void load();
  }, [bridge]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.gameName.toLowerCase().includes(q) ||
        e.appId.includes(q) ||
        e.fileName.toLowerCase().includes(q)
    );
  }, [entries, search]);

  async function handleConfirmedRemove(entry: CatalogEntry): Promise<void> {
    setConfirmEntry(null);
    setRemovingFile(entry.fileName);
    try {
      await onRemove(entry.fileName);
      setEntries((prev) => prev.filter((e) => e.fileName !== entry.fileName));
    } finally {
      setRemovingFile(null);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal card modal-pop"
        onClick={(e) => e.stopPropagation()}
        style={{ minWidth: 560, maxWidth: 780, width: "90vw" }}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Manage Site Catalog</h3>
          <button onClick={onClose} style={{ padding: "4px 8px" }}>
            <X size={16} />
          </button>
        </div>
        <p className="muted" style={{ marginTop: 0, marginBottom: 14, fontSize: "0.88rem" }}>
          Remove a game to delete its <code>.lua</code> file from your save folder and re-sync the catalog.
          Hit <strong>Publish Website</strong> afterwards to push the changes live.
        </p>

        {/* Search */}
        <label className="search" style={{ display: "flex", marginBottom: 12 }}>
          <Search size={14} />
          <input
            placeholder="Search game name, app ID or filename…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus
          />
        </label>

        {/* Body */}
        {loading && <p className="muted">Loading catalog…</p>}

        {!loading && loadError && (
          <p style={{ color: "var(--clr-err, #f87171)", margin: "8px 0" }}>{loadError}</p>
        )}

        {!loading && !loadError && filtered.length === 0 && (
          <p className="muted">No entries match your search.</p>
        )}

        {!loading && !loadError && filtered.length > 0 && (
          <div
            style={{
              maxHeight: 420,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 4,
              marginBottom: 8
            }}
          >
            {filtered.map((entry) => (
              <div
                key={entry.fileName}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "var(--clr-surface-2, rgba(255,255,255,0.04))",
                  border: "1px solid var(--clr-border, rgba(255,255,255,0.07))"
                }}
              >
                <span style={{ fontWeight: 600, minWidth: 72, fontSize: "0.8rem", opacity: 0.6 }}>
                  {entry.appId}
                </span>
                <span style={{ flex: 1, fontSize: "0.93rem" }}>{entry.gameName}</span>
                <span style={{ fontSize: "0.8rem", opacity: 0.45, whiteSpace: "nowrap" }}>
                  {entry.sizeLabel}
                </span>
                <button
                  disabled={removingFile === entry.fileName}
                  onClick={() => setConfirmEntry(entry)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    padding: "4px 12px",
                    fontSize: "0.82rem",
                    color: "var(--clr-err, #f87171)",
                    borderColor: "var(--clr-err, #f87171)",
                    opacity: removingFile === entry.fileName ? 0.5 : 1
                  }}
                >
                  <Trash2 size={13} />
                  {removingFile === entry.fileName ? "Removing…" : "Remove"}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Footer */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
          <span className="muted" style={{ fontSize: "0.82rem" }}>
            {entries.length} game{entries.length !== 1 ? "s" : ""} in catalog
          </span>
          <button onClick={onClose}>Close</button>
        </div>

        {/* Confirm dialog */}
        {confirmEntry && (
          <div
            className="modal-backdrop"
            onClick={() => setConfirmEntry(null)}
            style={{ borderRadius: "inherit" }}
          >
            <div className="modal card modal-pop" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
              <h3 style={{ marginTop: 0 }}>Remove game?</h3>
              <p>
                This will permanently delete <strong>{confirmEntry.gameName}</strong> (
                <code>{confirmEntry.fileName}</code>) from your save folder and re-sync the local catalog.
              </p>
              <p className="muted" style={{ fontSize: "0.88rem" }}>
                You'll still need to hit <strong>Publish Website</strong> to push changes live.
              </p>
              <div className="button-row" style={{ marginTop: 16, justifyContent: "flex-end" }}>
                <button onClick={() => setConfirmEntry(null)}>Cancel</button>
                <button
                  className="primary"
                  style={{ background: "var(--clr-err, #ef4444)", borderColor: "var(--clr-err, #ef4444)" }}
                  onClick={() => void handleConfirmedRemove(confirmEntry)}
                >
                  <Trash2 size={14} />
                  Delete &amp; Re-sync
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Settings Modal ──────────────────────────────────────────────────────────

function SettingsModal({
  settings,
  onClose,
  onPickWorkspace,
  onSave
}: {
  settings: AppSettings;
  onClose: () => void;
  onPickWorkspace: () => Promise<void>;
  onSave: (settings: AppSettings) => Promise<void>;
}): ReactElement {
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [newAccount, setNewAccount] = useState<AccountDraft>({
    displayName: "",
    email: "",
    role: "viewer",
    accent: "cyan"
  });

  const activeAccount =
    draft.accounts.find((account) => account.id === draft.activeAccountId) ?? draft.accounts[0] ?? null;

  function setActiveAccount(accountId: string): void {
    setDraft((prev) => {
      const nextAccounts = prev.accounts.map((account) =>
        account.id === accountId ? { ...account, lastActiveAt: new Date().toISOString() } : account
      );
      const active = nextAccounts.find((account) => account.id === accountId) ?? nextAccounts[0];
      return {
        ...prev,
        accounts: nextAccounts,
        activeAccountId: active?.id ?? "",
        devKeyUnlocked: active?.role === "developer"
      };
    });
  }

  function removeAccount(accountId: string): void {
    setDraft((prev) => {
      if (prev.accounts.length <= 1) return prev;
      const nextAccounts = prev.accounts.filter((account) => account.id !== accountId);
      const nextActiveId = prev.activeAccountId === accountId ? nextAccounts[0].id : prev.activeAccountId;
      const active = nextAccounts.find((account) => account.id === nextActiveId) ?? nextAccounts[0];
      return {
        ...prev,
        accounts: nextAccounts,
        activeAccountId: active?.id ?? "",
        devKeyUnlocked: active?.role === "developer"
      };
    });
  }

  function addAccount(): void {
    const name = newAccount.displayName.trim();
    const email = newAccount.email.trim();
    if (!name || !email) {
      return;
    }
    const created = createAccountFromDraft(newAccount);
    setDraft((prev) => ({
      ...prev,
      accounts: [created, ...prev.accounts],
      activeAccountId: created.id,
      devKeyUnlocked: created.role === "developer"
    }));
    setNewAccount({
      displayName: "",
      email: "",
      role: "viewer",
      accent: "cyan"
    });
  }

  async function save(): Promise<void> {
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card modal-pop" onClick={(event) => event.stopPropagation()}>
        <h3>Settings</h3>

        <div className="account-zone">
          <div className="account-zone-header">
            <h4>Accounts</h4>
            {activeAccount && (
              <span className={`account-chip accent-${activeAccount.accent}`}>
                Active: {activeAccount.displayName} ({activeAccount.role})
              </span>
            )}
          </div>

          <div className="account-list">
            {draft.accounts.map((account) => (
              <div
                key={account.id}
                className={`account-card accent-${account.accent} ${account.id === draft.activeAccountId ? "active" : ""}`}
              >
                <div className="account-card-main">
                  <div>
                    <strong>{account.displayName}</strong>
                    <p>{account.email}</p>
                  </div>
                  <span className="pill role-pill">{account.role}</span>
                </div>
                <small>{ROLE_COPY[account.role]}</small>
                <div className="account-actions">
                  <button type="button" onClick={() => setActiveAccount(account.id)}>
                    Set Active
                  </button>
                  <button
                    type="button"
                    disabled={draft.accounts.length <= 1}
                    onClick={() => removeAccount(account.id)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="new-account-form">
            <h4>Add account</h4>
            <div className="new-account-grid">
              <input
                value={newAccount.displayName}
                onChange={(e) => setNewAccount((prev) => ({ ...prev, displayName: e.target.value }))}
                placeholder="Display name"
              />
              <input
                value={newAccount.email}
                onChange={(e) => setNewAccount((prev) => ({ ...prev, email: e.target.value }))}
                placeholder="Email"
              />
            </div>
            <div className="new-account-grid">
              <select
                value={newAccount.role}
                onChange={(e) => setNewAccount((prev) => ({ ...prev, role: e.target.value as AccountRole }))}
              >
                <option value="developer">Developer</option>
                <option value="operator">Operator</option>
                <option value="viewer">Viewer</option>
              </select>
              <select
                value={newAccount.accent}
                onChange={(e) => setNewAccount((prev) => ({ ...prev, accent: e.target.value as AccountAccent }))}
              >
                <option value="cyan">Cyan</option>
                <option value="emerald">Emerald</option>
                <option value="amber">Amber</option>
                <option value="rose">Rose</option>
              </select>
            </div>
            <button type="button" className="primary" onClick={addAccount}>
              Add Account
            </button>
          </div>
        </div>

        <label className="input-block">
          Theme
          <select value={draft.theme} onChange={(e) => setDraft({ ...draft, theme: e.target.value as AppSettings["theme"] })}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="catppuccin-latte">Catppuccin Latte</option>
            <option value="catppuccin-frappe">Catppuccin Frappe</option>
            <option value="catppuccin-macchiato">Catppuccin Macchiato</option>
            <option value="catppuccin-mocha">Catppuccin Mocha</option>
          </select>
        </label>

        <label className="input-block">
          Accent color
          <select value={draft.uiAccent} onChange={(e) => setDraft({ ...draft, uiAccent: e.target.value as AppSettings["uiAccent"] })}>
            <option value="blue">Blue</option>
            <option value="purple">Purple</option>
            <option value="light-pink">Light Pink</option>
            <option value="rose-red">Rose Red</option>
            <option value="aqua-blue">Aqua Blue</option>
            <option value="orange">Orange</option>
          </select>
        </label>

        <label className="input-block">
          Watched folder
          <input
            value={draft.watchedFolder}
            onChange={(e) => setDraft({ ...draft, watchedFolder: e.target.value })}
            placeholder="C:\\Program Files (x86)\\Steam\\config\\stplug-in"
          />
        </label>

        <label className="input-block">
          Save folder
          <input value={draft.saveFolder} onChange={(e) => setDraft({ ...draft, saveFolder: e.target.value })} />
        </label>

        <label className="input-block">
          Website workspace folder
          <input
            value={draft.websiteWorkspacePath}
            onChange={(e) => setDraft({ ...draft, websiteWorkspacePath: e.target.value })}
            placeholder="C:\\Users\\you\\CODEX\\Manifest Manager"
          />
          <button type="button" onClick={() => void onPickWorkspace()}>
            Browse Workspace Folder
          </button>
        </label>

        <label className="input-block">
          Watcher delay (ms)
          <input
            type="number"
            min={0}
            max={60000}
            step={50}
            value={draft.watcherDelayMs}
            onChange={(e) => setDraft({ ...draft, watcherDelayMs: Math.max(0, Number(e.target.value || 0)) })}
          />
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.syncBotAnnouncementsEnabled}
            onChange={(e) => setDraft({ ...draft, syncBotAnnouncementsEnabled: e.target.checked })}
          />
          Post sync report to Discord bot (total manifests + last sync)
        </label>

        <label className="input-block">
          Sync bot bridge URL
          <input
            value={draft.syncBotBridgeUrl}
            onChange={(e) => setDraft({ ...draft, syncBotBridgeUrl: e.target.value })}
            placeholder="http://YOUR_VPS_IP:8787/sync-report"
          />
        </label>

        <label className="input-block">
          Sync bot bridge token
          <input
            value={draft.syncBotBridgeToken}
            onChange={(e) => setDraft({ ...draft, syncBotBridgeToken: e.target.value })}
            placeholder="ADMIN_BRIDGE_TOKEN value"
          />
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.notificationsEnabled}
            onChange={(e) => setDraft({ ...draft, notificationsEnabled: e.target.checked })}
          />
          Enable desktop notifications
        </label>

        <label className="checkbox-row">
          <input type="checkbox" checked={activeAccount?.role === "developer"} readOnly />
          Developer mode is tied to the active account role
        </label>

        <div className="button-row">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={saving} onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
