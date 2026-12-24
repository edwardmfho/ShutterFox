import { useEffect, useState } from "react"
import { Search } from "lucide-react"
import { CheckboxField } from "./CheckboxField"
import type { Result, Summary } from "../shared/contracts"
import { addPhotosToAlbum, api, notify, set, thumb, useLibrary } from "./store"

const selectionLimit = 10000

function PhotoChoices({ album, search, selected, toggle, disabled }: {
  album: number, search: string, selected: Set<number>, toggle: (id: number) => void, disabled: boolean
}) {
  const [page, setPage] = useState<Result["page"]>()
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const query = { search, sort: search ? "relevance" : "new", filter: "all", excludeAlbum: album } as const

  useEffect(() => {
    let current = true
    const delay = window.setTimeout(() => {
      api.call("page", query).then(result => {
        if (current) setPage(result)
      }).catch(error => {
        if (current) { setFailed(true); notify(error) }
      })
    }, search ? 200 : 0)
    return () => { current = false; window.clearTimeout(delay) }
  }, [album, search])

  async function loadMore() {
    if (!page?.next || loadingMore) return
    setLoadingMore(true)
    try {
      const next = await api.call("page", { ...query, after: page.next })
      setPage({ rows: [...page.rows, ...next.rows], next: next.next })
    } catch (error) { notify(error) }
    finally { setLoadingMore(false) }
  }

  if (failed) return <p>Couldn’t load photos.</p>
  if (!page) return <p role="status">Loading photos…</p>
  if (!page.rows.length) return <p>{search ? "No matching photos available to add." : "No photos available to add from your library."}</p>
  return <div className="album-photo-choices" aria-label="Available photos">
    <div className="album-photo-grid">{page.rows.map(photo => <label className="album-photo-choice" key={photo.id} title={photo.name}>
      <CheckboxField checked={selected.has(photo.id)} disabled={disabled || (!selected.has(photo.id) && selected.size >= selectionLimit)}
        onChange={() => toggle(photo.id)} />
      <img src={thumb(photo.hash)} alt="" loading="lazy" />
      <span className="truncate">{photo.name}</span>
    </label>)}</div>
    {page.next && <button className="btn" disabled={disabled || loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading photos…" : "Load more photos"}</button>}
  </div>
}

export function AlbumPhotoPicker({ album }: { album: Summary["albums"][number] }) {
  const { job, revision } = useLibrary()
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState(new Set<number>())
  const [saving, setSaving] = useState(false)
  const term = search.trim()

  function toggle(id: number) {
    setSelected(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else if (next.size < selectionLimit) next.add(id)
      return next
    })
  }

  async function addSelected() {
    setSaving(true)
    try { await addPhotosToAlbum(album, [...selected]) }
    catch (error) { notify(error) }
    finally { setSaving(false) }
  }

  return <>
    <label className="search"><Search size={18} />
      <input type="search" aria-label="Search all photos" placeholder="Search all photos" maxLength={256} value={search}
        onChange={event => setSearch(event.target.value)} /></label>
    <PhotoChoices key={`${album.id}:${revision}:${term}`} album={album.id} search={term} selected={selected} toggle={toggle} disabled={saving} />
    <div className="modal-actions">
      <button className="btn" disabled={saving} onClick={() => set({ modal: "Add photos" })}>Back</button>
      <button className="btn primary" disabled={!selected.size || saving || !!job} onClick={() => void addSelected()}>
        {selected.size ? `Add ${selected.size} ${selected.size === 1 ? "photo" : "photos"}` : "Add selected photos"}
      </button>
    </div>
  </>
}
