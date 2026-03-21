import path from "node:path";
import { getDefaultSourceDir, syncCatalog } from "./sync-site-catalog-lib.mjs";

const sourceDir = getDefaultSourceDir();
const websiteRoot = path.resolve(process.cwd(), "website");
const catalog = await syncCatalog({ sourceDir, websiteRoot });

console.log(`Website catalog synced: ${catalog.total} file(s).`);
console.log(`Source: ${sourceDir}`);
