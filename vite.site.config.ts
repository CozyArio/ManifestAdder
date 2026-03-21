import { defineConfig } from "vite";
import path from "node:path";
import { syncCatalog } from "./scripts/sync-site-catalog-lib.mjs";

export default defineConfig({
  root: path.resolve(__dirname, "website"),
  plugins: [
    {
      name: "site-sync-endpoint",
      configureServer(server) {
        server.middlewares.use("/api/sync", async (req, res) => {
          if (req.method !== "POST") {
            res.statusCode = 405;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
            return;
          }

          try {
            const catalog = await syncCatalog({
              sourceDir: process.env.LUA_CAPTURE_DIR,
              websiteRoot: path.resolve(__dirname, "website")
            });
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true, total: catalog.total, generatedAt: catalog.generatedAt }));
          } catch (error) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(
              JSON.stringify({
                ok: false,
                error: error instanceof Error ? error.message : String(error)
              })
            );
          }
        });
      }
    }
  ],
  build: {
    outDir: path.resolve(__dirname, "website-dist"),
    emptyOutDir: true
  },
  server: {
    port: 4180,
    host: true
  },
  preview: {
    port: 4180,
    host: true
  }
});
