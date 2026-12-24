import { app, BrowserWindow, clipboard, ClipboardItem, globalShortcut, ipcMain, screen, shell, type IpcMainEvent, type IpcMainInvokeEvent, type NativeImage } from "electron"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import sharp from "sharp"
import type { Result } from "../shared/contracts"
import { gifPickerAccelerator, gifPickerSize, shareRequests, type ShareAction, type ShareInput, type SharePage } from "../shared/sharing"
import { commonsFilePage, findGifs, saveGif, type OnlineGif } from "./gifSearch"
import { capturePasteTarget, type PasteTarget } from "./pasteImage"

type Prepared = { file: string, dir: string, token: string, icon?: NativeImage, keep: boolean, photo: boolean, id?: number }

export function registerSharePicker(library: BrowserWindow, ui: string, root: string, rpc: (key: string, input?: unknown) => Promise<any>) {
  const libraryUrl = pathToFileURL(ui).href
  const pickerUrl = libraryUrl + "#share"
  const online = new Map<number, OnlineGif>()
  let window: BrowserWindow | undefined
  let readyToShow = false
  let search: AbortController | undefined
  let preparing: AbortController | undefined
  let prepared: Prepared | undefined
  let pasteTarget: PasteTarget | undefined
  let inserting = false

  function clearPrepared() {
    preparing?.abort()
    if (prepared && !prepared.keep) void rm(prepared.dir, { recursive: true, force: true }).catch(() => { })
    prepared = undefined
  }

  function clearSearch() {
    search?.abort()
    online.clear()
    clearPrepared()
  }

  function resizePicker(picker: BrowserWindow, height: number) {
    const [width, currentHeight] = picker.getContentSize()
    if (currentHeight === height && picker.getMinimumSize()[1] === height && picker.getMaximumSize()[1] === height) return
    // Wayland compositors may choose any size within the advertised range.
    // Keep the native size hints matched to the content, not the results limit.
    picker.setMinimumSize(width, gifPickerSize.compactHeight)
    picker.setMaximumSize(width, height)
    picker.setMinimumSize(width, height)
    picker.setContentSize(width, height)
  }

  async function open(fromShortcut = false) {
    if (inserting) return
    if (window) {
      if (!readyToShow) return
      const picker = window
      if (!fromShortcut) pasteTarget = undefined
      else if (!picker.isFocused()) {
        readyToShow = false
        const target = await capturePasteTarget()
        if (window !== picker) return
        pasteTarget = target
        readyToShow = true
      }
      clearSearch()
      resizePicker(picker, gifPickerSize.compactHeight)
      picker.webContents.send("still:share-reset")
      if (picker.isMinimized()) picker.restore()
      else if (!picker.isVisible()) picker.show()
      else if (!picker.isFocused()) picker.focus()
      return
    }
    const capturedTarget = fromShortcut ? capturePasteTarget() : undefined
    const { workArea } = screen.getDisplayMatching(library.getBounds())
    const width = Math.min(gifPickerSize.width, workArea.width)
    const { compactHeight, maxHeight } = gifPickerSize
    window = new BrowserWindow({
      title: "ShutterFox GIF picker", width, height: compactHeight, useContentSize: true,
      x: workArea.x + Math.floor((workArea.width - width) / 2),
      y: workArea.y + Math.floor(Math.max(0, workArea.height - maxHeight) / 3),
      frame: false, minWidth: width, maxWidth: width, minHeight: compactHeight, maxHeight: compactHeight,
      type: process.platform === "darwin" ? "panel" : undefined,
      maximizable: false, fullscreenable: false, skipTaskbar: true,
      backgroundColor: "#F8F5EF", icon: join(__dirname, "ui/shutterfox.png"), alwaysOnTop: true, show: false,
      webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true }
    })
    const picker = window
    if (process.platform !== "darwin") picker.removeMenu()
    picker.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    picker.webContents.on("will-navigate", event => event.preventDefault())
    picker.webContents.on("will-attach-webview", event => event.preventDefault())
    picker.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape") { event.preventDefault(); picker.close() }
    })
    picker.once("ready-to-show", async () => {
      const target = capturedTarget && await capturedTarget
      if (window !== picker) return
      pasteTarget = target
      readyToShow = true
      picker.show()
    })
    picker.once("closed", () => {
      window = undefined
      readyToShow = false
      pasteTarget = undefined
      clearSearch()
    })
    void picker.loadFile(ui, { hash: "share" }).catch(() => { if (!picker.isDestroyed()) picker.close() })
  }

  function owns(event: IpcMainEvent | IpcMainInvokeEvent, owner: BrowserWindow | undefined, url: string) {
    return owner && !owner.isDestroyed() && event.sender === owner.webContents &&
      event.senderFrame === owner.webContents.mainFrame && event.senderFrame?.url === url
  }

  const onlineGif = (id: number) => {
    const gif = online.get(id)
    if (!gif) throw Error("Search again to find this GIF")
    return gif
  }

  async function find(input: ShareInput<"search">): Promise<SharePage> {
    search?.abort()
    if (input.source === "online") {
      const controller = search = new AbortController()
      if (input.offset === undefined) online.clear()
      const result = await findGifs(input.term, input.offset, controller.signal)
      controller.signal.throwIfAborted()
      for (const gif of result.gifs) online.set(gif.id, gif)
      return {
        items: result.gifs.map(({ id, name, preview }) => ({ source: "online", id, name, preview })),
        next: result.next && result.next <= 1000 ? { ...input, offset: result.next } : undefined
      }
    }
    if (input.source === "photos" && !await rpc("sharePhotosAllowed")) throw Error("Allow library photos in the GIF picker first")
    const result: Result["page"] = await rpc("page", {
      filter: input.source === "photos" ? "pickerPhotos" : input.source, search: input.term, sort: input.term ? "relevance" : "new", after: input.after
    })
    return {
      items: result.rows.map(({ id, name, hash }) => ({ source: input.source, id, name, preview: `still://thumbs/${hash}.jpg` })),
      next: result.next ? { ...input, after: result.next } : undefined
    }
  }

  async function prepare(item: ShareInput<"prepare">) {
    clearPrepared()
    const controller = preparing = new AbortController()
    const dir = await mkdtemp(join(root, "staging", "share-"))
    try {
      controller.signal.throwIfAborted()
      const file = item.source === "online" ? await saveGif(onlineGif(item.id), dir, controller.signal)
        : await rpc("shareFile", { id: item.id, dir, kind: item.source === "photos" ? "photo" : "gif" })
      const icon = await app.getFileIcon(file, { size: "normal" }).catch(() => undefined)
      controller.signal.throwIfAborted()
      const token = randomUUID()
      prepared = { file, dir, token, icon, keep: false, photo: item.source === "photos", id: item.source === "photos" ? item.id : undefined }
      return { token, draggable: !!icon && !icon.isEmpty(), insertable: item.source === "photos" && !!pasteTarget }
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  }

  async function photoStillAllowed(file: Prepared) {
    if (!file.photo) return true
    if (!await rpc("sharePhotosAllowed")) return false
    const photo = await rpc("details", file.id)
    return prepared === file && photo.kind === "photo" && !!photo.gifPicker
  }

  async function copyPhoto(file: Prepared) {
    const png = await sharp(file.file).resize(4096, 4096, { fit: "inside", withoutEnlargement: true }).png().toBuffer()
    if (!await photoStillAllowed(file)) throw Error("Select a photo to share")
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) })])
  }

  async function insertPhoto(picker: BrowserWindow, file: Prepared) {
    const target = pasteTarget
    if (inserting) throw Error("An image is already being inserted")
    inserting = true
    try {
      await copyPhoto(file)
      if (!target || picker.isDestroyed() || prepared !== file) return false
      picker.hide()
      await delay(120)
      if (picker.isDestroyed()) return false
      const sent = prepared === file && await target().catch(() => false)
      if (!picker.isDestroyed()) {
        if (sent) picker.close()
        else picker.show()
      }
      return sent
    } finally { inserting = false }
  }

  let shortcut: string | undefined
  try {
    if (globalShortcut.register(gifPickerAccelerator, () => {
      void open(true).catch(error => console.warn("Could not open the GIF picker:", error))
    })) shortcut = process.platform === "darwin" ? "⌘⌥G" : "Ctrl+Alt+G"
  } catch { /* The sidebar still opens the picker if global shortcuts are unavailable. */ }
  app.once("will-quit", () => { if (shortcut) globalShortcut.unregister(gifPickerAccelerator) })

  ipcMain.handle("still:share", async (event, key: ShareAction, data: unknown) => {
    if (key === "open" && owns(event, library, libraryUrl)) { shareRequests.open.parse(data); return open() }
    const picker = window
    if (!picker || !owns(event, picker, pickerUrl) || typeof key !== "string" || !Object.hasOwn(shareRequests, key) || key === "open")
      throw Error("Invalid sharing request")
    switch (key) {
      case "close":
        shareRequests.close.parse(data)
        picker.close()
        return
      case "resize": {
        const height = shareRequests.resize.parse(data)
        resizePicker(picker, height)
        return
      }
      case "settings":
        shareRequests.settings.parse(data)
        return { photosAllowed: await rpc("sharePhotosAllowed"), shortcut }
      case "allowPhotos": {
        const allowed = shareRequests.allowPhotos.parse(data)
        if (!allowed) clearPrepared()
        await rpc("setSharePhotosAllowed", allowed)
        return allowed
      }
      case "search": return find(shareRequests.search.parse(data))
      case "prepare": return prepare(shareRequests.prepare.parse(data))
      case "copyLink": return clipboard.writeText(onlineGif(shareRequests.copyLink.parse(data).id).url)
      case "viewSource": return shell.openExternal(commonsFilePage(onlineGif(shareRequests.viewSource.parse(data).id).id))
      case "insert": {
        const token = shareRequests.insert.parse(data)
        const file = prepared
        if (!file?.photo || token !== file.token) throw Error("Select a photo to insert")
        return insertPhoto(picker, file)
      }
      case "copy": {
        const token = shareRequests.copy.parse(data)
        const file = prepared
        if (!file || token !== file.token) throw Error("Select an item to share")
        if (file.photo) await copyPhoto(file)
        else {
          file.keep = true
          await clipboard.write([new ClipboardItem({ "text/uri-list": pathToFileURL(file.file).href })])
        }
        break
      }
    }
  })
  ipcMain.on("still:share-drag", (event, token: unknown) => {
    const file = prepared
    if (!owns(event, window, pickerUrl) || !file || token !== file.token || !file.icon || file.icon.isEmpty()) return
    void (async () => {
      if (!await photoStillAllowed(file) || prepared !== file) return
      file.keep = true
      event.sender.startDrag({ file: file.file, icon: file.icon! })
    })().catch(error => console.warn("Could not drag the shared file:", error))
  })
  library.once("closed", () => window?.close())
  return Boolean(shortcut)
}
