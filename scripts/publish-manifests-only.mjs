import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { getDefaultSourceDir, syncCatalog } from "./sync-site-catalog-lib.mjs";

const projectRoot = process.cwd();
const websiteRoot = path.resolve(projectRoot, "website");
const distRoot = path.resolve(projectRoot, "website-dist");
const sourceDir = process.env.LUA_CAPTURE_DIR || getDefaultSourceDir();

async function copyDir(src, dest) {
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(dest, { recursive: true });
  await fs.cp(src, dest, { recursive: true });
}

async function copyFile(src, dest) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
}

function runCommand(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: process.env,
      stdio: "inherit"
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} failed with exit ${code}`));
    });
  });
}

async function main() {
  const result = await syncCatalog({ sourceDir, websiteRoot });
  console.log(`Manifest catalog synced: ${result.total} file(s) from ${sourceDir}`);

  const srcFiles = path.join(websiteRoot, "public", "files");
  const srcCatalog = path.join(websiteRoot, "public", "data", "catalog.json");
  const dstFiles = path.join(distRoot, "files");
  const dstCatalog = path.join(distRoot, "data", "catalog.json");

  await copyDir(srcFiles, dstFiles);
  await copyFile(srcCatalog, dstCatalog);
  console.log("Copied files and catalog into website-dist.");

  const isWin = process.platform === "win32";
  const command = isWin ? "cmd.exe" : "netlify";
  const args = isWin
    ? ["/d", "/s", "/c", "netlify deploy --prod --dir website-dist --functions netlify/functions"]
    : ["deploy", "--prod", "--dir", "website-dist", "--functions", "netlify/functions"];

  await runCommand(command, args, projectRoot);
}

await main();

