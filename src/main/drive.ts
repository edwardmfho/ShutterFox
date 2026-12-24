import { createServer } from "node:http"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { basename, join } from "node:path"
import { readFile, writeFile, stat, rm } from "node:fs/promises"
import { safeStorage, shell } from "electron"
import { keychainAvailable } from "./keychain"
import { resume, type CloudProvider } from "./upload"
import { mediaType } from "../shared/media"

const random = () => randomBytes(48).toString("base64url")
const scope = "https://www.googleapis.com/auth/drive.file"
async function token(body: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams(body), signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw Error("Google authorisation failed. Check your desktop OAuth credentials and reconnect.")
  return response.json() as Promise<{ access_token: string, refresh_token?: string }>
}
export class Drive implements CloudProvider {
  private file: string
  constructor(private root: string) { this.file = join(root, "drive.bin") }
  private async secure() {
    if (!await keychainAvailable())
      throw Error("Unlock your operating system keyring to connect Google Drive.")
  }
  async connect(path: string) {
    await this.secure()
    const config = await readFile(path, "utf8")
    let credentials: { installed?: { client_id?: string, client_secret?: string } }
    try { credentials = JSON.parse(config) } catch { throw Error("This is not a valid Google OAuth client JSON file") }
    const { client_id, client_secret } = credentials?.installed ?? {}
    if (!client_id || !client_secret) throw Error("Choose a Desktop app OAuth client JSON from Google Cloud")
    const state = random(), verifier = random()
    const server = createServer()
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const { port } = server.address() as { port: number }
    const redirect_uri = "http://127.0.0.1:" + port + "/"
    let timer: NodeJS.Timeout | undefined
    try {
      const code = await new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => reject(Error("Google sign-in timed out")), 180000)
        server.on("request", (req, res) => {
          if (!URL.canParse(req.url || "/", redirect_uri)) {
            res.writeHead(400).end("Invalid request"); return
          }
          const url = new URL(req.url || "/", redirect_uri)
          if (req.method !== "GET" || url.pathname !== "/" || url.searchParams.get("state") !== state) {
            res.writeHead(400).end("Invalid request"); return
          }
          const value = url.searchParams.get("code")
          res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("Return to ShutterFox. You can close this tab.")
          if (value) resolve(value); else reject(Error("Sign-in cancelled"))
        })
        const query = new URLSearchParams({
          client_id, redirect_uri, state, scope, response_type: "code", access_type: "offline", prompt: "consent",
          code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url")
        })
        shell.openExternal("https://accounts.google.com/o/oauth2/v2/auth?" + query).catch(reject)
      })
      const { refresh_token } = await token({ client_id, client_secret, code, code_verifier: verifier, redirect_uri, grant_type: "authorization_code" })
      if (!refresh_token) throw Error("No refresh token. Reconnect Google Drive.")
      await writeFile(this.file, await safeStorage.encryptStringAsync(JSON.stringify({ client_id, client_secret, refresh_token })), { mode: 0o600 })
    } finally { clearTimeout(timer); server.close(); server.closeAllConnections() }
  }
  async status() { return { connected: await stat(this.file).then(() => true, () => false) } }
  async disconnect() { await rm(this.file, { force: true }) }
  private async auth() {
    await this.secure()
    const bytes = await readFile(this.file).catch(() => { throw Error("Connect Google Drive in Cloud destinations first") })
    const credentials = JSON.parse((await safeStorage.decryptStringAsync(bytes)).result)
    return "Bearer " + (await token({ ...credentials, grant_type: "refresh_token" })).access_token
  }
  async createFolder(name: string) {
    const Authorization = await this.auth()
    const res = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name", {
      method: "POST", headers: { Authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder" }), signal: AbortSignal.timeout(30000)
    })
    if (!res.ok) throw Error("Could not create Drive folder")
    return res.json() as Promise<{ id: string, name: string }>
  }
  async folders() {
    const Authorization = await this.auth()
    const folders = [{ id: "root", name: "My Drive" }]
    let pageToken = ""
    do {
      const query = new URLSearchParams({ q: "mimeType='application/vnd.google-apps.folder' and trashed=false", fields: "nextPageToken,files(id,name)", pageSize: "100" })
      if (pageToken) query.set("pageToken", pageToken)
      const res = await fetch("https://www.googleapis.com/drive/v3/files?" + query, { headers: { Authorization }, signal: AbortSignal.timeout(30000) })
      if (!res.ok) throw Error("Could not list Drive folders. Check Drive API access.")
      const json = await res.json() as { files: typeof folders, nextPageToken: string }
      folders.push(...json.files); pageToken = json.nextPageToken
    } while (pageToken)
    return folders
  }
  async upload(path: string, folder: string, signal: AbortSignal, progress: (percent: number) => void) {
    const Authorization = await this.auth()
    const mime = mediaType(basename(path)) ?? "application/octet-stream"
    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", {
      method: "POST", headers: { Authorization, "Content-Type": "application/json", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String((await stat(path)).size) },
      body: JSON.stringify({ name: basename(path), parents: [folder] }), signal: AbortSignal.any([signal, AbortSignal.timeout(30000)])
    })
    const url = res.headers.get("location")
    if (!res.ok || !url || new URL(url).origin !== "https://www.googleapis.com") throw Error("Could not start upload. Check your Drive folder and account.")
    await resume(path, url, signal, progress, (endpoint, init) => {
      const headers = new Headers(init?.headers)
      headers.set("Authorization", Authorization)
      headers.set("Content-Type", mime)
      return fetch(endpoint, { ...init, headers })
    })
  }
}
