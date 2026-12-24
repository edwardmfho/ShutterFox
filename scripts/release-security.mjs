import { execFileSync } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

export function releaseSecurity(unsigned, platform = process.platform, env = process.env) {
  if (unsigned) return {
    directories: { output: "release/unsigned" },
    mac: { identity: null, notarize: false }, win: { signExecutable: false }
  }
  const requireVariables = names => {
    const missing = names.filter(name => !env[name]?.trim())
    if (missing.length) throw Error("Signed packaging requires " + missing.join(", ") + ". Use npm run package:unsigned only for local testing.")
  }
  if (platform === "darwin" || platform === "win32") requireVariables(["CSC_LINK", "CSC_KEY_PASSWORD"])
  if (platform === "darwin") requireVariables(["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"])
  if (platform === "linux") {
    requireVariables(["SHUTTERFOX_GPG_FINGERPRINT", "SHUTTERFOX_GPG_PASSPHRASE"])
    if (!/^(?:[A-Fa-f0-9]{40}|[A-Fa-f0-9]{64})$/.test(env.SHUTTERFOX_GPG_FINGERPRINT)) throw Error("Use a full GPG signing-key fingerprint")
  } else if (platform !== "darwin" && platform !== "win32") throw Error("Unsupported release platform")
  return {
    directories: { output: "release/signed" },
    mac: { forceCodeSigning: true, hardenedRuntime: true, notarize: true },
    win: { forceCodeSigning: true, signExecutable: true }
  }
}

export async function signLinuxArtifacts(files, env = process.env) {
  const artifacts = files.filter(file => /\.(AppImage|deb|rpm)$/.test(file))
  if (!artifacts.length) throw Error("No Linux installers were built")
  const fingerprint = env.SHUTTERFOX_GPG_FINGERPRINT
  for (const file of artifacts) {
    execFileSync("gpg", ["--batch", "--yes", "--pinentry-mode", "loopback", "--passphrase-fd", "0",
      "--local-user", fingerprint, "--armor", "--detach-sign", "--output", file + ".asc", "--", file],
    { input: env.SHUTTERFOX_GPG_PASSPHRASE, stdio: ["pipe", "pipe", "pipe"], timeout: 120000 })
    execFileSync("gpg", ["--batch", "--verify", file + ".asc", file], { stdio: "pipe", timeout: 30000 })
  }
  const publicKey = execFileSync("gpg", ["--batch", "--armor", "--export", fingerprint], { timeout: 30000 })
  if (!publicKey.length) throw Error("Could not export the release verification key")
  await writeFile(join(dirname(artifacts[0]), "shutterfox-release-key.asc"), publicKey)
}
