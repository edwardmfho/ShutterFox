import { net } from "electron"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"

const commons = "https://commons.wikimedia.org"
const maxGifBytes = 20 * 1024 * 1024
const gifPage = z.object({
  pageid: z.number().int().positive(), title: z.string(), index: z.number(),
  imageinfo: z.array(z.object({
    mime: z.literal("image/gif"), size: z.number().positive().max(maxGifBytes), duration: z.number().positive(),
    url: z.url(), thumburl: z.url()
  })).min(1)
})
const searchResponse = z.object({
  error: z.unknown().optional(), continue: z.object({ gsroffset: z.number().int().positive() }).optional(),
  query: z.object({ pages: z.array(z.unknown()) }).optional()
})

export type OnlineGif = { id: number, name: string, preview: string, url: string }

function mediaUrl(value: string, preview = false) {
  const url = new URL(value)
  if (url.protocol !== "https:" || url.port || url.username || url.password || !url.pathname.startsWith("/wikipedia/commons/")) return
  if (url.hostname !== "upload.wikimedia.org" && !(preview && url.hostname === "thumb.wikimedia.org")) return
  if (!preview && !/\.gif$/i.test(url.pathname)) return
  url.search = ""
  url.hash = ""
  return url.href
}

function request(url: string | URL, signal: AbortSignal) {
  return net.fetch(url.toString(), {
    redirect: "error", credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    headers: { "User-Agent": "ShutterFox-GIF-Picker/1.0", "Api-User-Agent": "ShutterFox-GIF-Picker/1.0" }
  })
}

export async function findGifs(term: string, offset: number | undefined, signal: AbortSignal) {
  const url = new URL("/w/api.php", commons)
  url.search = new URLSearchParams({ action: "query", format: "json", formatversion: "2",
    generator: "search", gsrnamespace: "6", gsrlimit: "12", gsrsearch: `${term} filemime:"image/gif"`,
    prop: "imageinfo", iiprop: "url|mime|size", iiurlwidth: "240" }).toString()
  if (offset !== undefined) url.searchParams.set("gsroffset", String(offset))
  const response = await request(url, signal)
  if (!response.ok) throw Error("Wikimedia Commons search is unavailable. Try again in a moment.")
  const parsed = searchResponse.safeParse(await response.json())
  if (!parsed.success || parsed.data.error) throw Error("Wikimedia Commons could not complete this search. Try again in a moment.")
  const gifs = (parsed.data.query?.pages ?? []).flatMap(page => {
    const result = gifPage.safeParse(page)
    if (!result.success) return []
    const { pageid: id, title, index, imageinfo: [file] } = result.data
    const url = mediaUrl(file.url), preview = mediaUrl(file.thumburl, true)
    if (!url || !preview) return []
    return [{ index, gif: { id, name: title.replace(/^File:/, "").replace(/\.gif$/i, ""), preview, url } }]
  }).sort((a, b) => a.index - b.index).map(({ gif }) => gif)
  return { gifs, next: parsed.data.continue?.gsroffset }
}

export async function saveGif(gif: OnlineGif, dir: string, signal: AbortSignal) {
  const response = await request(gif.url, signal)
  if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim() !== "image/gif" || !response.body)
    throw Error("Wikimedia Commons could not provide this GIF.")
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > maxGifBytes) throw Error("This GIF exceeds the 20 MB download limit.")
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => { }); reader.releaseLock() }
  const buffer = Buffer.concat(chunks, bytes)
  if (!/^GIF8[79]a$/.test(buffer.toString("ascii", 0, 6))) throw Error("The downloaded file is not a GIF.")
  const cleanName = gif.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 50).replace(/[. ]+$/, "").trim()
  const file = join(dir, `Commons ${gif.id} ${cleanName || "animation"}.gif`)
  await writeFile(file, buffer, { flag: "wx", signal })
  return file
}

export const commonsFilePage = (id: number) => `${commons}/?curid=${id}`
