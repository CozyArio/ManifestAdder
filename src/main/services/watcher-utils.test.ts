import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractAppIdFromFilename,
  getUniqueTargetPath,
  saveFolderHasAppId,
  sanitizeForWindowsFileName
} from "./watcher-utils";

describe("watcher-utils", () => {
  it("extracts app id from valid lua filename", () => {
    expect(extractAppIdFromFilename("2535830.lua")).toBe("2535830");
    expect(extractAppIdFromFilename("2535830_anything.lua")).toBe("2535830");
    expect(extractAppIdFromFilename("abc.lua")).toBeNull();
  });

  it("sanitizes windows file name", () => {
    expect(sanitizeForWindowsFileName('A<B>C:"/\\|?*')).toBe("A B C");
    expect(sanitizeForWindowsFileName("CON")).toBe("CON_game");
    expect(sanitizeForWindowsFileName("   ")).toBe("Unknown");
  });

  it("returns unique target path when collisions exist", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "lua-watcher-"));
    const initial = path.join(tempRoot, "2535830_Test Game.lua");
    await fs.writeFile(initial, "a", "utf-8");

    const unique = await getUniqueTargetPath(initial);
    expect(unique).toMatch(/2535830_Test Game_2\.lua$/);
  });

  it("detects existing app id manifest in save folder", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "lua-watcher-"));
    await fs.writeFile(path.join(tempRoot, "374320_DARK SOULS III.lua"), "a", "utf-8");

    await expect(saveFolderHasAppId(tempRoot, "374320")).resolves.toBe(true);
    await expect(saveFolderHasAppId(tempRoot, "999999")).resolves.toBe(false);
  });
});
