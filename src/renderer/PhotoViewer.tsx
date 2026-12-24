import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, Heart, Sticker, FolderPlus, Tags, Trash2 } from "lucide-react"
import { MediaPreview } from "./MediaPreview"
import { api, commit, get, more, notify, select, set, useLibrary } from "./store"

export function PhotoViewer() {
  const { rows, next, selection, detail, job, loading } = useLibrary()
  const [moving, setMoving] = useState(false)
  const id = selection.at(-1)
  const index = rows.findIndex(photo => photo.id === id)
  const photo = detail?.id === id ? detail : undefined
  const previous = index > 0
  const following = index >= 0 && (index < rows.length - 1 || !!next)

  async function move(direction: -1 | 1) {
    if (moving || loading || index < 0) return
    setMoving(true)
    try {
      if (direction === 1 && index === get().rows.length - 1 && get().next) await more()
      const target = get().rows[index + direction]
      if (target) select([target.id])
    } finally { setMoving(false) }
  }

  async function favourite() {
    if (!photo) return
    const neighbour = rows[index + 1]?.id ?? rows[index - 1]?.id
    try {
      await commit(api.call("favourite", photo.id), photo.favourite ? "Removed from favourites" : "Added to favourites")
      if (!get().selection.length) {
        if (neighbour && get().rows.some(row => row.id === neighbour)) select([neighbour])
        else if (get().rows.length) select([get().rows[0].id])
        else set({ modal: undefined })
      }
    } catch (error) { notify(error) }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat && event.key.toLowerCase() !== "arrowleft" && event.key.toLowerCase() !== "arrowright") return
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return
      if (event.key === "ArrowLeft" && previous) { event.preventDefault(); void move(-1) }
      else if (event.key === "ArrowRight" && following) { event.preventDefault(); void move(1) }
      else if (!job && photo && event.key.toLowerCase() === "f") {
        event.preventDefault()
        void favourite()
      } else if (!job && photo && event.key.toLowerCase() === "a") { event.preventDefault(); set({ modal: "Add to album" }) }
      else if (!job && photo && event.key.toLowerCase() === "t") { event.preventDefault(); set({ modal: "Edit tags" }) }
      else if (!job && photo && event.key === "Delete") { event.preventDefault(); set({ modal: "Delete photos" }) }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [index, previous, following, moving, loading, job, photo])

  return <div className="photo-viewer">
    <div className="viewer-media">
      <button className="viewer-arrow" aria-label="Previous photo" disabled={!previous || moving || loading} onClick={() => void move(-1)}><ChevronLeft /></button>
      <div className="viewer-image">{photo ? <MediaPreview key={photo.id} item={photo} /> : <p role="status">Loading photo…</p>}</div>
      <button className="viewer-arrow" aria-label="Next photo" disabled={!following || moving || loading} onClick={() => void move(1)}><ChevronRight /></button>
    </div>
    <div className="viewer-actions"><span className="truncate" title={photo?.name}>{photo?.name ?? ""} · {index + 1}{next ? "+" : ""} / {rows.length}{next ? "+" : ""}</span>
      <button className="btn" disabled={!photo || !!job} onClick={() => void favourite()}><Heart size={16} fill={photo?.favourite ? "currentColor" : "none"} />Favourite <kbd>F</kbd></button>
      {photo?.kind === "photo" && <button className="btn" disabled={!!job} onClick={() => void commit(api.call("gifPicker", photo.id), photo.gifPicker ? "Removed from GIF picker" : "Added to GIF picker").catch(notify)}
        aria-pressed={!!photo.gifPicker}><Sticker size={16} />{photo.gifPicker ? "Remove from GIF picker" : "Add to GIF picker"}</button>}
      <button className="btn" disabled={!photo || !!job} onClick={() => set({ modal: "Add to album" })}><FolderPlus size={16} />Add to album <kbd>A</kbd></button>
      <button className="btn" disabled={!photo || !!job} onClick={() => set({ modal: "Edit tags" })}><Tags size={16} />Tags <kbd>T</kbd></button>
      <button className="btn danger" disabled={!photo || !!job} onClick={() => set({ modal: "Delete photos" })}><Trash2 size={16} />Remove <kbd>Del</kbd></button>
    </div>
  </div>
}
