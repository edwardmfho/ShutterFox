import { createHash, randomUUID } from "node:crypto"
import { createReadStream, constants, lstatSync } from "node:fs"
import { opendir, lstat, writeFile, copyFile, rm, mkdtemp, mkdir } from "node:fs/promises"
import { basename, dirname, join, extname } from "node:path"
import sharp from "sharp"
import type { Repository } from "../db/repository"
import type { Change, Details, Input, Job } from "../shared/contracts"
import type { ScanPhoto } from "./recognition"
import type { ScanPets } from "./petRecognition"
import { mediaType, type MediaKind } from "../shared/media"
import { exportVideo, videoInfo, videoThumbnail } from "./video"

sharp.cache({ memory: 48, items: 48 })
export const exif = __OFFLINE__ ? null : require("exiftool-vendored").exiftool
export async function digest(path: string, signal?: AbortSignal) {
  const hash = createHash("sha256")
  for await (const part of createReadStream(path, { signal })) hash.update(part)
  return hash.digest("hex")
}
async function* walk(path: string, skip: string, fail: (error: unknown) => void, stop: () => boolean): AsyncGenerator<string> {
  try {
    if (path === skip) return
    const stat = await lstat(path)
    if (stat.isDirectory()) {
      for await (const entry of await opendir(path)) {
        if (stop()) return
        if (!entry.isSymbolicLink()) yield* walk(join(path, entry.name), skip, fail, stop)
      }
    } else if (stat.isFile() && mediaType(basename(path))) yield path
  } catch (e) { fail(e) }
}

function text(value: unknown) { return typeof value === "string" ? value : "" }
type ImportOptions = { scan?: ScanPhoto, album?: number, scanPets?: ScanPets, onAdded?: (id: number) => void, signal?: AbortSignal }
export async function ingest(repo: Repository, root: string, paths: string[], progress: (job: Job) => void, stop: () => boolean,
  { scan, album, scanPets, onAdded, signal }: ImportOptions = {}) {
  const result: Change = { added: 0, duplicates: 0, errors: 0, issue: "" }
  if (scan) result.facesFound = 0
  if (scanPets) result.petsFound = 0
  if (album) result.addedToAlbum = 0
  const fail = (error: unknown) => { result.errors++; result.issue = String(error) }
  for (const base of paths) {
    if (stop()) break
    for await (const path of walk(base, root, fail, stop)) {
      if (stop()) return result
      const done = result.added + result.duplicates + result.errors
      progress({ kind: "import", message: basename(path), done })
      let thumbnail: string | undefined
      try {
        const stat = await lstat(path), hash = await digest(path, signal)
        const [existing] = repo.all<{ id: number }>("SELECT id FROM photos WHERE hash=?", hash)
        if (existing) {
          if (stop()) return result
          if (album) result.addedToAlbum! += repo.addAlbumPhoto(album, existing.id)
          result.duplicates++
          continue
        }
        const mime = mediaType(basename(path))
        const kind: MediaKind = mime?.startsWith("video/") ? "video" : mime === "image/gif" ? "gif" : "photo"
        thumbnail = join(root, "thumbs", hash + ".jpg")
        let width: number, height: number, duration: number | null = null
        if (kind === "video") {
          ({ width, height, duration } = await videoInfo(path, signal))
          await videoThumbnail(path, thumbnail, signal)
        } else {
          const image = sharp(path, { failOn: "error" })
          const meta = await image.metadata()
          const formats = kind === "gif" ? ["gif"] : ["jpeg", "png", "webp"]
          if (!formats.includes(meta.format)) throw Error("Unsupported format")
          width = meta.width
          height = meta.height
          await image.rotate().resize(720, 720, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 83 }).toFile(thumbnail)
        }
        if (stop()) return result
        const tags = exif ? await exif.read(path, { readArgs: [] }) : { ImageWidth: width, ImageHeight: height }
        const date = tags.DateTimeOriginal ?? tags.CreateDate
        const taken = date?.toDate?.().getTime() ?? Date.parse(String(date))
        const caption = text(tags.Description) || text(tags["Caption-Abstract"]) || text(tags.ImageDescription)
        if (stop()) return result
        let photo = 0
        const savePhoto = () => {
          const current = lstatSync(path)
          if (!current.isFile() || current.mtimeMs !== stat.mtimeMs || current.size !== stat.size || current.ino !== stat.ino || current.dev !== stat.dev)
            throw Error("File changed during import")
          photo = repo.run(`INSERT INTO photos(path,folder,name,hash,taken,imported,width,height,bytes,camera,tags,caption,kind,duration,source_mtime)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, path, dirname(path), basename(path), hash, Number.isFinite(taken) ? taken : Math.round(stat.mtimeMs),
            Date.now(), width, height, stat.size, text(tags.Model), JSON.stringify(tags), caption.slice(0, 8192), kind, duration, stat.mtimeMs)
          if (album) repo.addAlbumPhoto(album, photo)
          return photo
        }
        if (scan) {
          progress({ kind: "import", message: "Scanning faces in " + basename(path), done })
          const facesFound = await scan(hash, savePhoto)
          if (facesFound === undefined) return result
          result.facesFound = (result.facesFound ?? 0) + facesFound
        } else repo.transaction(savePhoto)
        result.added++
        if (album) result.addedToAlbum!++
        thumbnail = undefined
        onAdded?.(photo)
        if (scanPets && !stop()) {
          progress({ kind: "import", message: "Scanning pets in " + basename(path), done })
          try { result.petsFound! += await scanPets(hash, photo) ?? 0 }
          catch (error) { result.petScanIssue = (error as Error).message }
        }
      } catch (e) { if (!stop()) fail(e) }
      finally {
        if (thumbnail) await rm(thumbnail, { force: true }).catch(() => { })
      }
    }
  }
  return result
}

export function csv(value: unknown) {
  const s = String(value ?? "")
  return '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"'
}
function xml(value: unknown) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}
export function sidecar(p: Details) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(p.name)}</rdf:li></rdf:Alt></dc:title>
<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xml(p.caption)}</rdf:li></rdf:Alt></dc:description>
<xmp:Rating>${p.favourite ? 5 : 0}</xmp:Rating>
<dc:date><rdf:Seq><rdf:li>${new Date(p.taken).toISOString()}</rdf:li></rdf:Seq></dc:date>
</rdf:Description></rdf:RDF></x:xmpmeta>`
}
export async function prepare(p: Details, format: Input<"export">["format"], strip: boolean, dir: string, root: string, signal?: AbortSignal) {
  const name = p.name
  if (format === "json" || format === "csv" || format === "xmp") {
    const data = { name, caption: p.caption, date: new Date(p.taken).toISOString(), width: p.width, height: p.height,
      favourite: !!p.favourite, ...(p.kind === "photo" ? {} : { kind: p.kind, duration: p.duration }), metadata: p.tags }
    const out = join(dir, name + "." + format)
    const body = format === "json" ? JSON.stringify(data, null, 2) : format === "xmp" ? sidecar(p) :
      Object.keys(data).join(",") + "\r\n" + Object.values({ ...data, metadata: JSON.stringify(data.metadata) }).map(csv).join(",") + "\r\n"
    await writeFile(out, body, { flag: "wx" })
    return out
  }
  if (format === "preview" && p.kind !== "photo") {
    const out = join(dir, name + ".preview.jpg")
    await copyFile(join(root, "thumbs", p.hash + ".jpg"), out, constants.COPYFILE_EXCL)
    return out
  }
  // Snapshot first so a replaced source can never be uploaded under the old thumbnail.
  const source = join(dir, randomUUID() + extname(name))
  await copyFile(p.path, source, constants.COPYFILE_EXCL)
  if (await digest(source, signal) !== p.hash) throw Error("Original has changed. Export stopped.")
  if (format === "preview") {
    if (!exif) throw Error("Embedded preview extraction requires ExifTool")
    const out = join(dir, name + ".preview.jpg")
    try { await exif.extractPreview(source, out) }
    catch { await exif.extractThumbnail(source, out) }
    return out
  }
  const out = join(dir, name)
  if (strip && p.kind === "video") await exportVideo(source, out, signal)
  else if (strip && p.kind === "gif") await sharp(source, { animated: true }).gif({ keepDuplicateFrames: true }).toFile(out)
  else if (strip) await sharp(source).rotate().toFile(out)
  else await copyFile(source, out, constants.COPYFILE_EXCL)
  return out
}
export async function localCopy(p: Details, input: Input<"export">, dir: string, root: string, signal?: AbortSignal) {
  await mkdir(join(root, "staging"), { recursive: true })
  const tmp = await mkdtemp(join(root, "staging", "export-"))
  try {
    const file = await prepare(p, input.format, input.strip, tmp, root, signal)
    for (let i = 0; i < 10000; i++) {
      const name = basename(file), ext = extname(name)
      const out = join(dir, i ? name.slice(0, -ext.length) + " (" + i + ")" + ext : name)
      try { await copyFile(file, out, constants.COPYFILE_EXCL); return out }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e }
    }
    throw Error("Choose another export directory")
  } finally { await rm(tmp, { recursive: true, force: true }) }
}
