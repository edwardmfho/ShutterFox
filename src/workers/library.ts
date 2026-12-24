import { parentPort, workerData } from "node:worker_threads"
import { mkdirSync, rmSync } from "node:fs"
import { lstat, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import { Repository } from "../db/repository"
import { ingest, localCopy, prepare, exif } from "./photos"
import { recognise, withRecognition } from "./recognition"
import { openPetRecognition, recognisePets } from "./petRecognition"
import { CaptionRun, generateCaptions } from "./captions"
import { getCaptionModels, installCaptionModel } from "./captionModels"
import type { Input, Job } from "../shared/contracts"
import type { MediaSource } from "../shared/media"
import { convertVideo } from "./video"
import { TextSearch } from "./textSearch"

const { root, modelDirectory }: { root: string, modelDirectory: string } = workerData
const repo = new Repository(join(root, "library.sqlite"))
const textSearch = __OFFLINE__ ? undefined : new TextSearch(repo)
for (const dir of ["thumbs", "faces", "pets", "staging", "playback"]) mkdirSync(join(root, dir), { recursive: true })
let stopped = false
let captionRun: CaptionRun | undefined
let modelDownload: AbortController | undefined
let mediaWork: AbortController | undefined
const report = (job: Job) => parentPort!.postMessage({ job })
const removeCrop = (crop: string | null) => {
  if (crop) for (const directory of ["faces", "pets"]) rmSync(join(root, directory, crop + ".jpg"), { force: true })
}
function clearRecognition(pets: boolean) {
  const groups = `SELECT id FROM people WHERE species IS ${pets ? "NOT " : ""}NULL`
  repo.transaction(() => repo.db.exec(`DELETE FROM faces WHERE coalesce(person,suggestion) IN (${groups});
    DELETE FROM people WHERE id IN (${groups}); UPDATE photos SET ${pets ? "pets_scanned" : "scanned"}=0`))
  repo.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
  const directory = join(root, pets ? "pets" : "faces")
  rmSync(directory, { recursive: true, force: true }); mkdirSync(directory)
}
async function runCaptions(input: Input<"generateCaptions">, apiKey?: string) {
  captionRun = new CaptionRun(job => {
    report(job)
    textSearch?.index()
  })
  try { return await generateCaptions(repo, root, input, captionRun, fetch, apiKey) }
  finally { captionRun = undefined; textSearch?.index() }
}
async function withMediaWork<T>(run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  mediaWork = controller
  try { return await run(controller.signal) }
  finally { mediaWork = undefined }
}
const handlers = {
  summary: () => repo.summary(), page: (q: Input<"page">) => textSearch?.page(q) ?? repo.page(q),
  startTextSearch: () => textSearch?.start(modelDirectory),
  details: (id: number) => repo.details(id),
  mediaSource: (hash: string) => repo.one<MediaSource>(
    "SELECT path,name,bytes,source_mtime AS mtime FROM photos WHERE hash=? AND kind IN ('gif','video')", hash),
  videoPreview: (id: number) => withMediaWork(async signal => {
    const { path, name, hash, bytes, mtime } = repo.one<MediaSource & { hash: string }>(
      "SELECT path,name,hash,bytes,source_mtime AS mtime FROM photos WHERE id=? AND kind='video'", id)
    const output = join(root, "playback", hash + ".webm")
    if ((await lstat(output).catch(() => undefined))?.isFile()) return true
    const unchanged = async () => {
      const stat = await lstat(path).catch(() => undefined)
      if (!stat?.isFile() || stat.size !== bytes || stat.mtimeMs !== mtime)
        throw Error("The original video has moved or changed.")
    }
    const temp = join(root, "staging", hash + ".webm")
    try {
      await unchanged()
      report({ kind: "preview", message: "Preparing playback for " + name, done: 0 })
      await convertVideo(path, temp, signal)
      await unchanged()
      signal.throwIfAborted()
      await rename(temp, output)
      return true
    } catch (error) {
      if (signal.aborted) return false
      throw error
    } finally { await rm(temp, { force: true }) }
  }),
  folders: () => repo.all("SELECT folder,count(*) count FROM photos GROUP BY folder ORDER BY folder"),
  history: () => repo.all("SELECT * FROM history ORDER BY id DESC LIMIT 500"),
  caption: ({ caption, id }: Input<"caption">) => {
    repo.run("UPDATE photos SET caption=? WHERE id=?", caption.trim(), id)
    textSearch?.index()
  },
  captionModels: () => getCaptionModels(repo.captionModel()),
  captionSource: () => repo.captionSource(),
  setCaptionSource: (source: Input<"setCaptionSource">) => repo.setCaptionSource(source),
  setCaptionModel: (model: Input<"setCaptionModel">) => repo.setCaptionModel(model),
  captionPreferences: () => repo.captionPreferences(),
  setCaptionPreferences: (preferences: Input<"setCaptionPreferences">) => repo.setCaptionPreferences(preferences),
  sharePhotosAllowed: () => repo.sharePhotosAllowed(),
  setSharePhotosAllowed: (allowed: boolean) => repo.setSharePhotosAllowed(allowed),
  shareFile: ({ id, dir, kind }: { id: number, dir: string, kind: "gif" | "photo" }) => {
    const photo = repo.details(id)
    if (photo.kind !== kind || (kind === "photo" && (!repo.sharePhotosAllowed() || !photo.gifPicker))) throw Error("This item is unavailable for sharing")
    return localCopy(photo, { ids: [id], format: "copy", strip: true }, dir, root)
  },
  favourite: (id: number) => { repo.run("UPDATE photos SET favourite=1-favourite WHERE id=?", id) },
  gifPicker: (id: number) => {
    const photo = repo.one<{ kind: string }>("SELECT kind FROM photos WHERE id=?", id)
    if (photo.kind !== "photo") throw Error("Only photos can be added to the GIF picker")
    repo.run("UPDATE photos SET gif_picker=1-gif_picker WHERE id=?", id)
  },
  keywords: ({ id, keywords }: Input<"keywords">) => {
    repo.run("UPDATE photos SET tags=json_set(tags, '$.ShutterFoxKeywords', json(?)) WHERE id=?", JSON.stringify(keywords), id)
  },
  deletePhotos: (ids: number[]) => {
    repo.transaction(() => ids.forEach(id => repo.run("DELETE FROM photos WHERE id=?", id)))
  },
  album: (name: string) => repo.run("INSERT INTO albums(name) VALUES(?)", name),
  membership: (args: Input<"membership">) => repo.membership(args),
  deleteAlbum: (id: number) => { repo.run("DELETE FROM albums WHERE id=?", id) },
  groupFaces: (args: Input<"groupFaces">) => repo.groupFaces(args),
  hiddenFaces: (args: Input<"hiddenFaces">) => repo.hiddenFaces(args),
  restoreFace: (id: number) => repo.restoreFace(id),
  confirmGroup: (group: number) => repo.confirmGroup(group),
  hideGroup: (group: number) => repo.hideGroup(group),
  moveFaces: (args: Input<"moveFaces">) => {
    for (const { crop } of repo.moveFaces(args)) removeCrop(crop)
  },
  rename: ({ id, name }: Input<"rename">) => { repo.run("UPDATE people SET name=? WHERE id=?", name, id) },
  merge: (args: Input<"merge">) => repo.merge(args),
  tag: ({ id, person }: Input<"tag">) => repo.transaction(() => {
    const group = typeof person === "number" ? repo.one<{ id: number }>("SELECT id FROM people WHERE id=? AND species IS NULL", person).id :
      repo.run("INSERT INTO people(name) VALUES(?)", person)
    const [label] = repo.all<{ id: number, hidden: number }>(
      "SELECT id,hidden FROM faces WHERE person=? AND photo=? ORDER BY hidden,id LIMIT 1", group, id)
    if (!label) repo.run("INSERT INTO faces(person,photo) VALUES(?,?)", group, id)
    else if (label.hidden) repo.restoreFace(label.id)
  }),
  assign: (args: Input<"assign">) => {
    const { crop } = repo.one<{ crop: string | null }>("SELECT crop FROM faces WHERE id=? AND hidden=0", args.face)
    repo.assign(args)
    if (args.person === null) removeCrop(crop)
  },
  clearFaces: () => clearRecognition(false),
  clearPets: () => clearRecognition(true),
  scan: () => { stopped = false; return recognise(repo, root, report, () => stopped, modelDirectory) },
  scanPets: () => { stopped = false; return recognisePets(repo, root, report, () => stopped, modelDirectory) },
  generateCaptions: ({ input, apiKey }: { input: Input<"generateCaptions">, apiKey?: string }) => runCaptions(input, apiKey),
  setCaptionPaused: (paused: Input<"setCaptionPaused">) => captionRun?.setPaused(paused),
  installCaptionModel: async () => {
    modelDownload = new AbortController()
    try { return await installCaptionModel(report, modelDownload.signal) }
    finally { modelDownload = undefined }
  },
  cancel: () => { stopped = true; captionRun?.cancel(); modelDownload?.abort(); mediaWork?.abort() },
  drop: ({ paths, album, apiKey, captionKeyIssue }: Input<"drop"> & { apiKey?: string, captionKeyIssue?: string }) => withMediaWork(async signal => {
    stopped = false
    if (album) repo.one("SELECT id FROM albums WHERE id=?", album)
    const stop = () => stopped
    const ids: number[] = []
    const afterImport = repo.captionPreferences().timing === "afterImport"
    const options = { album, signal, onAdded: (id: number) => {
      if (afterImport) ids.push(id)
      textSearch?.index()
    } }
    if (!__OFFLINE__) report({ kind: "import", done: 0, message: "Loading local face models" })
    const result = __OFFLINE__ ? await ingest(repo, root, paths, report, stop, options) : await withRecognition(repo, root, stop, async scan => {
      let issue: string | undefined
      const pets = await openPetRecognition(repo, root, stop, modelDirectory).catch((error: Error) => { issue = error.message })
      try {
        const imported = await ingest(repo, root, paths, report, stop, { ...options, scan, scanPets: pets?.scan })
        if (issue) imported.petScanIssue = issue
        return imported
      } finally { await pets?.close() }
    }, modelDirectory)
    if (ids.length && !stopped) {
      result.captions = captionKeyIssue ? { saved: 0, failed: 0, cancelled: false, issue: captionKeyIssue }
        : await runCaptions({ ids }, apiKey).catch((error: Error) => ({ saved: 0, failed: 0, cancelled: false, issue: error.message }))
    }
    return result
  }),
  output: ({ id, input, dir }: { id: number, input: Input<"export">, dir: string }) =>
    withMediaWork(signal => input.format === "drive" ? prepare(repo.details(id), input.format, input.strip, dir, root, signal)
      : localCopy(repo.details(id), input, dir, root, signal)),
  log: ({ id, input, destination, status }: { id: number, input: Input<"export">, destination: string, status: string }) => {
    repo.run("INSERT INTO history(created,format,name,status,destination,photo,strip) SELECT ?,?,name,?,?,id,? FROM photos WHERE id=?",
      Date.now(), input.format, status, destination, +input.strip, id)
  },
  close: async () => { await textSearch?.close(); await exif?.end(); repo.db.close() }
}
parentPort!.on("message", async ({ key, input, id }: { key: keyof typeof handlers, input: never, id: number }) => {
  try { parentPort!.postMessage({ id, value: await handlers[key](input) }) }
  catch (e) { parentPort!.postMessage({ id, error: (e as Error).message }) }
})
