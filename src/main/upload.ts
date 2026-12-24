import { open } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"

export interface CloudProvider {
  connect(path: string): Promise<void>
  disconnect(): Promise<void>
  createFolder(name: string): Promise<{ id: string, name: string }>
  folders(): Promise<{ id: string, name: string }[]>
  upload(path: string, folder: string, signal: AbortSignal, progress: (percent: number) => void): Promise<void>
}

// Probe the server after a lost response. Never guess which bytes arrived.
export async function resume(path: string, url: string, signal: AbortSignal, progress: (percent: number) => void, request = fetch) {
  const file = await open(path, "r")
  try {
    const { size } = await file.stat()
    let offset = 0, probe = false, retries = 0
    while (offset < size) {
      signal.throwIfAborted()
      const chunk = Buffer.alloc(probe ? 0 : Math.min(4 * 1024 * 1024, size - offset))
      if (chunk.length && (await file.read(chunk, 0, chunk.length, offset)).bytesRead !== chunk.length) throw Error("Incomplete source file")
      const range = probe ? "*" : offset + "-" + (offset + chunk.length - 1)
      let res
      try {
        res = await request(url, {
          method: "PUT", redirect: "manual", body: chunk, signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
          headers: { "Content-Range": "bytes " + range + "/" + size, "Content-Length": String(chunk.length) }
        })
      } catch { signal.throwIfAborted() }
      if (res?.ok) { progress(100); return }
      if (res?.status === 308) {
        const header = res.headers.get("range")
        const next = header ? Number(header.split("-")[1]) + 1 : 0
        if (!Number.isSafeInteger(next) || next < 0 || next >= size) throw Error("Invalid Drive upload offset")
        if (next > offset || probe) {
          if (next > offset) retries = 0
          offset = next; probe = false; progress(Math.floor(offset * 100 / size)); continue
        }
      } else if (res && res.status < 500 && res.status !== 429) throw Error("Drive upload failed (" + res.status + "). Retry from Export history.")
      if (++retries > 4) throw Error("Connection interrupted. Retry from Export history.")
      probe = true
      await delay(500 * 2 ** retries, undefined, { signal })
    }
  } finally { await file.close() }
}
