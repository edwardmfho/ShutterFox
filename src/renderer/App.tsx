import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { Album, CircleHelp, Clock, Cloud, Folder, Grid2X2, Heart, Images, List, PawPrint, Plus, Search, Settings, Sticker, Text, Upload, Users, X, type LucideIcon } from "lucide-react"
import { FoxMark } from "./FoxMark"
import { Gallery } from "./Gallery"
import { Inspector } from "./Inspector"
import { Collections } from "./Collections"
import { SelectField } from "./SelectField"
import { LockScreen } from "./PasswordProtection"
import { Help, primaryModifier } from "./Help"
import { useLibrary, api, commit, generateCaptions, navigate, notify, refresh, requireUnlock, search, set, get, showsGallery, type View } from "./store"
import { dropTarget, photoDragType, useFileDrop } from "./drag"
import type { CaptionJob } from "../shared/contracts"
import "./app.css"

const Dialogs = lazy(() => import("./Dialogs").then(module => ({ default: module.Dialogs })))
const SharePicker = lazy(() => import("./SharePicker").then(module => ({ default: module.SharePicker })))

function Sidebar() {
  const { summary: s, view, photoDrag, job } = useLibrary()
  function nav(label: View, Icon: LucideIcon, n?: number) {
    return <button className={"nav " + (view === label ? "active" : "")} onClick={() => navigate(label)}>
      <Icon size={18} /><span>{label}</span>{n !== undefined && <span className="num">{n}</span>}</button>
  }
  return <aside className="sidebar">
    <div className="brand"><img className="brand-logo" src="./shutterfox-wordmark.png" alt="ShutterFox" /><div className="mark"><FoxMark /></div></div>
    <div className="navgroup"><div className="group-label">Library</div>
      {nav("All photos", Images, s.total)}{nav("Recently imported", Clock)}{nav("Favourites", Heart, s.fav)}</div>
    <div className="navgroup"><div className="group-label">Organise</div>
      {nav("People", Users, s.people.length)}{!__OFFLINE__ && nav("Pets", PawPrint, s.pets.length)}{nav("Albums", Album)}
      {photoDrag && !job && <div className="album-drop-list" aria-label="Album drop targets">
        <small>Drop photos on an album</small>
        {s.albums.map(album => <div className="drop-target truncate" key={album.id} title={album.name}
          {...dropTarget(photoDragType, "copy", () => {
            set({ photoDrag: undefined })
            void commit(api.call("membership", { ids: photoDrag, album: album.id, add: true }), "Added to " + album.name).catch(notify)
          })}>{album.name}</div>)}
      </div>}
      {nav("Needs captions", Text, s.empty)}{nav("Folders", Folder)}</div>
    <div className="navgroup"><div className="group-label">Export</div>{nav("Cloud destinations", Cloud)}{nav("Export history", Upload)}</div>
    <div className="sidebar-bottom">
      {__OFFLINE__ && <small>Reduced build · ExifTool and scanning unavailable</small>}
      <button className="settings" onClick={() => void api.share("open", null).catch(notify)}><Sticker size={17} />GIF picker</button>
      <button className="settings" aria-current={view === "Help" ? "page" : undefined} onClick={() => navigate("Help")}><CircleHelp size={17} />Help</button>
      <button className="settings" onClick={() => set({ modal: "Settings" })}><Settings size={17} />Settings</button></div></aside>
}
function Toolbar() {
  const { query, list } = useLibrary()
  const [value, type] = useState(query.search)
  const browseSort = useRef(query.sort)
  useEffect(() => type(query.search), [query.search])
  useEffect(() => {
    const delay = setTimeout(() => {
      if (query.search === value) return
      let sort = query.sort
      if (value.trim() && !query.search.trim()) {
        browseSort.current = sort
        sort = "relevance"
      } else if (!value.trim() && query.search.trim()) {
        sort = browseSort.current
      }
      void search({ ...query, search: value, sort })
    }, 200)
    return () => clearTimeout(delay)
  }, [value, query])
  return <div className="toolrow"><label className="search"><Search size={18} />
    <input aria-label="Search library" type="search" maxLength={256} placeholder={__OFFLINE__ ? "Search captions, people, metadata" : "Search captions, people, pets, metadata"} value={value} onChange={e => type(e.target.value)} /><span className="kbd">{primaryModifier} K</span></label>
    <SelectField className="select" aria-label="Sort photos" value={query.sort} onChange={sort => void search({ ...query, sort: sort as typeof query.sort })}
      options={[...(query.search.trim() ? [{ value: "relevance", label: "Relevance" }] : []),
        { value: "new", label: "Newest first" }, { value: "old", label: "Oldest first" },
        { value: "name", label: "File name" }, { value: "recent", label: "Import date" }]} />
    <SelectField className="select" aria-label="Filter photos" value={query.filter} onChange={filter => void search({ ...query, filter: filter as typeof query.filter })}
      options={[{ value: "all", label: "All media" }, { value: "videos", label: "Videos" }, { value: "gifs", label: "GIFs" },
        { value: "faces", label: "With people" }, ...(!__OFFLINE__ ? [{ value: "pets", label: "With pets" }] : []),
        { value: "captioned", label: "With captions" }, { value: "empty", label: "No caption" }, { value: "fav", label: "Favourites" }]} />
    <div className="seg"><button aria-label="Grid view" className={list ? "" : "active"} onClick={() => set({ list: false })}><Grid2X2 size={16} /></button>
      <button aria-label="List view" className={list ? "active" : ""} onClick={() => set({ list: true })}><List size={16} /></button></div></div>
}
function CaptionProgress({ job }: { job: CaptionJob }) {
  const canPause = job.state === "running"
  const message = job.state === "paused" ? "Caption generation paused" : job.state === "pausing" ? "Pausing caption generation…" : job.message
  return <div className="footbar caption-footbar">
    <div className="caption-progress">
      <div className="caption-progress-label">
        <div className="truncate" role="status">{message}</div>
        {job.total !== undefined && <small>{job.done} of {job.total}</small>}
      </div>
      <progress aria-label="Caption generation progress" max={job.total} value={job.total === undefined ? undefined : job.done} />
    </div>
    <div className="caption-progress-actions">
      <button className="textbtn" onClick={() => void api.call("setCaptionPaused", canPause).catch(notify)}>{canPause ? "Pause" : "Resume"}</button>
      <button className="textbtn" onClick={() => void api.call("cancel", null).catch(notify)}>Cancel</button>
    </div>
  </div>
}

function App() {
  const { view, group, selection, rows, summary, modal, toast, job, next, query, locks, lockTarget } = useLibrary()
  const help = view === "Help"
  const gallery = showsGallery(view, group)
  const allMissing = view === "Needs captions"
  const album = summary.albums.find(album => album.id === query.album)
  const draggingFiles = useFileDrop()
  const dropMessage = draggingFiles ? job ? "Wait for the current task to finish before importing" :
    album ? `Drop files or folders to import into ${album.name}` : "Drop files or folders to import" : undefined
  useEffect(() => {
    void api.call("lockStatus", null).then(status => {
      set({ locks: status })
      if (!status.locked.includes("app:app")) { void refresh().catch(notify); void search({ ...get().query }) }
    }).catch(notify)
    return api.progress(job => set({ job }))
  }, [])
  if (!locks) return <div className="lock-screen">Opening library…</div>
  if (locks.locked.includes("app:app")) return <LockScreen scope={{ kind: "app" }} />
  return <>{lockTarget && <LockScreen key={lockTarget.kind + lockTarget.id} scope={lockTarget} />}<div className="shell"><Sidebar /><main className={help ? "workspace help-workspace" : "workspace"}>
      {help ? <Help /> : <>
      <div className="header"><div className="header-top"><div className="min-w-0">
        <div className="eyebrow">Library › <button onClick={() => navigate(view)}>{view}</button>{group && " ›"}</div>
        <h1 className="truncate" title={group}>{group || view}</h1>
        <div className="subline">{album ? <>{album.count} {album.count === 1 ? "photo" : "photos"}
          <button className="textbtn" disabled={!album.count || !!job} title="Fill all blank captions in this album"
            onClick={() => void generateCaptions({ album: album.id }).catch(notify)}>Caption album</button>
          <button className="textbtn" onClick={() => set({ protectionScope: { kind: "album", id: album.id }, modal: "Password protection" })}>Password</button>
          <button className="textbtn" onClick={() => set({ modal: "Delete album" })}>Delete album</button>
        </> : <>{summary.total} photos in your local library{query.person && <button className="textbtn" onClick={() => requireUnlock({ kind: "person", id: query.person! }, () => set({ person: query.person, modal: "Review faces" }))}>Manage faces</button>}</>}</div></div>
        <div className="head-actions"><button className="btn" disabled={!selection.length || !!job} onClick={() => set({ modal: "Export photos", retry: undefined })}><Upload size={15} />Export</button>
          {gallery && <button className="btn" disabled={!!job || (allMissing ? !summary.empty : !selection.length)}
          onClick={() => void generateCaptions(allMissing ? "missing" : { ids: selection }).catch(notify)}>
          <Text size={15} />{allMissing ? "Fill missing captions" : "Caption selection"}</button>}
          <button className="btn primary" disabled={!!job} onClick={() => set({ modal: album ? "Add photos" : "Import photos" })}>
            <Plus size={16} />{album ? "Add photos" : "Import photos"}</button></div></div>
        {gallery && <Toolbar key={view + group} />}</div>
      {gallery ? <Gallery /> : <Collections />}</>}
      {job?.kind === "caption" ? <CaptionProgress job={job} /> : (job || !help) && <div className="footbar">{job ? <><span className="truncate">{job.kind === "model"
        ? job.message + (job.total ? " · " + Math.floor(job.done / job.total * 100) + "%" : "")
        : `${job.kind} · ${job.done}${job.total ? "/" + job.total : ""} · ${job.message}`}</span>
        <button className="textbtn" onClick={() => api.call("cancel", null)}>Cancel</button></> : <>
        <span>{gallery ? rows.length + (next ? "+" : "") + " photos · " + selection.length + " selected" : "Local library"}</span></>}</div>}
    </main>{!help && <Inspector />}</div>
    {modal ? <Suspense fallback={<div role="status">Opening dialog…</div>}><Dialogs key={modal} dropMessage={dropMessage} /></Suspense> :
      dropMessage && <div className="file-drop-hint" role="status">{dropMessage}</div>}
    {toast && <div role="status" className="toast visible">{toast}<button aria-label="Dismiss" onClick={() => set({ toast: "" })}><X size={14} /></button></div>}</>
}

window.addEventListener("unhandledrejection", e => { e.preventDefault(); notify(e.reason) })
window.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault(); document.querySelector<HTMLInputElement>(".search input, .share-search input")?.focus()
  }
})
createRoot(document.getElementById("root")!).render(window.location.hash === "#share" ?
  <Suspense fallback={<div role="status">Opening GIF picker…</div>}><SharePicker /></Suspense> : <App />)
