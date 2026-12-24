import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, type MenuItem } from "electron"
import { addAbortListener } from "node:events"
import { Worker } from "node:worker_threads"
import { join, isAbsolute, basename } from "node:path"
import { existsSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { readFile, mkdtemp, rm, mkdir } from "node:fs/promises"
import { requests, type Action, type Input, type Job, type MenuShortcut } from "../shared/contracts"
import type { CloudProvider } from "./upload"
import { Drive } from "./drive"
import { installFaceModels, installPetModels, installTextModel } from "./faceModels"
import { mediaType, mediaTypes, type MediaSource } from "../shared/media"
import { serveMedia } from "./media"
import { registerSharePicker } from "./sharePicker"
import { privateLibrary } from "./privateLibrary"
import { Locks } from "./locks"
import { CaptionKeys } from "./captionKeys"
import { checkForUpdate, releasePage } from "./updates"
import { IPhoneReceiver } from "./iphone"
import { lockKey, type LockScope } from "../shared/contracts"

protocol.registerSchemesAsPrivileged([{ scheme: "still", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
const ui = join(__dirname, "ui/index.html")
let win: BrowserWindow | undefined
let active: AbortController | undefined
let seq = 0
let failure: Error | undefined
const pending = new Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>()
let worker: Worker
function rpc(key: string, input: unknown = null) {
  if (failure) return Promise.reject(failure)
  return new Promise<any>((resolve, reject) => {
    pending.set(++seq, { resolve, reject })
    worker.postMessage({ key, id: seq, input })
  })
}
function progress(job: Job | null) { if (win && !win.isDestroyed()) win.webContents.send("progress", job) }
function menuShortcuts(items: MenuItem[]): MenuShortcut[] {
  return items.flatMap(item => {
    if (!item.visible) return []
    if (item.submenu) return menuShortcuts(item.submenu.items)
    const accelerator = process.platform === "darwin" ? item.userAccelerator || item.accelerator : item.accelerator
    return accelerator ? [{ label: item.label, accelerator }] : []
  })
}
function windowForLibrary() {
  win = new BrowserWindow({
    width: 1420, height: 930, minWidth: 960, minHeight: 610, backgroundColor: "#F8F5EF", icon: join(__dirname, "ui/shutterfox.png"),
    autoHideMenuBar: true, webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true }
  })
  win.maximize()
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  win.webContents.on("will-navigate", e => e.preventDefault())
  win.webContents.on("will-attach-webview", e => e.preventDefault())
  win.on("closed", () => { win = undefined })
  void win.loadFile(ui)
  return win
}

async function exportFiles(input: Input<"export">, root: string, cloud: CloudProvider, signal: AbortSignal) {
  const drive = input.format === "drive"
  if (drive && !input.folder) throw Error("Select a Drive folder first")
  const dir = drive ? input.folder : (await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"] })).filePaths[0]
  if (!dir) return "Export cancelled"
  let done = 0
  for (const id of input.ids) {
    if (signal.aborted) break
    const report = (message: string) => progress({ kind: "export", message, done, total: input.ids.length })
    report("Preparing copy")
    const tmp = drive ? await mkdtemp(join(root, "staging", "upload-")) : null
    try {
      const item = { ...input, ids: [id] }
      const file = await rpc("output", { id, input: item, dir: tmp ?? dir })
      if (drive) await cloud.upload(file, dir, signal, pct => report(basename(file) + " · " + pct + "%"))
      await rpc("log", { id, input: item, destination: drive ? dir : file, status: "Completed" })
      done++
    } catch (e) {
      await rpc("log", { id, input, destination: dir, status: signal.aborted ? "Cancelled" : "Failed" })
      if (!signal.aborted) throw e
    } finally { if (tmp) await rm(tmp, { recursive: true, force: true }) }
  }
  return (signal.aborted ? "Stopped · " : "") + "Exported " + done + " of " + input.ids.length
}
export async function start() {
  if (process.platform !== "win32") process.umask(0o077)
  // Keep an existing Pixtray library and its encrypted credentials in place on upgrade.
  // New installs use the ShutterFox directory; source builds retain their package identity.
  const currentData = app.getPath("userData")
  const legacyData = ["Pixtray", "pixtray"].map(name => join(app.getPath("appData"), name))
    .find(path => existsSync(join(path, "library")))
  if (!__OFFLINE__ && legacyData && currentData !== legacyData &&
      !existsSync(join(currentData, "library"))) app.setPath("userData", legacyData)
  const root = join(app.getPath("userData"), __OFFLINE__ ? "reduced-library" : "library")
  await privateLibrary(root)
  const locks = new Locks(root)
  await locks.load()
  const captionKeys = new CaptionKeys(root)
  await captionKeys.load()
  async function captionApiKey() {
    const source = await rpc("captionSource")
    return source === "geminiApi" || source === "openaiApi" ? captionKeys.get(source) : undefined
  }
  await rm(join(root, "staging"), { force: true, recursive: true })
  await mkdir(join(root, "staging"))
  const drive = new Drive(root)
  const startup = new AbortController()
  const modelDirectory = join(app.isPackaged ? process.resourcesPath : root, "models")
  const installers = { faces: installFaceModels, pets: installPetModels }
  const startupModels: Partial<Record<keyof typeof installers, Promise<void>>> = {}
  let importingAlbum: number | undefined
  const installModels = (type: keyof typeof installers, signal: AbortSignal) =>
    installers[type](root, signal, () => { }, (url, options) => net.fetch(url, options))
  async function prepareModels(type: keyof typeof installers, signal: AbortSignal) {
    if (signal.aborted) return false
    if (!__OFFLINE__ && !app.isPackaged) {
      try {
        const pending = startupModels[type]
        if (pending) {
          using cancel = addAbortListener(signal, () => startup.abort())
          await pending
        } else await installModels(type, signal)
      } catch (error) {
        if (!signal.aborted) throw error
      }
    }
    return !signal.aborted
  }
  worker = new Worker(join(__dirname, "worker.cjs"), { workerData: { root, modelDirectory } })
  worker.on("message", ({ job, id, value, error }) => {
    if (job) return progress(job)
    const task = pending.get(id)
    if (error) task?.reject(new Error(error)); else task?.resolve(value)
    pending.delete(id)
  })
  const fail = (e: Error) => { failure = e; for (const p of pending.values()) p.reject(e); pending.clear() }
  worker.on("error", fail)
  worker.on("exit", () => fail(failure ?? Error("Library worker stopped. Restart ShutterFox.")))
  async function importPaths(paths: string[], album: number | undefined, signal: AbortSignal) {
    if (!paths.every(isAbsolute)) throw Error("Import files from your device")
    importingAlbum = album
    progress({ kind: "import", done: 0, message: "Preparing recognition" })
    let petScanIssue: string | undefined
    if (await prepareModels("faces", signal)) {
      try { await prepareModels("pets", signal) }
      catch (error) { petScanIssue = (error as Error).message }
    }
    if (signal.aborted) return { added: 0, duplicates: 0, errors: 0, issue: "Import cancelled" }
    progress({ kind: "import", done: 0, message: "Finding photos and videos" })
    let apiKey: string | undefined
    let captionKeyIssue: string | undefined
    if ((await rpc("captionPreferences")).timing === "afterImport") {
      try { apiKey = await captionApiKey() }
      catch (error) { captionKeyIssue = (error as Error).message }
    }
    const result = await rpc("drop", { paths, album, apiKey, captionKeyIssue })
    return petScanIssue ? { ...result, petScanIssue } : result
  }
  const iphone = new IPhoneReceiver(root, async path => {
    if (active) throw Error("A task is already running")
    active = new AbortController()
    try { return await importPaths([path], undefined, active.signal) }
    finally { importingAlbum = undefined; active = undefined; progress(null) }
  }, () => !active && !locks.locked({ kind: "app" }) && !!win && !win.isDestroyed())
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
  protocol.handle("still", async request => {
    const url = new URL(request.url)
    if (locks.locked({ kind: "app" })) return new Response(null, { status: 403 })
    try {
      if (url.hostname === "media" && /^\/[a-f0-9]{64}$/.test(url.pathname)) {
        const source: MediaSource = await rpc("mediaSource", url.pathname.slice(1))
        const mime = mediaType(source.name)
        if (mime === "image/gif" || mime?.startsWith("video/")) return await serveMedia(request, source.path, mime, source)
      }
      if (url.hostname === "playback" && /^\/[a-f0-9]{64}\.webm$/.test(url.pathname))
        return await serveMedia(request, join(root, "playback", url.pathname.slice(1)), mediaTypes.webm)
    } catch { return new Response(null, { status: 404 }) }
    if (!["thumbs", "faces", "pets"].includes(url.hostname) || !/^\/[a-f0-9]{64}\.jpg$/.test(url.pathname)) return new Response(null, { status: 403 })
    try { return new Response(new Uint8Array(await readFile(join(root, url.hostname, url.pathname.slice(1)))), { headers: { "Content-Type": "image/jpeg" } }) }
    catch { return new Response(null, { status: 404 }) }
  })
  ipcMain.handle("still", async (event, key: Action, data: unknown) => {
    if (typeof key !== "string" || !win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== pathToFileURL(ui).href || !Object.hasOwn(requests, key)) throw Error("Invalid request")
    const input = requests[key].parse(data)
    if (key === "lockStatus") return locks.status()
    if (key === "unlock") { await locks.unlock((input as Input<"unlock">).scope, (input as Input<"unlock">).password); return }
    if (key === "configureLock") {
      const { scope, password, current, hint } = input as Input<"configureLock">
      if (scope.kind !== "app" && locks.locked({ kind: "app" })) throw Error("Unlock the app first")
      const summary = scope.kind !== "app" ? await rpc("summary") : null
      if (scope.kind === "album" && !summary.albums.some((a: { id: number }) => a.id === scope.id) ||
          scope.kind === "person" && !summary.people.some((p: { id: number }) => p.id === scope.id)) throw Error("This item no longer exists")
      await locks.configure(scope, password, current, hint); return
    }
    if (key === "lock") {
      if ((input as LockScope).kind === "app") await iphone.stop()
      locks.lock(input as LockScope); return
    }
    if (locks.locked({ kind: "app" })) throw Error("Unlock ShutterFox first")
    const scoped = (scope: LockScope) => { if (locks.locked(scope)) throw Error("Unlock this " + scope.kind + " first") }
    if (key === "page") {
      const q = input as Input<"page">
      if (q.album) scoped({ kind: "album", id: q.album })
      if (q.person) scoped({ kind: "person", id: q.person })
    }
    if (key === "summary") {
      const summary = await rpc("summary")
      for (const a of summary.albums) if (locks.locked({ kind: "album", id: a.id })) a.hash = null
      for (const p of summary.people) if (locks.locked({ kind: "person", id: p.id })) p.avatar = null
      return summary
    }
    if (key === "groupFaces" || key === "confirmGroup" || key === "hideGroup" || key === "rename")
      scoped({ kind: "person", id: key === "groupFaces" ? (input as Input<"groupFaces">).group : key === "rename" ? (input as Input<"rename">).id : input as number })
    if (key === "deleteAlbum" || key === "generateCaptions" && typeof input === "object" && input !== null && "album" in input)
      scoped({ kind: "album", id: key === "deleteAlbum" ? input as number : (input as { album: number }).album })
    if (key === "membership" || key === "pick" || key === "drop") {
      const album = (input as { album?: number }).album
      if (album) scoped({ kind: "album", id: album })
    }
    if (key === "iphoneStatus") return iphone.status()
    if (key === "iphoneStop") return iphone.stop()
    if (key === "iphoneStart") {
      if (active) throw Error("Finish the active task first")
      return iphone.start()
    }
    if (key === "checkForUpdate") return checkForUpdate(app.getVersion(), (url, options) => net.fetch(url, options))
    if (key === "openReleases") return shell.openExternal(releasePage)
    if (key === "shortcutHelp") {
      const menus = (Menu.getApplicationMenu()?.items ?? []).flatMap(item => {
        const shortcuts = menuShortcuts(item.submenu?.items ?? [])
        return shortcuts.length ? [{ label: item.label, shortcuts }] : []
      })
      return { gifPickerAvailable, menus }
    }
    if (key === "cancel") { active?.abort(); return rpc("cancel") }
    if (key === "captionConnection") return { source: await rpc("captionSource"), keys: captionKeys.status() }
    if (key === "setCaptionKey") {
      const { provider, key: secret } = input as Input<"setCaptionKey">
      await captionKeys.set(provider, secret)
      return
    }
    if (key === "getOllama") {
      const page = { darwin: "/mac", linux: "/linux", win32: "/windows" }[process.platform as "darwin" | "linux" | "win32"] ?? ""
      return shell.openExternal("https://ollama.com/download" + page)
    }
    if (key === "createFolder") return drive.createFolder(input as string)
    if (key === "driveSetupLink") {
      const links = {
        project: "https://console.cloud.google.com/projectcreate",
        api: "https://console.cloud.google.com/apis/library/drive.googleapis.com",
        consent: "https://console.cloud.google.com/auth/overview",
        clients: "https://console.cloud.google.com/auth/clients"
      }
      return shell.openExternal(links[input as keyof typeof links])
    }
    if (key === "driveStatus") return drive.status()
    if (key === "destinations") return drive.folders()
    if (key === "disconnect" || key === "connect") {
      if (active) throw Error("Finish the active task first")
      if (key === "disconnect") return drive.disconnect()
      const { filePaths } = await dialog.showOpenDialog(win, { title: "Choose your Google Desktop app OAuth client JSON", properties: ["openFile"], filters: [{ name: "Google OAuth client JSON", extensions: ["json"] }] })
      if (!filePaths[0]) return false
      await drive.connect(filePaths[0])
      return true
    }
    if (active && ["clearFaces", "clearPets", "assign", "merge", "tag", "confirmGroup", "hideGroup", "moveFaces", "restoreFace"].includes(key)) throw Error("Wait for the task to finish")
    if (key === "deleteAlbum" && input === importingAlbum) throw Error("Wait for the album import to finish")
    if (!["pick", "drop", "scan", "scanPets", "export", "generateCaptions", "installCaptionModel", "videoPreview"].includes(key)) {
      const result = await rpc(key, input)
      if (key === "deleteAlbum") await locks.forget({ kind: "album", id: input as number })
      if (key === "clearFaces") for (const entry of (await locks.status()).configured) {
        if (entry.startsWith("person:")) await locks.forget({ kind: "person", id: Number(entry.slice(7)) })
      }
      if (key === "merge") await locks.forget({ kind: "person", id: (input as Input<"merge">).from })
      return result
    }
    if (active) throw Error("A task is already running")
    active = new AbortController()
    try {
      if (key === "export") return await exportFiles(input as Input<"export">, root, drive, active.signal)
      if (key === "videoPreview") return await rpc(key, input)
      if (key === "installCaptionModel") {
        progress({ kind: "model", done: 0, message: "Preparing model download" })
        return await rpc(key)
      }
      if (key === "generateCaptions") {
        progress({ kind: "caption", state: "running", done: 0, message: "Finding photos without captions" })
        return await rpc(key, { input, apiKey: await captionApiKey() })
      }
      if (key === "scan" || key === "scanPets") {
        progress({ kind: "scan", done: 0, message: key === "scan" ? "Preparing face recognition" : "Preparing pet recognition" })
        if (!await prepareModels(key === "scan" ? "faces" : "pets", active.signal)) return "Scan cancelled"
        return await rpc(key)
      }
      const importInput = input as Input<"pick"> | Input<"drop">
      importingAlbum = importInput.album
      const paths = "paths" in importInput ? importInput.paths : (await dialog.showOpenDialog(win, {
        properties: [importInput.source === "folder" ? "openDirectory" : "openFile", "multiSelections"],
        filters: [{ name: "Photos and videos", extensions: Object.keys(mediaTypes) }]
      })).filePaths
      if (!paths.length) return null
      return await importPaths(paths, importInput.album, active.signal)
    } finally { importingAlbum = undefined; active = undefined; progress(null) }
  })
  const window = windowForLibrary()
  window.once("closed", () => { void iphone.stop() })
  const gifPickerAvailable = registerSharePicker(window, ui, root, (key, input) =>
    locks.locked({ kind: "app" }) ? Promise.reject(Error("Unlock ShutterFox first")) : rpc(key, input))
  if (!__OFFLINE__) {
    const textModelReady = app.isPackaged ? Promise.resolve()
      : installTextModel(root, startup.signal, () => {}, (url, options) => net.fetch(url, options))
    void textModelReady.then(() => {
      if (!startup.signal.aborted) return rpc("startTextSearch")
    }).catch(error => {
      if (!startup.signal.aborted) console.warn("Could not start semantic search:", error)
    })
    window.once("closed", () => startup.abort())
  }
  if (!__OFFLINE__ && !app.isPackaged) {
    for (const type of ["faces", "pets"] as const) {
      startupModels[type] = installModels(type, startup.signal).finally(() => { delete startupModels[type] })
      void startupModels[type].catch(() => { }) // The next import or scan can retry.
    }
  }
  return window
}
export function launch() {
  app.setName("ShutterFox")
  if (process.platform === "linux") app.setDesktopName("app.shutterfox.desktop")
  if (process.platform === "win32") app.setAppUserModelId("app.shutterfox")
  if (!app.requestSingleInstanceLock()) app.quit()
  else {
    app.on("second-instance", () => {
      if (win?.isMinimized()) win.restore()
      win?.show()
      win?.focus()
    })
    app.whenReady().then(start).catch(e => { dialog.showErrorBox("Could not open ShutterFox", String(e)); app.quit() })
    app.on("window-all-closed", () => app.quit())
    let closing = false
    app.on("before-quit", event => {
      if (closing || !worker) return
      event.preventDefault(); closing = true; active?.abort()
      const timer = setTimeout(() => app.exit(), 5000)
      rpc("cancel").then(() => rpc("close")).catch(() => { }).finally(() => { clearTimeout(timer); app.quit() })
    })
  }
}
