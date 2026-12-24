import { randomBytes, scrypt as derive, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"
import { readFile, writeFile, rename } from "node:fs/promises"
import { join } from "node:path"
import { safeStorage } from "electron"
import { keychainAvailable } from "./keychain"
import type { LockScope } from "../shared/contracts"

const scrypt = promisify(derive)
type RecordEntry = { salt: string, hash: string, encrypted: boolean, hint?: string }
const key = (scope: LockScope) => scope.kind + ":" + (scope.id ?? "app")

export class Locks {
  private file: string
  private entries: Record<string, RecordEntry> = {}
  private open = new Set<string>()
  constructor(root: string) { this.file = join(root, "locks.json") }
  async load() {
    try { this.entries = JSON.parse(await readFile(this.file, "utf8")) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
  }
  async status() {
    return { keychain: await keychainAvailable(), locked: Object.keys(this.entries).filter(k => !this.open.has(k)), configured: Object.keys(this.entries),
      hints: Object.fromEntries(Object.entries(this.entries).filter(([, entry]) => entry.hint).map(([k, entry]) => [k, entry.hint!])) }
  }
  locked(scope: LockScope) { const k = key(scope); return !!this.entries[k] && !this.open.has(k) }
  private async verify(k: string, password: string) {
    const entry = this.entries[k]
    if (!entry) return false
    if (entry.encrypted && !await keychainAvailable()) throw Error("Unlock your system keychain to use this password")
    const expected = Buffer.from(entry.encrypted ? (await safeStorage.decryptStringAsync(Buffer.from(entry.hash, "base64"))).result : entry.hash, "hex")
    const actual = await scrypt(password, Buffer.from(entry.salt, "hex"), expected.length) as Buffer
    return timingSafeEqual(expected, actual)
  }
  async unlock(scope: LockScope, password: string) {
    const k = key(scope)
    if (!await this.verify(k, password)) throw Error("Incorrect password")
    this.open.add(k)
  }
  async configure(scope: LockScope, password: string | null, current: string, hint?: string) {
    const k = key(scope)
    if (this.entries[k] && !await this.verify(k, current)) throw Error("Incorrect current password")
    if (password === null) delete this.entries[k]
    else {
      const salt = randomBytes(32).toString("hex")
      const hash = (await scrypt(password, Buffer.from(salt, "hex"), 64) as Buffer).toString("hex")
      const encrypted = await keychainAvailable()
      const savedHint = hint === undefined ? this.entries[k]?.hint : hint.trim()
      this.entries[k] = { salt, hash: encrypted ? (await safeStorage.encryptStringAsync(hash)).toString("base64") : hash, encrypted,
        ...(savedHint ? { hint: savedHint } : {}) }
    }
    const temp = this.file + ".tmp"
    await writeFile(temp, JSON.stringify(this.entries), { mode: 0o600 })
    await rename(temp, this.file)
    this.open.add(k)
  }
  lock(scope: LockScope) { this.open.delete(key(scope)) }
  async forget(scope: LockScope) {
    const k = key(scope)
    if (!this.entries[k]) return
    delete this.entries[k]
    this.open.delete(k)
    const temp = this.file + ".tmp"
    await writeFile(temp, JSON.stringify(this.entries), { mode: 0o600 })
    await rename(temp, this.file)
  }
}
