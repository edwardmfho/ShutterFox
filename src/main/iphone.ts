import { createServer, type Server } from "node:http"
import { createWriteStream } from "node:fs"
import { mkdir, rename, rm, stat } from "node:fs/promises"
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { networkInterfaces } from "node:os"
import { basename, extname, join } from "node:path"
import { pipeline } from "node:stream/promises"
import { mediaType } from "../shared/media"
import type { Change } from "../shared/contracts"

const maxBytes = 1024 * 1024 * 1024
const safeName = (name: string) => {
  if (name !== basename(name) || name === "." || name === ".." || /[\\/\x00-\x1f]/.test(name) || Buffer.byteLength(name) > 240 || !mediaType(name)) return null
  return name
}

export class IPhoneReceiver {
  private server?: Server
  private secret?: string
  private busy = false
  constructor(private root: string, private importFile: (path: string) => Promise<Change>, private available: () => boolean) {}

  status() {
    if (!this.server || !this.secret) return null
    const address = this.server.address()
    if (!address || typeof address === "string") return null
    const addresses = Object.values(networkInterfaces()).flat().filter(entry => entry && entry.family === "IPv4" && !entry.internal).map(entry => entry!.address)
    return { addresses, port: address.port, code: this.secret }
  }

  async start() {
    if (this.server) return this.status()
    this.secret = randomBytes(16).toString("hex")
    const secret = this.secret
    const server = createServer(async (request, response) => {
      const token = request.headers["x-shutterfox-code"]
      const provided = typeof token === "string" && /^[0-9a-f]{32}$/.test(token) ? Buffer.from(token, "hex") : Buffer.alloc(0)
      if (!timingSafeEqual(provided.length === 16 ? provided : Buffer.alloc(16), Buffer.from(secret, "hex")) || provided.length !== 16) {
        response.writeHead(403).end(); return
      }
      const encoded = request.headers["x-shutterfox-name"]
      const name = typeof encoded === "string" && /^[A-Za-z0-9+/]{1,320}={0,2}$/.test(encoded)
        ? safeName(Buffer.from(encoded, "base64").toString("utf8")) : null
      const length = Number(request.headers["content-length"])
      if (request.method !== "POST" || request.url !== "/upload" || !name || !Number.isSafeInteger(length) || length < 1 || length > maxBytes) {
        response.writeHead(400).end("Invalid upload"); return
      }
      if (this.busy || !this.available()) { response.writeHead(409).end("Desktop is busy or locked"); return }
      this.busy = true
      const directory = join(this.root, "iphone", randomUUID())
      const partial = join(directory, "incoming" + extname(name))
      const file = join(directory, name)
      let keep = false
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 })
        let received = 0
        request.on("data", chunk => { received += chunk.length; if (received > length) request.destroy(Error("Upload too large")) })
        await pipeline(request, createWriteStream(partial, { flags: "wx", mode: 0o600 }))
        if (received !== length || (await stat(partial)).size !== length) throw Error("Incomplete upload")
        await rename(partial, file)
        const result = await this.importFile(file)
        keep = result.added > 0
        if (!keep) await rm(directory, { recursive: true, force: true })
        response.writeHead(result.errors ? 422 : 200, { "Content-Type": "application/json" }).end(JSON.stringify(result))
      } catch (error) {
        if (!response.destroyed) response.writeHead(500).end(String(error))
      } finally {
        if (!keep) await rm(directory, { recursive: true, force: true }).catch(() => {})
        this.busy = false
      }
    })
    server.headersTimeout = 15_000
    server.requestTimeout = 10 * 60_000
    try {
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "0.0.0.0", () => { server.off("error", reject); resolve() }) })
      this.server = server
      return this.status()
    } catch (error) { this.secret = undefined; server.close(); throw error }
  }

  async stop() {
    const server = this.server
    this.server = undefined
    this.secret = undefined
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  }
}
