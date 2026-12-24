import { build as bundle } from "esbuild"
import { build } from "vite"
import tailwind from "@tailwindcss/vite"
import { resolve } from "node:path"
import { rmSync } from "node:fs"
const offline = process.argv.includes("--offline")
rmSync("dist", { recursive: true, force: true })
const define = { __OFFLINE__: String(offline) }
await bundle({
  entryPoints: { main: "src/main/launch.ts", worker: "src/workers/library.ts", preload: "src/preload.ts", tests: "tests/integration.ts", e2e: "tests/e2e.ts",
    ...(offline ? {} : { modelInstaller: "src/main/faceModels.ts" }) },
  platform: "node", target: "node24", format: "cjs", outdir: "dist", outExtension: { ".js": ".cjs" }, bundle: true, define,
  external: ["electron", "sharp", "better-sqlite3", "onnxruntime-node", "exiftool-vendored", "node:sqlite"]
})
await build({
  root: "src/renderer", base: "./", plugins: [tailwind()], define,
  resolve: { alias: offline ? { "@tanstack/react-virtual": resolve("src/renderer/offlineVirtual.ts") } : {} },
  build: { outDir: resolve("dist/ui"), emptyOutDir: true, rolldownOptions: {
    onwarn(warning, defaultHandler) {
      // These directives only mark React server/client boundaries; this is an Electron-only renderer.
      if (warning.code === "MODULE_LEVEL_DIRECTIVE" && /(?:^|[/\\])node_modules[/\\](?:@base-ui|lucide-react)[/\\]/.test(warning.id ?? "") &&
          /use client/.test(warning.message)) return
      defaultHandler(warning)
    }
  } }
})
