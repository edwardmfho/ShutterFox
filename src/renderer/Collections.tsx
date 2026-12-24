import { useEffect, useState } from "react"
import { Users, Folder, Cloud, PawPrint, Plus, ScanFace, Upload, Album } from "lucide-react"
import { api, useLibrary, set, navigate, requireUnlock, thumb, face, notify, refresh, personName } from "./store"
import type { Person, Result } from "../shared/contracts"
import { HiddenFaces } from "./HiddenFaces"
import { personDragType, startDrag } from "./drag"

export function Collections() {
  const { view, summary, revision, job, modal } = useLibrary()
  const [folders, setFolders] = useState<Result["folders"]>()
  const [history, setHistory] = useState<Result["history"]>()
  const [connected, setConnected] = useState<boolean>()
  const [draggedPerson, setDraggedPerson] = useState<Person>()
  const pets = view === "Pets"
  useEffect(() => {
    if (view === "Folders") api.call("folders", null).then(setFolders).catch(notify)
    if (view === "Export history") api.call("history", null).then(setHistory).catch(notify)
  }, [view, revision])
  useEffect(() => {
    if (view !== "Cloud destinations" || modal) return
    let current = true
    setConnected(undefined)
    api.call("driveStatus", null).then(status => { if (current) setConnected(status.connected) }).catch(notify)
    return () => { current = false }
  }, [view, modal])
  async function scan() {
    try { notify(await api.call(pets ? "scanPets" : "scan", null)) } catch (e) { notify(e) } finally { await refresh() }
  }
  async function hidePerson(person: Person) {
    setDraggedPerson(undefined)
    try {
      await api.call("hideGroup", person.id)
      await refresh()
      notify(pets ? `${personName(person)} hidden` : `Faces for ${personName(person)} hidden`)
    } catch (e) { notify(e) }
  }
  if (view === "People" || pets) {
    const groups = pets ? summary.pets : summary.people
    const pending = pets ? summary.pendingPets : summary.pending, hidden = pets ? summary.hiddenPets : summary.hidden
    const item = pets ? "pet photo" : "face"
    const Icon = pets ? PawPrint : Users
    const review = pets ? "Review pet photos" : "Review faces"
    return <div className="view">
      <div className="sectiontop"><h2>{view} in your library</h2>
        {!!pending && <small>{pending} {item}{pending === 1 ? "" : "s"} to review</small>}</div>
      {!__OFFLINE__ && <div className="folder-card gap-3"><small>{pets ?
        "New imports are scanned for cats and dogs on this device." :
        "ShutterFox scans faces on this device during import. Scan existing photos after upgrading or clearing face data."}</small>
        <button disabled={!!job} className="btn primary" onClick={scan}>{pets ? <PawPrint size={16} /> : <ScanFace size={16} />}Scan existing photos</button></div>}
      <div className="people-grid">{groups.map(p => <div className="people-card" key={p.id} draggable={!job}
        onContextMenu={e => { e.preventDefault(); requireUnlock({ kind: "person", id: p.id }, () => set({ person: p.id, modal: pets ? "Review pets" : "Review faces" })) }}
        onDragStart={e => {
          startDrag(e, personDragType, "move")
          setDraggedPerson(p)
        }}
        onDragEnd={() => setDraggedPerson(undefined)}>
        <button onClick={() => requireUnlock({ kind: "person", id: p.id }, () => set({ person: p.id, modal: pets ? "Review pets" : "Review faces" }))}>{p.avatar ? <img className="avatar" src={face(p.avatar, pets)} alt="" draggable={false} /> : <Icon size={56} />}
          <b className="block mt-2">{personName(p)}</b></button>
        {!!p.pending && <small className="suggested-count">{p.pending} {pets ? "to review" : p.pending === 1 ? "suggested face" : "suggested faces"}</small>}
        {!!p.count && <button className="textbtn" onClick={() => navigate(view, personName(p), pets ? { pet: p.id } : { person: p.id })}>{p.count} {p.count === 1 ? "photo" : "photos"}</button>}
        <button className="small-btn" onClick={() => requireUnlock({ kind: "person", id: p.id }, () => set({ person: p.id, modal: pets ? "Review pets" : "Review faces" }))}>{p.pending ? review : pets ? "Manage pet photos" : "Manage faces"}</button>
      </div>)}</div>
      {!groups.length && !hidden && <div className="empty"><Icon /><h3>Oops, no {pets ? "pets" : "people"} here yet</h3>
        <p>{pets ? "Import photos of your cats and dogs to find them here." : "Add a person from Photo details to get started."}</p></div>}
      <HiddenFaces key={view} pets={pets} onDropPerson={draggedPerson && !!draggedPerson.species === pets && !job ? () => { void hidePerson(draggedPerson) } : undefined} />
    </div>
  }
  if (view === "Albums") return <div className="view"><div className="sectiontop"><h2>Your albums</h2>
    <button className="btn" onClick={() => set({ modal: "New album" })}><Plus size={15} />New album</button></div>
    <div className="album-grid">{summary.albums.map(a => <button className="album" key={a.id} onClick={() => navigate(view, a.name, { album: a.id })}
      onContextMenu={e => { e.preventDefault(); set({ protectionScope: { kind: "album", id: a.id }, modal: "Password protection" }) }}>
      <div className="photo">{a.hash ? <img src={thumb(a.hash)} /> : <Folder className="m-4" />}</div><b>{a.name}</b><small>{a.count} photos</small></button>)}</div>
    {!summary.albums.length && <div className="empty"><Album /><h3>Oops, no albums here yet</h3>
      <p>Create an album to collect photos from your library or import them from your device.</p>
      <button className="btn primary" onClick={() => set({ modal: "New album" })}>Create an album</button></div>}</div>
  if (view === "Folders") return <div className="view">{folders?.map(f => <button className="folder-card" key={f.folder} onClick={() => navigate(view, f.folder, { folder: f.folder })}><strong><Folder size={17} />{f.folder}</strong><small>{f.count} photos ›</small></button>)}
    {folders && !folders.length && <div className="empty"><Folder /><h3>Oops, no folders here yet</h3>
      <p>Folders you import will appear here.</p>
      <button className="btn primary" onClick={() => set({ modal: "Import photos" })}>Import photos</button></div>}</div>
  if (view === "Cloud destinations") return <div className="view">
    {connected === undefined ? <div className="empty">Checking cloud destinations…</div> : connected ? <>
      <div className="folder-card flex-wrap gap-3"><strong><Cloud /> Google Drive</strong>
        <button className="btn" onClick={() => set({ modal: "Cloud settings" })}>Manage in Settings</button></div>
      <div className="empty"><p>Select photos and choose Google Drive in Export. Only files you choose are uploaded.</p></div>
    </> : <div className="empty"><Cloud /><h3>No cloud destinations configured</h3>
      <p>Connect Google Drive to export photos to the cloud.</p>
      <button className="btn primary" onClick={() => set({ modal: "Cloud settings" })}>Configure in Settings</button></div>}</div>
  return <div className="view">{history?.map(h => <div className="folder-card gap-2 flex-wrap" key={h.id}>
    <div><strong>{h.name}</strong><small>{new Date(h.created).toLocaleString()} · {h.format.toUpperCase()} · {h.status}</small></div>
    {h.status !== "Completed" && <button className="btn" onClick={() => set({ modal: "Export photos", retry: { ids: [h.photo], format: h.format as "copy", strip: !!h.strip, folder: h.format === "drive" ? h.destination : undefined } })}>Retry</button>}</div>)}
    {history && !history.length && <div className="empty"><Upload /><h3>Oops, nothing exported yet</h3>
      <p>Choose some photos and hit Export to get started. Your exports will show up here.</p>
      <button className="btn primary" onClick={() => navigate("All photos")}>Browse photos</button></div>}</div>
}
