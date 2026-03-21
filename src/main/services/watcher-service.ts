import chokidar, { type FSWatcher } from "chokidar";
import fs from "node:fs/promises";
import path from "node:path";
import type { CaptureEvent } from "../../shared/types";
import { SteamService } from "./steam-service";
import {
  classifyFsError,
  extractAppIdFromFilename,
  saveFolderHasAppId,
  sanitizeForWindowsFileName
} from "./watcher-utils";
import { copyFileWithRetry } from "./copy-retry";

export interface WatcherHooks {
  onEvent: (event: CaptureEvent) => void;
  onError: (message: string) => void;
  onInfo: (message: string) => void;
  onCaptureResult: (success: boolean, event: CaptureEvent) => void;
}

export class WatcherService {
  private watcher: FSWatcher | null = null;
  private steam = new SteamService();
  private recentSources = new Map<string, number>();
  private inFlightAppIds = new Set<string>();
  private captureDelayMs = 250;

  constructor(private hooks: WatcherHooks) {}

  setCaptureDelayMs(delayMs: number): void {
    this.captureDelayMs = Math.max(0, Math.min(60000, Math.round(delayMs)));
  }

  private getRetryDelays(): number[] {
    const d = this.captureDelayMs;
    if (d <= 0) return [0, 10, 20, 35];
    return [
      0,
      Math.round(d * 0.25),
      Math.round(d * 0.5),
      Math.round(d * 0.75),
      d,
      Math.round(d * 1.5),
      Math.round(d * 2),
      Math.round(d * 3)
    ];
  }

  async startWatching(watchedFolder: string, saveFolder: string): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
    await fs.mkdir(saveFolder, { recursive: true });

    this.watcher = chokidar.watch(watchedFolder, {
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 25,
        pollInterval: 10
      }
    });

    this.watcher.on("add", (sourcePath) => {
      void this.handleCandidate(sourcePath, saveFolder);
    });

    this.watcher.on("change", (sourcePath) => {
      void this.handleCandidate(sourcePath, saveFolder);
    });

    this.watcher.on("error", (err) => {
      const classified = classifyFsError(err);
      this.hooks.onError(classified.message);
    });
  }

  async stopWatching(): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  async preloadExisting(watchedFolder: string, saveFolder: string): Promise<void> {
    await this.scanFolder(watchedFolder, saveFolder);
  }

  async rescanNow(watchedFolder: string, saveFolder: string): Promise<void> {
    this.recentSources.clear();
    this.inFlightAppIds.clear();
    await this.scanFolder(watchedFolder, saveFolder);
  }

  private async scanFolder(watchedFolder: string, saveFolder: string): Promise<void> {
    try {
      const files = await fs.readdir(watchedFolder);
      const candidates = files.filter((name) => name.toLowerCase().endsWith(".lua"));
      const results = await Promise.all(
        candidates.map((name) => this.handleCandidate(path.join(watchedFolder, name), saveFolder))
      );

      const captured = results.filter((result) => result === "captured").length;
      const skippedAsExisting = results.filter((result) => result === "skipped-existing").length;
      if (captured === 0) {
        this.hooks.onInfo("No new manifests detected. Generate more to see them.");
      } else {
        this.hooks.onInfo(
          `Scanned ${candidates.length} Lua file(s): ${captured} new capture(s), ${skippedAsExisting} already saved.`
        );
      }
    } catch (err) {
      const classified = classifyFsError(err);
      this.hooks.onError(classified.message);
    }
  }

  private async handleCandidate(sourcePath: string, saveFolder: string): Promise<"captured" | "skipped-existing" | "skipped"> {
    const sourceFileName = path.basename(sourcePath);
    const appId = extractAppIdFromFilename(sourceFileName);

    if (!appId) {
      return "skipped";
    }

    if (this.inFlightAppIds.has(appId)) {
      return "skipped";
    }

    const processKey = `${sourcePath.toLowerCase()}`;
    const now = Date.now();
    const lastSeen = this.recentSources.get(processKey) ?? 0;
    if (now - lastSeen < 1500) {
      return "skipped";
    }
    this.recentSources.set(processKey, now);

    this.inFlightAppIds.add(appId);

    let currentEvent: CaptureEvent | null = null;

    try {
      const alreadyCaptured = await saveFolderHasAppId(saveFolder, appId);
      if (alreadyCaptured) {
        return "skipped-existing";
      }

      const eventId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const pendingEvent: CaptureEvent = {
        id: eventId,
        timestamp: new Date().toISOString(),
        appId,
        gameName: "Resolving...",
        gameNameKnown: false,
        sourcePath,
        sourceFileName,
        copyStatus: "pending"
      };
      currentEvent = pendingEvent;

      this.hooks.onEvent(pendingEvent);

      const steam = await this.steam.getGameName(appId);
      let finalEvent: CaptureEvent = {
        ...pendingEvent,
        gameName: steam.gameName,
        gameNameKnown: steam.gameNameKnown
      };
      currentEvent = finalEvent;
      this.hooks.onEvent(finalEvent);

      const safeName = sanitizeForWindowsFileName(finalEvent.gameName);
      const baseFileName = `${appId}_${safeName}.lua`;
      const baseTargetPath = path.join(saveFolder, baseFileName);
      const targetPath = await copyFileWithRetry(sourcePath, baseTargetPath, this.getRetryDelays());

      finalEvent = {
        ...finalEvent,
        copyStatus: "success",
        targetPath
      };
      currentEvent = finalEvent;
      this.hooks.onEvent(finalEvent);
      this.hooks.onCaptureResult(true, finalEvent);
      return "captured";
    } catch (err) {
      const classified = classifyFsError(err);
      const failedEvent: CaptureEvent = {
        ...(currentEvent ?? {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          timestamp: new Date().toISOString(),
          appId,
          gameName: "Unknown",
          gameNameKnown: false,
          sourcePath,
          sourceFileName
        }),
        copyStatus: "failed",
        errorCode: classified.code,
        errorMessage: classified.message
      };
      this.hooks.onEvent(failedEvent);
      this.hooks.onCaptureResult(false, failedEvent);
      return "skipped";
    } finally {
      this.inFlightAppIds.delete(appId);
    }
  }

}
