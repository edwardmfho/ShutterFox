import { build, Platform } from "electron-builder"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { stageBundledModels } from "../dist/modelInstaller.cjs"
import { releaseSecurity, signLinuxArtifacts } from "./release-security.mjs"
const unsigned = process.argv.includes("--unsigned")
if (process.argv.slice(2).some(arg => arg !== "--unsigned")) throw Error("Unknown packaging option")
const security = releaseSecurity(unsigned)
process.env.CSC_IDENTITY_AUTO_DISCOVERY = unsigned ? "false" : "true"
if (unsigned) {
  delete process.env.CSC_LINK
  delete process.env.CSC_KEY_PASSWORD
}
let homepage = process.env.SHUTTERFOX_HOMEPAGE ?? process.env.PIXTRAY_HOMEPAGE
if (!homepage) {
  try {
    const remote = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    const url = new URL(remote.replace(/^git@([^:]+):/, "https://$1/").replace(/\.git$/, ""))
    if (url.protocol === "https:") homepage = url.origin + url.pathname
  } catch { }
}
// DEB and RPM require a project URL. Local source builds point to the installed manual.
let linux
if (process.platform === "linux") {
  try { execFileSync("rpmbuild", ["--version"], { stdio: "ignore" }) }
  catch {
    console.warn("rpmbuild is unavailable; packaging AppImage and DEB only")
    linux = Platform.LINUX.createTarget(["AppImage", "deb"])
  }
}
const staging = await mkdtemp(join(tmpdir(), "shutterfox-package-"))
try {
  const models = await stageBundledModels(staging, new AbortController().signal, console.log, fetch)
  const artifacts = await build({
    publish: "never", ...(linux ? { targets: linux } : {}), config: {
      extends: "./electron-builder.yml", ...security,
      extraMetadata: { homepage: homepage || "file:///opt/ShutterFox/resources/README.md" },
      extraResources: ["README.md", { from: "src/renderer/fonts/Inter-LICENSE.txt", to: "Inter-LICENSE.txt" }, { from: models, to: "models" }]
    }
  })
  if (!unsigned && process.platform === "linux") await signLinuxArtifacts(artifacts)
} finally { await rm(staging, { recursive: true, force: true }) }
