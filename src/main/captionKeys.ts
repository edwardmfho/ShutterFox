import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { safeStorage } from "electron"
import { keychainAvailable } from "./keychain"

type Provider = "geminiApi" | "openaiApi"

export class CaptionKeys {
  private file: string
  private entries: Partial<Record<Provider, string>> = {}
  constructor(root: string) { this.file = join(root, "caption-keys.json") }
  async load() {
    try { this.entries = JSON.parse(await readFile(this.file, "utf8")) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
  }
  status() { return { geminiApi: !!this.entries.geminiApi, openaiApi: !!this.entries.openaiApi } }
  async get(provider: Provider) {
    if (!this.entries[provider]) return undefined
    if (!await keychainAvailable()) throw Error("Unlock your system keychain to use the caption API key")
    return (await safeStorage.decryptStringAsync(Buffer.from(this.entries[provider], "base64"))).result
  }
  async set(provider: Provider, key: string) {
    if (key && !await keychainAvailable()) throw Error("A secure system keychain is required to save caption API keys")
    if (key) this.entries[provider] = (await safeStorage.encryptStringAsync(key)).toString("base64")
    else delete this.entries[provider]
    const temp = this.file + ".tmp"
    await writeFile(temp, JSON.stringify(this.entries), { mode: 0o600 })
    await rename(temp, this.file)
  }
}
