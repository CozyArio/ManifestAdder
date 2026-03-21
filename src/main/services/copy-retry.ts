import fs from "node:fs/promises";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function copyFileWithRetry(
  sourcePath: string,
  targetPath: string,
  delays: number[]
): Promise<string> {
  let lastError: unknown;
  for (const delayMs of delays) {
    if (delayMs > 0) {
      await wait(delayMs);
    }

    try {
      await fs.copyFile(sourcePath, targetPath);
      return targetPath;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error("Unable to copy file after retry attempts.");
}
