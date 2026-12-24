import { constants } from "node:fs"
import { lstat, open } from "node:fs/promises"
import { Readable } from "node:stream"
import type { MediaSource } from "../shared/media"

function byteRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim())
  if (!match || (!match[1] && !match[2]) || size === 0) return
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start <= end) return { start, end }
}

export async function serveMedia(request: Request, path: string, mime: string, source?: MediaSource) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 })
  // The catalogue tracks local regular files. Reject replacements and do not follow symlinks.
  if (!(await lstat(path)).isFile()) return new Response(null, { status: 404 })
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  let streaming = false
  try {
    const stat = await file.stat()
    if (!stat.isFile() || (source && (source.bytes !== stat.size || source.mtime !== stat.mtimeMs)))
      return new Response(null, { status: 404 })
    const headers = new Headers({
      "Content-Type": mime, "Accept-Ranges": "bytes", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
    })
    const range = request.headers.get("range")
    const part = range ? byteRange(range, stat.size) : undefined
    if (range && !part) {
      headers.set("Content-Range", "bytes */" + stat.size)
      return new Response(null, { status: 416, headers })
    }
    headers.set("Content-Length", String(part ? part.end - part.start + 1 : stat.size))
    if (part) headers.set("Content-Range", `bytes ${part.start}-${part.end}/${stat.size}`)
    const status = part ? 206 : 200
    if (request.method === "HEAD" || !stat.size) return new Response(null, { status, headers })
    const stream = file.createReadStream({ start: part?.start ?? 0, end: part?.end ?? stat.size - 1, signal: request.signal })
    streaming = true
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers })
  } finally {
    if (!streaming) await file.close()
  }
}
