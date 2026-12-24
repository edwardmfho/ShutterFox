import { useEffect, useState } from "react"
import type { Input, Person, Result } from "../shared/contracts"
import { api, face, notify, personName, refresh, thumb, useLibrary } from "./store"
import { dropTarget, faceDragType, startDrag } from "./drag"
import { CheckboxField } from "./CheckboxField"
import { SelectField } from "./SelectField"

export function GroupFaces({ group }: { group: Person }) {
  const { summary, revision, job } = useLibrary()
  const [page, setPage] = useState<Result["groupFaces"]>()
  const [selected, setSelected] = useState<number[]>([])
  const [dragged, setDragged] = useState<number[]>([])
  const [destination, setDestination] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const id = group.id
  const pets = !!group.species
  const items = pets ? "pet photos" : "faces"
  const itemLabel = pets ? "Pet photos" : "Faces"

  useEffect(() => {
    let current = true
    setError(false)
    api.call("groupFaces", { group: id }).then(result => {
      if (current) setPage(result)
    }).catch(e => {
      if (current) { setError(true); notify(e) }
    })
    return () => { current = false }
  }, [id, revision])

  async function loadMore() {
    if (!page?.next) return
    setBusy(true)
    try {
      const next = await api.call("groupFaces", { group: id, after: page.next })
      setPage({ faces: page.faces.concat(next.faces), next: next.next })
    } catch (e) { notify(e) }
    finally { setBusy(false) }
  }

  async function edit(to: Input<"moveFaces">["to"] | "all", message: string, faces = selected) {
    setBusy(true)
    try {
      if (to === "all") await api.call("confirmGroup", id)
      else await api.call("moveFaces", { group: id, faces, to })
      setSelected([])
      setDestination("")
      setPage(undefined)
      await refresh()
      notify(message)
    } catch (e) { notify(e) }
    finally { setBusy(false) }
  }

  const blocked = busy || !!job
  const otherGroups = (pets ? summary.pets : summary.people).filter(p => p.id !== id && p.species === group.species)
  const pendingSelected = page?.faces.some(f => f.pending && selected.includes(f.id))
  function dropOn(to: number | "new" | "hidden", name: string) {
    return <div className="drop-target truncate" title={name} key={to}
      {...dropTarget(faceDragType, "move", () => {
        setDragged([])
        void edit(to, to === "hidden" ? `${itemLabel} hidden` : `${itemLabel} moved to ${name}`, dragged)
      })}>{name}</div>
  }
  return <>
    <div className="face-group-heading">
      {group.avatar && <img className="avatar" src={face(group.avatar, pets)} alt="" />}
      <div>
        <p>{group.count} confirmed {group.count === 1 ? "photo" : "photos"} · {group.pending} {pets ? "to review" : group.pending === 1 ? "suggested face" : "suggested faces"}</p>
        {!pets && <p>Hide background faces to move them out of review. Restore them from Hidden faces in People.</p>}
      </div>
      {!!group.pending && <button className="btn primary" disabled={blocked} onClick={() => edit("all", "Group confirmed")}>Confirm all {group.pending} suggestions</button>}
    </div>
    {error && <p>Couldn’t load {items}.</p>}
    {!page && !error && <p>Loading {items}…</p>}
    {!!page?.faces.length && <div className="face-group-grid">{page.faces.map(f => <label className="face-choice" key={f.id}
      draggable={!blocked}
      onDragStart={e => {
        startDrag(e, faceDragType, "move")
        setDragged(selected.includes(f.id) ? selected : [f.id])
      }}
      onDragEnd={() => setDragged([])}>
      <CheckboxField checked={selected.includes(f.id)} disabled={blocked}
        onChange={checked => setSelected(checked ? [...selected, f.id] : selected.filter(id => id !== f.id))} />
      <img src={f.crop ? face(f.crop, pets) : thumb(f.hash)} alt="" loading="lazy" draggable={false} />
      <span className="truncate" title={f.name}>{f.name}</span>
      <small>{f.pending ? "Suggested" : "Confirmed"}</small>
    </label>)}</div>}
    {page?.next && <button className="btn" disabled={busy} onClick={loadMore}>Load more {items}</button>}
    <div className="face-group-actions">
      {!!dragged.length && !blocked && <div className="face-drop-list" aria-label={pets ? "Pet drop targets" : "Face drop targets"}>
        <small>Drop {items} on a group</small>
        {dropOn("hidden", pets ? "Hidden pet photos" : "Hidden faces")}{dropOn("new", "New group")}
        {otherGroups.map(p => dropOn(p.id, personName(p)))}
      </div>}
      <span aria-live="polite">{selected.length} selected</span>
      <SelectField aria-label={`Move ${items} to`} value={destination} disabled={blocked || !selected.length} onChange={setDestination}
        options={[{ value: "", label: "Choose a group…" }, { value: "new", label: "New group" },
          ...otherGroups.map(p => ({ value: String(p.id), label: personName(p) }))]} />
      <button className="btn primary" disabled={blocked || !selected.length || !destination}
        onClick={() => edit(destination === "new" ? "new" : Number(destination), `Selected ${items} moved`)}>Move selected</button>
      <button className="btn" disabled={blocked || !pendingSelected} onClick={() => edit(id, `Selected ${items} confirmed`)}>Confirm selected</button>
      <button className="btn" disabled={blocked || !selected.length} onClick={() => edit("hidden", `Selected ${items} hidden`)}>Hide selected</button>
      <button className="textbtn" disabled={blocked || !selected.length} onClick={() => edit(null, `Selected ${items} discarded`)}>Discard selected</button>
    </div>
  </>
}
