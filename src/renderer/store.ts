import { create } from "zustand"
import { lockKey, type LockScope, type LockStatus, type Query, type Photo, type Details, type Summary, type Job, type Change, type Input } from "../shared/contracts"

export type Modal = "Import photos" | "Sync from iPhone" | "Export photos" | "Add to album" | "Move to album" | "Add photos" | "Choose from All photos" | "New album" | "Add person" | "Photo metadata" | "Settings" | "Cloud settings" | "Review faces" | "Review pets" | "Preview" | "Edit tags" | "Delete photos" | "Clear people" | "Clear pets" | "Delete album" | "Password protection"
export const initial: Query = { sort: "new", filter: "all", search: "" }
export type View = "All photos" | "Recently imported" | "Favourites" | "Needs captions" | "Folders" | "People" | "Pets" | "Albums" | "Cloud destinations" | "Export history" | "Help"
type State = {
  view: View, group?: string, query: Query, rows: Photo[], next?: Query["after"], loading: boolean, list: boolean,
  selection: number[], detail?: Details, summary: Summary, modal?: Modal, toast: string, job: Job | null,
  person?: number, revision: number, retry?: Input<"export">, photoDrag?: number[], locks?: LockStatus, lockTarget?: LockScope, protectionScope?: LockScope,
  settingsSection?: "captions"
}
export const useLibrary = create<State>(() => ({
  view: "All photos", query: initial, rows: [], loading: true, list: false, selection: [], toast: "", job: null, revision: 0,
  summary: { total: 0, fav: 0, empty: 0, albums: [], people: [], pending: 0, hidden: 0, pets: [], pendingPets: 0, hiddenPets: 0 }
}))
export const { setState: set, getState: get } = useLibrary
export const api = window.still
let timer: number
export function notify(message: unknown) {
  clearTimeout(timer)
  set({ toast: String(message).replace(/^Error: Error invoking remote method 'still': Error: /, "") })
  timer = window.setTimeout(() => set({ toast: "" }), 6500)
}
export async function refresh() {
  const summary = await api.call("summary", null)
  set({ summary, revision: get().revision + 1 })
}
export function select(selection: number[]) {
  set({ selection, detail: undefined })
  if (selection.length) void api.call("details", selection.at(-1)!).then(detail => {
    if (get().selection === selection) set({ detail })
  }).catch(notify)
}
async function loadDetails(id: number) {
  const detail = await api.call("details", id)
  if (get().selection.at(-1) === id) set({ detail })
  const { query, rows, selection } = get()
  if (query.search.trim()) return
  const visible = !((query.favourites || query.filter === "fav") && !detail.favourite ||
    (query.empty || query.filter === "empty") && detail.caption ||
    query.filter === "captioned" && !detail.caption || query.filter === "faces" && !detail.faces || query.filter === "pets" && !detail.petCount ||
    query.album && !detail.albums.includes(query.album) || query.person && !detail.labels.some(f => f.person === query.person) ||
    query.pet && !detail.pets.some(p => p.person === query.pet))
  const updated = visible ? rows.map(p => p.id === id ? { ...p, favourite: detail.favourite, gifPicker: detail.gifPicker, caption: detail.caption.slice(0, 128), faces: detail.faces, petCount: detail.petCount } : p) : rows.filter(p => p.id !== id)
  set({ rows: updated })
  if (!visible && selection.includes(id)) select(selection.filter(n => n !== id))
}
export async function more() {
  const { loading, next, query } = get()
  if (!next || loading) return
  set({ loading: true })
  try {
    const page = await api.call("page", { ...query, after: next })
    if (get().query === query) set({ rows: get().rows.concat(page.rows), next: page.next })
  } catch (e) { notify(e); set({ next: undefined }) }
  finally { if (get().query === query) set({ loading: false }) }
}
export async function search(query: Query) {
  set({ query, loading: true, rows: [], next: undefined, selection: [], detail: undefined })
  try {
    const page = await api.call("page", query)
    if (get().query !== query) return
    set({ rows: page.rows, next: page.next })
    if (page.rows.length) select([page.rows[0].id])
  } catch (e) { notify(e) }
  finally { if (get().query === query) set({ loading: false }) }
}
export function showsGallery(view: View, group?: string) {
  return !!group || ["All photos", "Favourites", "Needs captions", "Recently imported"].includes(view)
}
let afterUnlock: (() => void) | undefined
export function requireUnlock(scope: LockScope, next: () => void) {
  if (get().locks?.locked.includes(lockKey(scope))) {
    afterUnlock = next
    set({ lockTarget: scope })
  } else next()
}
export async function unlockTarget(password: string) {
  const scope = get().lockTarget!
  await api.call("unlock", { scope, password })
  set({ locks: await api.call("lockStatus", null), lockTarget: undefined })
  const next = afterUnlock
  afterUnlock = undefined
  next?.()
  await refresh()
}
export function navigate(view: View, group?: string, args: Partial<Query> = {}) {
  const scope: LockScope | undefined = args.album ? { kind: "album", id: args.album } : args.person ? { kind: "person", id: args.person } : undefined
  if (scope && get().locks?.locked.includes(lockKey(scope))) {
    requireUnlock(scope, () => navigate(view, group, args))
    return
  }
  set({ view, group, modal: undefined })
  if (showsGallery(view, group)) {
    void search({ ...initial, sort: view === "Recently imported" ? "recent" : "new", favourites: view === "Favourites", empty: view === "Needs captions", ...args })
  } else set({ query: { ...initial }, selection: [], detail: undefined, rows: [], next: undefined, loading: false })
}
async function reloadGallery(updateSelection = false) {
  if (get().loading) await new Promise<void>(resolve => {
    const unsubscribe = useLibrary.subscribe(state => {
      if (!state.loading) { unsubscribe(); resolve() }
    })
  })
  const { view, group, query, rows } = get()
  if (!showsGallery(view, group)) return
  set({ loading: true })
  try {
    let page = await api.call("page", query)
    const updated = page.rows
    while (page.next && updated.length < rows.length && get().query === query) {
      page = await api.call("page", { ...query, after: page.next })
      updated.push(...page.rows)
    }
    if (get().query !== query) return
    set({ rows: updated, next: page.next })
    const { selection, modal } = get()
    if (updateSelection && selection.length) {
      const visible = new Set(updated.map(photo => photo.id))
      const remaining = selection.filter(id => visible.has(id))
      if (remaining.length !== selection.length) select(remaining)
      else await loadDetails(selection.at(-1)!)
    } else if (!selection.length && updated.length && !modal) select([updated[0].id])
  } finally {
    if (get().query === query) set({ loading: false })
  }
}
const captionsAdded = (count: number) => `${count} ${count === 1 ? "caption" : "captions"} added`
const missingIdentities = (result: { unclassified?: { faces: number, pets: number } }) => {
  const { faces = 0, pets = 0 } = result.unclassified ?? {}
  if (!faces && !pets) return ""
  return `Warning: ${[faces && `${faces} unclassified face${faces === 1 ? "" : "s"}`, pets && `${pets} unclassified pet${pets === 1 ? "" : "s"}`].filter(Boolean).join(" and ")}. Captions may lack their identities; review People or Pets.`
}
export async function generateCaptions(input: Input<"generateCaptions">) {
  const result = await api.call("generateCaptions", input)
  if (result.needsSetup) set({ modal: "Settings", settingsSection: "captions" })
  if (result.saved) {
    await refresh()
    await reloadGallery(true)
  }
  const count = input !== "missing" && "ids" in input
    ? `${result.saved} ${result.saved === 1 ? "caption" : "captions"} generated` : captionsAdded(result.saved)
  const failed = result.failed ? ` · ${result.failed} failed` : ""
  const issue = result.issue ? ` · ${result.issue}` : ""
  const warning = missingIdentities(result)
  if (result.cancelled) notify(`Stopped · ${count}${failed}${warning ? ` · ${warning}` : ""}`)
  else if (result.saved || result.failed) notify(count + failed + issue + (warning ? ` · ${warning}` : ""))
  else if (result.issue) notify(result.issue)
  else notify(input !== "missing" && "ids" in input ? "No selected photos available" : "No photos need captions")
}
export async function imported(p: Promise<Change | null>, source: "picker" | "drop", album?: Summary["albums"][number]) {
  if (source === "picker" || get().modal === "Import photos") set({ modal: undefined })
  const result = await p
  if (!result) return
  await refresh()
  if (result.added || result.addedToAlbum) {
    if (album || source === "drop") await reloadGallery()
    else navigate("All photos")
  }
  const faces = result.facesFound === undefined ? "" : ` · ${result.facesFound} ${result.facesFound === 1 ? "face" : "faces"} found`
  const pets = result.petsFound === undefined ? "" : ` · ${result.petsFound} ${result.petsFound === 1 ? "pet" : "pets"} found`
  const petIssue = result.petScanIssue ? ` · Pet scan incomplete. ${result.petScanIssue}. Retry from Pets.` : ""
  const destination = album && result.addedToAlbum !== undefined ? `${result.addedToAlbum} added to ${album.name} · ` : ""
  const captions = result.captions
  const captionStatus = [
    captions?.saved ? captionsAdded(captions.saved) : "",
    captions?.failed ? `${captions.failed} ${captions.failed === 1 ? "caption" : "captions"} failed` : "",
    captions?.cancelled ? "Captioning stopped" : "",
    captions?.issue ? `Captioning incomplete. ${captions.issue}` : "",
    captions ? missingIdentities(captions) : ""
  ].filter(Boolean).map(message => ` · ${message}`).join("")
  notify(`${destination}${result.added} imported${faces}${pets} · ${result.duplicates} duplicates · ${result.errors} errors ${result.issue}${petIssue}${captionStatus}`)
}
export async function addPhotosToAlbum(album: Summary["albums"][number], ids: number[]) {
  await api.call("membership", { ids, album: album.id, add: true })
  if (get().query.album === album.id && get().modal === "Choose from All photos") set({ modal: undefined })
  await refresh()
  await reloadGallery()
  notify("Added to " + album.name)
}
export async function commit(action: Promise<unknown>, message: string) {
  const id = get().selection.at(-1)
  const modal = get().modal
  await action
  await refresh()
  if (get().query.search.trim()) await reloadGallery(true)
  else if (id) await loadDetails(id)
  if (modal !== "Preview" && get().modal === modal) set({ modal: undefined })
  notify(message)
}
export const thumb = (hash: string) => "still://thumbs/" + hash + ".jpg"
export const media = (hash: string) => "still://media/" + hash
export function durationLabel(seconds: number) {
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  return (hours ? hours + ":" + String(minutes).padStart(2, "0") : String(minutes)) + ":" + String(total % 60).padStart(2, "0")
}
export const face = (hash: string, pet = false) => `still://${pet ? "pets" : "faces"}/${hash}.jpg`
export const personName = (person: Summary["people"][number]) => person.name || `Unnamed ${person.species || "group"} ${person.id}`
const formatter = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" })
export const date = (t: number) => formatter.format(t)
export const size = (n: number) => n < 1048576 ? Math.ceil(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB"
