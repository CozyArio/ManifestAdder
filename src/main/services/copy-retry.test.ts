import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyFileWithRetry } from "./copy-retry";

describe("copyFileWithRetry", () => {
  it("copies file when source exists", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "copy-retry-"));
    const source = path.join(tempRoot, "input.lua");
    const target = path.join(tempRoot, "output.lua");

    await fs.writeFile(source, "print('hello')", "utf-8");
    const copiedPath = await copyFileWithRetry(source, target, [0]);
    const content = await fs.readFile(copiedPath, "utf-8");

    expect(content).toContain("hello");
  });

  it("throws when source is missing after retries", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "copy-retry-missing-"));
    const source = path.join(tempRoot, "missing.lua");
    const target = path.join(tempRoot, "output.lua");

    await expect(copyFileWithRetry(source, target, [0, 1, 1])).rejects.toBeTruthy();
  });
});

