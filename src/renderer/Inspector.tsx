import { useState } from "react"
import { CircleAlert, Heart, Sticker, Upload, Image, X } from "lucide-react"
import { useLibrary, set, select, api, commit, generateCaptions, notify, requireUnlock, thumb, face, date, size, durationLabel } from "./store"
import type { Details } from "../shared/contracts"
const drafts = new Map<number, string>()
function Caption({ p }: { p: Details }) {
  const job = useLibrary(state => state.job)
  const [value, edit] = useState(drafts.get(p.id) ?? p.caption)
  const unsaved = value !== p.caption
  const { faces, pets } = p.unclassified
  const unnamed = [faces && `${faces} ${faces === 1 ? "face" : "faces"}`, pets && `${pets} ${pets === 1 ? "pet" : "pets"}`].filter(Boolean).join(" and ")
  const review = faces && pets ? "People and Pets" : faces ? "People" : "Pets"
  async function save() {
    await commit(api.call("caption", { id: p.id, caption: value }), "Caption saved locally")
    if (drafts.get(p.id) === value) drafts.delete(p.id)
  }
  return <><div className="fieldhead"><h3>Caption</h3><div className="caption-actions">
    <button disabled={!!job || unsaved} onClick={() => void generateCaptions({ ids: [p.id] }).catch(notify)}>Generate caption</button>
    {(p.caption || unsaved) && <button disabled={!unsaved} onClick={save}>Save caption</button>}</div></div>
    {!!(faces || pets) && <div className="caption-warning" role="status">
      <CircleAlert size={16} aria-hidden="true" />
      <div><strong>{unnamed} {faces + pets === 1 ? "needs a name" : "need names"}</strong>
        <p>Confirm and name them in {review} before generating a caption so their identities can be included.</p></div>
    </div>}
    <textarea aria-label="Caption" maxLength={8192} className="caption" value={value} placeholder="Write a caption…" onChange={e => { edit(e.target.value); drafts.set(p.id, e.target.value) }}
      onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save() }} />
    <div className="fieldnote"><span>{unsaved ? "Unsaved · Ctrl / ⌘ + Enter" : p.kind === "photo" ? "Searchable in your library" : "Caption generation uses the preview frame"}</span><span>{value.length} characters</span></div></>
}
function tags(p: Details) {
  const t = p.tags
  return {
    [t.DateTimeOriginal || t.CreateDate ? "Date taken" : "File date"]: date(p.taken), Camera: t.Model, Lens: t.LensModel,
    Aperture: t.FNumber ? "ƒ/" + t.FNumber : t.Aperture, "Focal length": t.FocalLength,
    "Shutter speed": t.ExposureTime ?? t.ShutterSpeed, ISO: t.ISO, Dimensions: p.width + " × " + p.height,
    GPS: t.GPSLatitude != null && t.GPSLongitude != null ? t.GPSLatitude + ", " + t.GPSLongitude : undefined
  }
}
export function Inspector() {
  const { detail: p, selection, summary } = useLibrary()
  return <aside className="inspector">
    <div className="inspector-head"><span>{p?.kind === "video" ? "Video details" : p?.kind === "gif" ? "GIF details" : "Photo details"}</span>
      {p && <span className="inspector-head-actions">
        {p.kind === "photo" && <button className="iconbtn" aria-label={p.gifPicker ? "Remove from GIF picker" : "Add to GIF picker"}
          title={p.gifPicker ? "Remove from GIF picker" : "Add to GIF picker"}
          onClick={() => void commit(api.call("gifPicker", p.id), p.gifPicker ? "Removed from GIF picker" : "Added to GIF picker").catch(notify)}>
          <Sticker size={17} fill={p.gifPicker ? "var(--accent-soft)" : "none"} /></button>}
        <button className="iconbtn" aria-label={p.favourite ? "Remove favourite" : "Add favourite"} onClick={() => void commit(api.call("favourite", p.id), p.favourite ? "Removed from favourites" : "Added to favourites").catch(notify)}>
          <Heart size={17} fill={p.favourite ? "var(--accent)" : "none"} /></button></span>}</div>
    {p ? <><div className="inspector-content">
      <button className="detail-photo" aria-label="Preview" onClick={() => { select([p.id]); set({ modal: "Preview" }) }}><img src={thumb(p.hash)} alt={p.name} /></button>
      <div className="preview-info"><div className="filename" title={p.path}>{p.name}</div>
        <div className="filemeta"><span>{p.width} × {p.height}</span><span>{size(p.bytes)}</span><span>{p.name.split(".").pop()?.toUpperCase()}</span>
          {p.duration !== null && <span>{durationLabel(p.duration)}</span>}</div></div>
      <div className="rule" /><Caption key={p.id + ":" + p.caption} p={p} />
      <div className="rule" /><div className="fieldhead"><h3>People</h3><button onClick={() => set({ modal: "Add person" })}>+ Add person</button></div>
      <div className="personlist">{p.labels.map(f => <span key={f.id} className="person-chip">
        {f.crop && <img className="avatar" src={face(f.crop)} />}<button onClick={() => requireUnlock({ kind: "person", id: f.person! }, () => set({ modal: "Review faces", person: f.person! }))}>{f.name || "Unnamed"}</button>
        <button aria-label="Remove person" onClick={() => commit(api.call("assign", { face: f.id, person: null }), "Label removed")}><X size={12} /></button>
        {f.crop && <button title="Move this face to a separate group" onClick={() => commit(api.call("assign", { face: f.id, person: "new" }), "New group created")}>Split</button>}</span>)}
        {!p.labels.length && <small>No people tagged</small>}</div>
      {!!p.pets.length && <><div className="rule" /><div className="fieldhead"><h3>Pets</h3></div>
        <div className="personlist">{p.pets.map(pet => <span key={pet.id} className="person-chip">
          {pet.crop && <img className="avatar" src={face(pet.crop, true)} alt="" />}
          <button onClick={() => requireUnlock({ kind: "person", id: pet.person! }, () => set({ modal: "Review pets", person: pet.person! }))}>{pet.name || `Unnamed ${pet.species}`}</button>
          <button aria-label="Remove pet label" onClick={() => commit(api.call("assign", { face: pet.id, person: null }), "Pet label removed")}><X size={12} /></button>
          <button title="Move this pet to a separate group" onClick={() => commit(api.call("assign", { face: pet.id, person: "new" }), "New pet group created")}>Split</button>
        </span>)}</div></>}
      <div className="rule" /><div className="fieldhead"><h3>Albums</h3><button onClick={() => set({ modal: "Add to album" })}>+ Add {selection.length > 1 ? selection.length : "photo"}</button></div>
      {summary.albums.filter(a => p.albums.includes(a.id)).map(a => <button className="small-btn" key={a.id} onClick={() => commit(api.call("membership", { ids: [p.id], album: a.id, add: false }), "Removed from album")}>{a.name} ×</button>)}
      <div className="rule" /><div className="fieldhead"><h3>EXIF metadata</h3><button onClick={() => set({ modal: "Photo metadata" })}>View all</button></div>
      {Object.entries(tags(p)).map(([key, v]) => <div className="detail-line" key={key}><span>{key}</span><span>{String(v ?? "—")}</span></div>)}
    </div><div className="inspector-foot"><button className="btn primary" onClick={() => set({ modal: "Export photos", retry: undefined })}><Upload size={16} />Export {selection.length > 1 ? selection.length + " files" : p.kind === "gif" ? "GIF" : p.kind}</button><small>Original files stay unchanged</small></div></> :
      <div className="empty m-4"><Image size={26} /><p>Select a file to see its details.</p></div>}</aside>
}
