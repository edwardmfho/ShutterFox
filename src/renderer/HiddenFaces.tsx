import { useEffect, useState } from "react"
import { EyeOff } from "lucide-react"
import type { Result } from "../shared/contracts"
import { api, face, notify, refresh, thumb, useLibrary } from "./store"
import { dropTarget, personDragType } from "./drag"

function HiddenFaceList({ pets }: { pets: boolean }) {
  const job = useLibrary(state => state.job)
  const [page, setPage] = useState<Result["hiddenFaces"]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const items = pets ? "pet photos" : "faces"

  useEffect(() => {
    let current = true
    api.call("hiddenFaces", { pets }).then(result => {
      if (current) setPage(result)
    }).catch(e => {
      if (current) { setError(true); notify(e) }
    })
    return () => { current = false }
  }, [pets])

  async function loadMore() {
    if (!page?.next) return
    setBusy(true)
    try {
      const next = await api.call("hiddenFaces", { after: page.next, pets })
      setPage({ faces: page.faces.concat(next.faces), next: next.next })
    } catch (e) { notify(e) }
    finally { setBusy(false) }
  }

  async function restore(id: number) {
    setBusy(true)
    try {
      await api.call("restoreFace", id)
      await refresh()
      notify(pets ? "Pet photo restored" : "Face restored")
    } catch (e) { notify(e) }
    finally { setBusy(false) }
  }

  if (error) return <p>Couldn’t load hidden {items}.</p>
  if (!page) return <p>Loading hidden {items}…</p>
  if (!page.faces.length) return <p>{pets ? "Drag a pet group here or hide individual photos during review." : "Drag a person here to hide all their faces, or hide individual faces from face review."}</p>
  return <>
    <div className="face-group-grid">{page.faces.map(f => <div className="face-choice" key={f.id}>
      <img src={f.crop ? face(f.crop, pets) : thumb(f.hash)} alt="" loading="lazy" />
      <span className="truncate" title={f.name}>{f.name}</span>
      <button className="small-btn" aria-label={pets ? `Restore pet photo ${f.name}` : `Restore face in ${f.name}`} disabled={busy || !!job}
        onClick={() => restore(f.id)}>Restore</button>
    </div>)}</div>
    {page.next && <button className="btn mt-3" disabled={busy} onClick={loadMore}>Load more hidden {items}</button>}
  </>
}

export function HiddenFaces({ pets, onDropPerson }: { pets: boolean, onDropPerson?: () => void }) {
  const hidden = useLibrary(state => pets ? state.summary.hiddenPets : state.summary.hidden)
  const revision = useLibrary(state => state.revision)
  const [expanded, setExpanded] = useState(false)
  return <section className="hidden-faces" aria-labelledby="hidden-faces-heading"
    data-person-drop={onDropPerson ? expanded ? "expanded" : "collapsed" : undefined}
    {...(onDropPerson && dropTarget(personDragType, "move", onDropPerson))}>
    <h2 id="hidden-faces-heading">
      <button className="folder-card" aria-expanded={expanded} aria-controls="hidden-faces-list"
        onClick={() => setExpanded(!expanded)}>
        <strong><EyeOff size={17} aria-hidden="true" />{pets ? "Hidden pet photos" : "Hidden faces"}</strong>
        <small>{onDropPerson ? pets ? "Drop pet here" : "Drop person here" :
          `${hidden} ${pets ? hidden === 1 ? "photo" : "photos" : hidden === 1 ? "face" : "faces"}`}</small>
      </button>
    </h2>
    <div id="hidden-faces-list" hidden={!expanded}>
      {expanded && <HiddenFaceList key={revision} pets={pets} />}
    </div>
  </section>
}
