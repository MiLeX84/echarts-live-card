import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const isProd = !!process.env.CI || process.env.BUILD_MODE === "production";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf-8")) as {
  version: string;
};

export default defineConfig({
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env": {},
    // single source of truth for the console banner version
    __CARD_VERSION__: JSON.stringify(pkg.version),
  },
  // ─────────────────────────────────────────────
  // Dev server (unchanged from yours)
  // ─────────────────────────────────────────────
  server: {
    host: true,
    port: 5173,
    cors: true,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  },

  // ─────────────────────────────────────────────
  // Build for Home Assistant
  // ─────────────────────────────────────────────
  build: {
    // HA + modern browsers are fine with this
    target: "es2022",

    // Source maps always built. Release builds use "hidden": the .map is produced
    // (attached to the GitHub release) but the .js has no sourceMappingURL, so
    // browsers don't request a file HACS never installs (upstream issue #1).
    sourcemap: isProd ? "hidden" : true,

    // Minify in production (CI / BUILD_MODE=production), skip for local dev debugging
    minify: isProd ? "esbuild" : false,

    // HA prefers single-file JS
    cssCodeSplit: false,

    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "echarts-live-card.js",
    },

    rollupOptions: {
      output: {
        // 🔴 Force everything into ONE file
        inlineDynamicImports: true,
      },
    },

    outDir: "dist",
    emptyOutDir: true,
  },

  // ─────────────────────────────────────────────
  // esbuild settings — keep function/class names in dev for readable stack traces
  // ─────────────────────────────────────────────
  esbuild: {
    keepNames: !isProd,
  },
});
