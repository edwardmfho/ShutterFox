import { app, clipboard, dialog, globalShortcut, net, session, type BrowserWindow, type ClipboardItem } from "electron"
import { once } from "node:events"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import assert from "node:assert/strict"
import { start } from "../src/main/index"
import { Locks } from "../src/main/locks"
import { installTestFaceModels, testPetDownloads, testTextDownloads } from "./onnx"
import { petModels } from "../src/shared/petModels"
import { gifPickerAccelerator, gifPickerSize } from "../src/shared/sharing"

const dir = mkdtempSync(join(tmpdir(), "still-e2e-"))
app.setPath("userData", dir)
async function run() {
  await app.whenReady()
  const file = join(dir, "garden.jpg")
  let pickedFile = file
  await sharp({ create: { width: 80, height: 60, channels: 3, background: "green" } }).withExif({ IFD0: { Model: "Garden camera" } }).jpeg().toFile(file)
  for (const color of ["blue", "red"]) {
    await sharp({ create: { width: 80, height: 60, channels: 3, background: color } }).jpeg().toFile(join(dir, color + ".jpg"))
  }
  dialog.showOpenDialog = (async (_window: unknown, options: Electron.OpenDialogOptions) => ({
    canceled: false, filePaths: [options.properties?.includes("openDirectory") ? dir : pickedFile]
  })) as typeof dialog.showOpenDialog
  await installTestFaceModels(join(dir, "library"))
  const downloads: string[] = []
  const fetch = net.fetch.bind(net)
  const fixture = testPetDownloads(downloads)
  const textFixture = testTextDownloads()
  net.fetch = async (input, options) => {
    const url = typeof input === "string" ? input : input.url
    return fixture(url) ?? textFixture(url) ?? fetch(input, options)
  }
  let openPickerFromShortcut: (() => void) | undefined
  const registerShortcut = globalShortcut.register
  globalShortcut.register = (accelerator, callback) => {
    if (accelerator !== gifPickerAccelerator) return registerShortcut.call(globalShortcut, accelerator, callback)
    openPickerFromShortcut = callback
    return true
  }
  const win = await start().finally(() => { globalShortcut.register = registerShortcut })
  if (!process.env.CI || process.platform !== "linux") assert(win.isMaximized(), "The library window should open maximized") // Xvfb has no window manager.
  assert(openPickerFromShortcut, "GIF picker shortcut was not registered")
  await win.webContents.executeJavaScript(`(async()=>{
  const wait=async f=>{for(let i=0;i<400;i++){if(f())return;await new Promise(r=>setTimeout(r,50))}throw Error(f.toString()+"\\n"+document.body.innerText)}
  const btn=name=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim().startsWith(name))
  await wait(()=>document.querySelector(".empty h3"))
  if (document.title !== "ShutterFox · Local photo and GIF library" || document.querySelector(".brand-logo")?.getAttribute("alt") !== "ShutterFox" || !document.querySelector(".brand-logo")?.naturalWidth || !document.querySelector(".brand .mark img")?.naturalWidth) throw Error("ShutterFox branding is missing")
  const palette = getComputedStyle(document.documentElement)
  if (palette.getPropertyValue("--accent").trim().toLowerCase() !== "#d16a32" || palette.getPropertyValue("--paper").trim().toLowerCase() !== "#f8f5ef" || !getComputedStyle(document.body).fontFamily.startsWith("Inter")) throw Error("ShutterFox design tokens or typography are missing")
  if (document.querySelector(".titlebar") || getComputedStyle(document.querySelector(".shell")).height !== innerHeight + "px") throw Error("The application bar still occupies space")
  if (document.querySelector(".help-page")) throw Error("Shortcut help opened at startup")
  btn("Import photos").click()
  await wait(()=>document.querySelector(".modal .option-card"))
  document.querySelector(".modal .option-card").click()
  await wait(()=>document.body.innerText.includes("Garden camera"))
  await wait(()=>document.body.innerText.includes("1 face found"))
  const summary = await window.still.call("summary", null)
  if (summary.people.length !== 1 || summary.people[0].pending !== 1 || summary.people[0].count !== 0) throw Error("Import did not save a suggested group")
  if (summary.pets.length !== 2 || summary.pendingPets !== 2) throw Error("The first import missed pet recognition")
  const pickerButton=()=>document.querySelector('.inspector-head [aria-label$="GIF picker"]')
  await wait(()=>pickerButton())
  pickerButton().click()
  await wait(()=>pickerButton()?.getAttribute("aria-label")==="Remove from GIF picker")
  pickerButton().click()
  await wait(()=>pickerButton()?.getAttribute("aria-label")==="Add to GIF picker")
  document.querySelector('.photo-card').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:200,clientY:200}))
  await wait(()=>document.querySelector('.photo-menu [role="menuitem"]'))
  const pickerMenu=()=>Array.from(document.querySelectorAll('.photo-menu [role="menuitem"]')).find(item=>item.textContent.includes("GIF picker"))
  if (pickerMenu()?.textContent!=="Add to GIF picker") throw Error("Photo context menu has no picker action")
  pickerMenu().click()
  await wait(()=>pickerButton()?.getAttribute("aria-label")==="Remove from GIF picker")
  pickerButton().click()
  await wait(()=>pickerButton()?.getAttribute("aria-label")==="Add to GIF picker")
  const edit=(el,value)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);el.dispatchEvent(new Event("input",{bubbles:true}))}
  edit(document.querySelector("textarea"),"Fern")
  await wait(()=>!btn("Save caption").disabled)
  btn("Save caption").click()
  await wait(()=>document.body.innerText.includes("Caption saved"))
  edit(document.querySelector(".search input"),"no results")
  await wait(()=>document.body.innerText.includes("No matching"))
  edit(document.querySelector(".search input"),"Fern")
  await wait(()=>document.querySelector(".filename"))
  document.querySelector(".inspector-foot button").click()
  await wait(()=>document.querySelector(".modal .base-select"))
  document.querySelector(".modal .base-select").click()
  await wait(()=>document.querySelector('.base-select-popup [data-value="json"]'))
  document.querySelector('.base-select-popup [data-value="json"]').click()
  await wait(()=>btn("Choose export folder"))
  btn("Choose export folder").click()
  await wait(()=>document.body.innerText.includes("Exported 1"))
  btn("Import photos").click()
  await wait(()=>document.querySelectorAll(".modal .option-card").length === 3)
  document.querySelectorAll(".modal .option-card")[1].click()
  await wait(()=>document.body.innerText.includes("2 faces found"))
  btn("People").click()
  await wait(()=>document.body.innerText.includes("3 suggested faces"))
  btn("Review faces").click()
  const choices=()=>document.querySelectorAll(".modal .face-choice input")
  await wait(()=>choices().length === 3)
  choices()[0].click()
  choices()[1].click()
  const target=document.querySelector('[aria-label="Move faces to"]')
  target.click()
  await wait(()=>document.querySelector('.base-select-popup [data-value="new"]'))
  document.querySelector('.base-select-popup [data-value="new"]').click()
  await wait(()=>!btn("Move selected").disabled)
  btn("Move selected").click()
  await wait(()=>choices().length === 1)
  btn("Confirm all 1").click()
  await wait(()=>document.querySelector(".modal .face-choice small")?.textContent === "Confirmed")
  const edited=await window.still.call("summary", null)
  if (edited.pending !== 0 || edited.people.map(p=>p.count).sort().join(",") !== "1,2") throw Error("Faces were not moved and confirmed by group")
  document.querySelector('.modal [aria-label="Close"]').click()
  const album=await window.still.call("album", "Garden album")
  const result=await window.still.call("pick", { source: "files", album })
  if (result.addedToAlbum !== 1 || result.added !== 0 || result.duplicates !== 1) throw Error("Import did not reuse the existing library photo")
  const person=(await window.still.call("summary",null)).people[0].id
  const personScope={kind:"person",id:person}
  await window.still.call("configureLock",{scope:personScope,password:"person secret",current:""})
  await window.still.call("lock",personScope)
  if (!await window.still.call("page",{person,search:"",sort:"new",filter:"all"}).then(()=>false,()=>true)) throw Error("Locked person photos were accessible")
  if (!await window.still.call("groupFaces",{group:person}).then(()=>false,()=>true)) throw Error("Locked face group was accessible")
  await window.still.call("unlock",{scope:personScope,password:"person secret"})
  await window.still.call("configureLock",{scope:personScope,password:null,current:"person secret"})
  const page=await window.still.call("page", {album, search: "", sort: "new", filter: "all"})
  if (page.rows.length !== 1 || page.rows[0].name !== "garden.jpg") throw Error("Import did not add the photo to the selected album")
  const catPhotos=await window.still.call("page", {search:"cats", sort:"relevance", filter:"pets"})
  if (catPhotos.rows.length !== 3) throw Error("Pet detections were missing from search")
  await window.still.call("clearPets", null)
  btn("Pets").click()
  await wait(()=>btn("Scan existing photos"))
  btn("Scan existing photos").click()
  await wait(()=>document.body.innerText.includes("6 pets found") && document.querySelectorAll(".people-card").length === 2)
  const suggested=await window.still.call("summary", null)
  const cat=suggested.pets.find(p=>p.species==="cat"), dog=suggested.pets.find(p=>p.species==="dog")
  if (cat.pending !== 3 || dog.pending !== 3 || suggested.people.length !== 2) throw Error("Pet matches were grouped incorrectly")
  if (!await window.still.call("merge", {from:cat.id,to:dog.id}).then(()=>false,()=>true)) throw Error("Different species could be merged")
  if (!await window.still.call("merge", {from:cat.id,to:suggested.people[0].id}).then(()=>false,()=>true)) throw Error("People and pets could be merged")
  document.querySelectorAll(".people-card")[suggested.pets.findIndex(p=>p.id===cat.id)].querySelector(".small-btn").click()
  await wait(()=>choices().length===3 && document.querySelector(".modal .face-choice img")?.naturalWidth > 0)
  btn("Confirm all 3").click()
  await wait(()=>Array.from(document.querySelectorAll(".modal .face-choice small")).every(el=>el.textContent==="Confirmed") && choices().length===3)
  document.querySelector('.modal [aria-label="Close"]').click()
  await window.still.call("rename", {id:cat.id,name:"Juniper"})
  const photos=await window.still.call("page", {pet:cat.id, search:"Juniper", sort:"new", filter:"all"})
  if (photos.rows.length !== 3) throw Error("Confirmed pet photos were missing from the catalogue")
  const details=await window.still.call("details", photos.rows[0].id)
  if (details.pets.length !== 1 || details.pets[0].name !== "Juniper" || details.labels.some(label=>label.species)) throw Error("Pet label was missing from photo details")
  })()`)
  assert.deepEqual(downloads, petModels.map(model => model.file))
  pickedFile = join(dir, "new.jpg")
  await sharp({ create: { width: 100, height: 60, channels: 3, background: "purple" } }).jpeg().toFile(pickedFile)
  await win.webContents.executeJavaScript(`(async()=>{
    const imported=await window.still.call("pick", {source:"files"})
    if (imported.added !== 1 || imported.petsFound !== 2 || imported.facesFound !== 1 || imported.petScanIssue) throw Error(JSON.stringify(imported))
    const before=await window.still.call("summary", null)
    const cat=before.pets.find(p=>p.name==="Juniper")
    if (cat.count !== 3 || cat.pending !== 1 || before.pets.length !== 2) throw Error("New import failed to match the existing pets")
    await window.still.call("clearPets", null)
    const cleared=await window.still.call("summary", null)
    if (cleared.pets.length || cleared.people.length !== before.people.length) throw Error("Clearing pet data affected people")
    const rescanned=await window.still.call("scanPets", null)
    if (!rescanned.includes("8 pets found")) throw Error(rescanned)
    await window.still.call("clearFaces", null)
    const after=await window.still.call("summary", null)
    if (after.pets.length !== 2 || after.people.length) throw Error("Clearing people affected pets")
  })()`)
  assert.deepEqual(downloads, petModels.map(model => model.file))
  assert.equal(JSON.parse(readFileSync(join(dir, "garden.jpg.json"), "utf8")).caption, "Fern")
  await checkSharing(win, file, path => { pickedFile = path })
  await checkPickerKeyboard(win, openPickerFromShortcut)
  await checkPickerShortcut(win, openPickerFromShortcut)
  await win.webContents.executeJavaScript(`(async()=>{
    const api=window.still
    const fails=async(action)=>{try{await action();return false}catch{return true}}
    if ((await api.call("lockStatus",null)).configured.length) throw Error("Passwords must default to off")
    const album=await api.call("album","Protected album")
    const scope={kind:"album",id:album}, query={album,search:"",sort:"new",filter:"all"}
    await api.call("configureLock",{scope,password:"secret",current:"",hint:"  A favorite place  "})
    if ((await api.call("lockStatus",null)).hints['album:'+album]!=="A favorite place") throw Error("Password hint was not saved")
    await api.call("lock",scope)
    if (!await fails(()=>api.call("page",query))) throw Error("Locked album was accessible")
    if (!await fails(()=>api.call("unlock",{scope,password:"wrong"}))) throw Error("Wrong password unlocked album")
    await api.call("unlock",{scope,password:"secret"})
    await api.call("page",query)
    if (!await fails(()=>api.call("configureLock",{scope,password:null,current:"wrong"}))) throw Error("Password removed without verification")
    if ((await api.call("lockStatus",null)).hints['album:'+album]!=="A favorite place") throw Error("Failed update erased password hint")
    await api.call("configureLock",{scope,password:"changed",current:"secret",hint:"New clue"})
    if ((await api.call("lockStatus",null)).hints['album:'+album]!=="New clue") throw Error("Password change did not update hint")
    await api.call("configureLock",{scope,password:null,current:"changed"})
    if ((await api.call("lockStatus",null)).hints['album:'+album]) throw Error("Removed password retained hint")
    const app={kind:"app"}
    await api.call("configureLock",{scope:app,password:"app secret",current:""})
    await api.call("lock",app)
    if (!await fails(()=>api.call("summary",null))) throw Error("Locked app allowed library access")
    await api.call("unlock",{scope:app,password:"app secret"})
    await api.call("summary",null)
    await api.call("configureLock",{scope:app,password:null,current:"app secret"})
    await api.call("configureLock",{scope:app,password:"persisted",current:"",hint:"A local clue"})
  })()`)
  const persisted = new Locks(join(dir, "library"))
  await persisted.load()
  assert.equal((await persisted.status()).hints["app:app"], "A local clue", "Password hint must survive restart")
  assert(persisted.locked({ kind: "app" }), "App password must lock on restart")
  await assert.rejects(persisted.unlock({ kind: "app" }, "wrong"))
  await persisted.unlock({ kind: "app" }, "persisted")
  assert(!persisted.locked({ kind: "app" }))
  console.log("Electron end-to-end test passed")
}

async function checkPickerKeyboard(library: BrowserWindow, open: () => void) {
  const opened = new Promise<BrowserWindow>(resolve => app.once("browser-window-created", (_event, picker) => {
    picker.once("show", () => resolve(picker))
  }))
  open()
  const picker = await opened
  const waitFor = (condition: string) => picker.webContents.executeJavaScript(`(async()=>{
    for(let i=0;i<100;i++){
      if (${condition}) return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error("Keyboard picker check failed: " + ${JSON.stringify(condition)} + " in " + document.body.innerText + " focused " + document.activeElement.outerHTML)
  })()`)
  const key = (keyCode: string, modifiers: Electron.KeyboardInputEvent["modifiers"] = []) => {
    picker.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers })
    if (keyCode === "Return") picker.webContents.sendInputEvent({ type: "char", keyCode: "\r", modifiers })
    picker.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers })
  }
  await waitFor('document.activeElement === document.querySelector(".share-search input")')
  assert.equal(picker.getContentSize()[1], 48, "Initial picker should be a single compact row")
  assert.equal(picker.getMinimumSize()[1], 48)
  assert.equal(picker.getMaximumSize()[1], 48, "Compositor must not be offered blank space below the search bar")
  assert.equal(await picker.webContents.executeJavaScript('innerHeight === document.querySelector(".share-picker").getBoundingClientRect().height'), true)
  key("Tab")
  await waitFor('document.activeElement === document.querySelector(".share-source .base-select")')
  key("Space")
  await waitFor(`innerHeight > ${gifPickerSize.compactHeight} && Array.from(document.querySelectorAll('.base-select-popup .base-select-item')).length === 3`)
  await picker.webContents.executeJavaScript(`(async()=>{
    await new Promise(resolve=>setTimeout(resolve,150))
    const popup=document.querySelector('.base-select-popup')
    const rect=popup?.getBoundingClientRect()
    if (!rect || rect.height < 90 || rect.top < 0 || rect.bottom > innerHeight ||
        !Array.from(popup.querySelectorAll('.base-select-item')).every(item=>{
          const bounds=item.getBoundingClientRect()
          return bounds.top >= 0 && bounds.bottom <= innerHeight
        })) throw Error("Image source options are not visible inside the GIF picker")
  })()`)
  key("Down")
  key("Return")
  await waitFor('document.querySelector(".share-result") && document.activeElement === document.querySelector(".share-search input")')
  key("Down")
  await waitFor('document.activeElement === document.querySelector(".share-result")')
  key("Up")
  await waitFor('document.activeElement === document.querySelector(".share-search input")')
  key("Up")
  await waitFor('document.activeElement === document.querySelector(".share-result:last-child")')
  key("Home")
  await waitFor('document.activeElement === document.querySelector(".share-result")')
  key("Right")
  await waitFor('document.activeElement === document.querySelector(".share-result")')
  key("Left")
  await waitFor('document.activeElement === document.querySelector(".share-result")')
  key("End")
  await waitFor('document.activeElement === document.querySelector(".share-result:last-child")')
  key("Return")
  await waitFor('document.querySelector(".share-actions button:not(:disabled)")')
  key("Tab")
  await waitFor('document.activeElement.textContent === "Copy GIF file"')
  key("Return")
  await waitFor('document.body.innerText.includes("Copied. Switch")')
  key("k", [process.platform === "darwin" ? "meta" : "control"])
  await waitFor('document.activeElement === document.querySelector(".share-search input")')
  const closed = once(picker, "closed")
  key("Escape")
  await closed
  assert(!library.isDestroyed())
}

async function checkSharing(library: BrowserWindow, photo: string, pick: (file: string) => void) {
  const gif = join(dir, "two-frames.gif")
  const pixels = Buffer.concat([Buffer.alloc(16 * 16 * 3, 0), Buffer.alloc(16 * 16 * 3, 255)])
  await sharp(pixels, { raw: { width: 16, height: 32, pageHeight: 16, channels: 3 } }).gif({ delay: [100, 150] }).toFile(gif)
  pick(gif)
  await library.webContents.executeJavaScript(`window.still.call("pick", { source: "files" })`)
  await library.webContents.executeJavaScript(`(async()=>{
    const api=window.still
    const photos=await api.call("page",{search:"",sort:"new",filter:"photos"})
    const garden=photos.rows.find(row=>row.name==="garden.jpg")
    if (!garden || garden.gifPicker) throw Error("Photo was exposed to the picker by default")
    await api.call("gifPicker",garden.id)
    if (!(await api.call("details",garden.id)).gifPicker) throw Error("Photo picker choice was not saved")
  })()`)

  const gifUrl = "https://upload.wikimedia.org/wikipedia/commons/f/f0/Still_test_animation.gif"
  const fetch = net.fetch.bind(net)
  net.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url)
    if (url.hostname === "commons.wikimedia.org") {
      assert.equal(url.searchParams.get("gsrsearch"), 'hello filemime:"image/gif"')
      return Response.json({ query: { pages: [{ pageid: 101, index: 1, title: "File:Hello.gif", imageinfo: [{
        mime: "image/gif", size: 150, duration: 0.25, url: gifUrl, thumburl: gifUrl
      }] }] } })
    }
    if (url.href === gifUrl) return new Response(new Uint8Array(readFileSync(gif)), { headers: { "Content-Type": "image/gif" } })
    return fetch(input, options)
  }
  session.defaultSession.webRequest.onBeforeRequest({ urls: [gifUrl] }, (_details, reply) => reply({ cancel: true }))
  const clipboardWrites: ClipboardItem[] = []
  const links: string[] = []
  clipboard.write = async items => { clipboardWrites.push(...items) }
  clipboard.writeText = async text => { links.push(text) }
  const opened = new Promise<BrowserWindow>(resolve => app.once("browser-window-created", (_event, window) => resolve(window)))
  await library.webContents.executeJavaScript(`Array.from(document.querySelectorAll("button")).find(button => button.textContent === "GIF picker").click()`)
  const picker = await opened
  if (picker.webContents.isLoadingMainFrame()) await new Promise<void>(resolve => picker.webContents.once("did-finish-load", resolve))
  assert.equal(picker.getContentSize()[1], gifPickerSize.compactHeight)
  await picker.webContents.executeJavaScript(`(async()=>{
    const wait=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,50))}throw Error(document.body.innerText)}
    const btn=name=>Array.from(document.querySelectorAll("button")).find(b=>(b.getAttribute("aria-label") || b.textContent.trim())===name)
    const api=window.still
    await wait(()=>document.querySelector(".share-picker"))
    const input=document.querySelector('input[type="search"]')
    const source=document.querySelector('[aria-label="Image source"]')
    const compactHeight=${gifPickerSize.compactHeight}
    const edit=value=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value)
      input.dispatchEvent(new Event("input",{bubbles:true}))
    }
    const choose=async value=>{
      source.click()
      await wait(()=>document.querySelector('.base-select-popup [data-value="'+value+'"]'))
      document.querySelector('.base-select-popup [data-value="'+value+'"]').click()
    }
    if (document.activeElement !== input || document.querySelector('.share-results, .share-footer')) throw Error("Picker did not open as a focused search bar")
    if ((await api.share("settings", null)).photosAllowed) throw Error("Photos were enabled by default")
    if (await api.share("search", {source:"photos",term:""}).then(()=>true,()=>false)) throw Error("Private photos were searchable")
    edit("hello")
    await wait(()=>!btn("Search").disabled)
    btn("Search").click()
    await wait(()=>btn("Hello") && window.innerHeight > compactHeight)
    btn("Hello").click()
    await wait(()=>btn("Copy GIF file") && !btn("Copy GIF file").disabled)
    btn("Copy GIF file").click()
    await wait(()=>document.body.innerText.includes("Copied. Switch"))
    btn("Copy link").click()
    await wait(()=>document.body.innerText.includes("GIF link copied"))
    edit("")
    await wait(()=>!document.querySelector(".share-results") && window.innerHeight === compactHeight)
    await choose("gifs")
    await wait(()=>btn("two-frames.gif"))
    btn("two-frames.gif").click()
    await wait(()=>btn("Copy GIF file") && !btn("Copy GIF file").disabled)
    btn("Copy GIF file").click()
    await wait(()=>document.body.innerText.includes("Copied. Switch"))
    await choose("photos")
    await wait(()=>btn("Allow picker photos"))
    btn("Allow picker photos").click()
    await wait(()=>btn("garden.jpg"))
    btn("garden.jpg").click()
    await wait(()=>btn("Copy image") && !btn("Copy image").disabled)
    btn("Copy image").click()
    await wait(()=>document.body.innerText.includes("Copied. Switch"))
    document.querySelector('.share-permission input').click()
    await wait(()=>btn("Allow picker photos"))
    if ((await api.share("settings",null)).photosAllowed) throw Error("Photo permission was not revoked")
  })()`)
  const closed = once(picker, "closed")
  picker.close()
  await closed

  assert.deepEqual(links, [gifUrl])
  assert.equal(clipboardWrites.length, 3)
  for (const item of clipboardWrites.slice(0, 2)) {
    const path = fileURLToPath(await (await item.getType("text/uri-list")).text())
    const metadata = await sharp(path, { animated: true }).metadata()
    assert.equal(metadata.pages, 2)
    assert.deepEqual(metadata.delay, [100, 150])
  }
  const image = await clipboardWrites[2].getType("image/png")
  const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata()
  assert.equal(metadata.format, "png")
  assert.equal(metadata.exif, undefined)
  assert((await sharp(photo).metadata()).exif)
}

async function checkPickerShortcut(library: BrowserWindow, open: () => void) {
  library.minimize()
  // Some window managers restore a minimized parent when its picker gains focus.
  // Assert that ShutterFox itself never requests a restore.
  let restoredByApp = false
  const restore = library.restore.bind(library)
  library.restore = () => { restoredByApp = true; restore() }
  let showCalls = 0
  const ready = new Promise<BrowserWindow>(resolve => app.once("browser-window-created", (_event, picker) => {
    const show = picker.show.bind(picker)
    picker.show = () => { showCalls++; show() }
    picker.once("show", () => resolve(picker))
  }))
  open()
  open()
  assert.equal(showCalls, 0, "Shortcut showed the picker before its first paint")
  const picker = await ready
  assert.equal(showCalls, 1)
  assert(!restoredByApp, "Shortcut restored the main window")
  library.restore = restore
  const waitFor = (condition: string) => picker.webContents.executeJavaScript(`(async()=>{
    for (let i=0;i<100;i++) {
      if (${condition}) return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error(document.body.innerText)
  })()`)
  await waitFor('document.querySelector(".share-source .base-select")')
  await picker.webContents.executeJavaScript(`(async()=>{
    document.querySelector(".share-source .base-select").click()
    for(let i=0;i<100 && !document.querySelector('.base-select-popup [data-value="gifs"]');i++) await new Promise(r=>setTimeout(r,50))
    document.querySelector('.base-select-popup [data-value="gifs"]').click()
  })()`)
  await waitFor(`document.querySelector(".share-result") && innerHeight > ${gifPickerSize.compactHeight}`)
  assert.equal(picker.getMinimumSize()[1], picker.getContentSize()[1])
  assert.equal(picker.getMaximumSize()[1], picker.getContentSize()[1])
  open()
  await waitFor(`innerHeight === ${gifPickerSize.compactHeight} && !document.querySelector(".share-results") && document.activeElement === document.querySelector('.share-search input')`)
  assert.equal(showCalls, 1)
  assert.equal(picker.getMinimumSize()[1], gifPickerSize.compactHeight)
  assert.equal(picker.getMaximumSize()[1], gifPickerSize.compactHeight)
  picker.close()
}

run().then(() => app.exit(0), e => { console.error(e); app.exit(1) })
