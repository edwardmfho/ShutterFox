import { spawnSync } from "node:child_process"
import electron from "electron"
function run(exe, args, env = process.env) {
  const result = spawnSync(exe, args, { env, stdio: "inherit", timeout: 120000 })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
run(electron, ["dist/tests.cjs"], { ...process.env, ELECTRON_RUN_AS_NODE: "1" })
if (process.argv.includes("--offline")) run(process.execPath, ["tests/dom.mjs"])
else run(electron, [...(process.env.CI && process.platform === "linux" ? ["--no-sandbox"] : []), "dist/e2e.cjs"])
