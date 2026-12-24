import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Menu } from "@base-ui/react/menu"
import { useVirtualizer } from "@tanstack/react-virtual"
import { Check, Heart, Images, Play, Users } from "lucide-react"
import { api, commit, generateCaptions, notify, refresh, search, useLibrary, select, set, thumb, more, date, size, durationLabel } from "./store"
import { photoDragType, startDrag } from "./drag"
import type { Photo } from "../shared/contracts"

export function Gallery() {
  const { rows, selection, query, list, loading, next, summary, job } = useLibrary()
  const ref = useRef<HTMLDivElement>(null)
  const [width, resize] = useState(600)
  const [menu, openMenu] = useState<{ x: number, y: number, photo: Photo, ids: number[] }>()
  useEffect(() => {
    if (!menu) return
    const close = () => openMenu(undefined)
    window.addEventListener("resize", close)
    ref.current?.addEventListener("scroll", close)
    return () => {
      window.removeEventListener("resize", close)
      ref.current?.removeEventListener("scroll", close)
    }
  }, [menu])
  useLayoutEffect(() => {
    const obs = new ResizeObserver(([r]) => resize(r.contentRect.width))
    obs.observe(ref.current!)
    return () => obs.disconnect()
  }, [])
  useLayoutEffect(() => { ref.current!.scrollTop = 0 }, [query])
  const columns = list ? 1 : Math.min(6, Math.max(2, Math.floor((width + 14) / 202)))
  const height = list ? 85 : Math.ceil(((width - 14 * (columns - 1)) / columns - 10) / 1.45) + 65
  const lines = useMemo(() => {
    const result: { heading?: string, items: Photo[] }[] = []
    let last = ""
    for (const p of rows) {
      const label = query.sort === "relevance" ? "" : query.sort === "name" ? "By file name" : date(query.sort === "recent" ? p.imported : p.taken)
      if (!result.length || label !== last || result.at(-1)!.items.length === columns) {
        result.push({ heading: label !== last ? label : undefined, items: [] })
        last = label
      }
      result.at(-1)!.items.push(p)
    }
    return result
  }, [rows, columns, query])
  const virtual = useVirtualizer({
    count: lines.length, getScrollElement: () => ref.current,
    estimateSize: (index: number) => height + (lines[index].heading ? 36 : 0), overscan: 4
  })
  useLayoutEffect(() => { virtual.measure() }, [height, columns, query, lines.length])
  const visible = virtual.getVirtualItems()
  const end = visible.at(-1)?.index ?? 0
  useEffect(() => { if (!loading && next && end >= lines.length - 6) void more() }, [loading, next, end, lines.length])
  const emptyAlbum = summary.albums.some(album => album.id === query.album && !album.count)
  const action = (run: () => void) => { openMenu(undefined); run() }
  return <div className="view" ref={ref} aria-label="Photo gallery">
    {!rows.length && !loading ? <div className="empty"><Images size={32} />
      <h3>{emptyAlbum ? "This album is empty" : summary.total ? "No matching photos" : "Your library starts here"}</h3>
      <p>{emptyAlbum ? "Choose from All photos or import from your device." : summary.total ? "Try another collection or change the search and filters." : "Drop photos, videos, GIFs, or folders here."}</p>
      {!summary.total && !query.album && <button className="btn primary" onClick={() => set({ modal: "Import photos" })}>Choose files or folders</button>}</div> : null}
    <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
      {visible.map(({ index, start }) => {
        const { heading, items } = lines[index]
        return <section key={index} style={{ position: "absolute", width: "100%", transform: "translateY(" + start + "px)" }}>
          {heading && <div className="sectiontop"><h2>{heading}</h2></div>}
          <div className={"gallery " + (list ? "listmode" : "")} style={{ gridTemplateColumns: "repeat(" + columns + ",minmax(0,1fr))" }}>
            {items.map(p => {
              const selected = selection.includes(p.id)
              return <button key={p.id} aria-pressed={selected} title={p.caption || p.name}
                className={"photo-card " + (selected ? "selected" : "")}
                draggable={!job && summary.albums.length > 0}
                onDragStart={e => {
                  startDrag(e, photoDragType, "copy")
                  set({ photoDrag: selected ? selection : [p.id] })
                }}
                onDoubleClick={() => { select([p.id]); set({ modal: "Preview" }) }}
                onContextMenu={e => {
                  e.preventDefault()
                  const ids = selected ? selection : [p.id]
                  if (!selected) select(ids)
                  openMenu({ x: e.clientX, y: e.clientY, photo: p, ids })
                }}
                onClick={e => {
                  openMenu(undefined)
                  const multi = e.metaKey || e.ctrlKey || (e.target as Element).closest(".selection-check")
                  select(multi ? selected ? selection.filter(id => id !== p.id) : [...selection, p.id] : [p.id])
                }}>
                <span className="photo"><img loading="lazy" src={thumb(p.hash)} alt="" draggable={false} />
                  <span className="selection-check">{selected && <Check size={14} />}</span>
                  {p.kind === "gif" && <span className="media-tag">GIF</span>}
                  {p.kind === "video" && <span className="media-tag"><Play size={10} fill="currentColor" />{p.duration === null ? "Video" : durationLabel(p.duration)}</span>}
                  {!!p.faces && <span className="face-tag"><Users size={11} />{p.faces}</span>}</span>
                <span className="card-title"><span>{p.name}</span><Heart size={13} fill={p.favourite ? "var(--accent)" : "none"} color={p.favourite ? "var(--accent)" : "var(--muted)"} /></span>
                <span className="card-sub"><span>{size(p.bytes)}</span><span className="pill">{p.caption ? "Captioned" : "No caption"}</span></span>
              </button>
            })}
          </div></section>
      })}
    </div>{menu && <Menu.Root open onOpenChange={open => { if (!open) openMenu(undefined) }} modal={false}>
      <Menu.Portal><Menu.Positioner anchor={{ getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, 0) }} align="start" sideOffset={0}>
      <Menu.Popup className="photo-menu" aria-label="Photo actions" onContextMenu={e => e.preventDefault()}>
      <small>{menu.ids.length > 1 ? `${menu.ids.length} selected` : menu.photo.name}</small>
      <Menu.Item onClick={() => action(() => set({ modal: "Preview" }))} disabled={menu.ids.length > 1}>Preview</Menu.Item>
      <Menu.Item onClick={() => action(() => set({ modal: "Photo metadata" }))} disabled={menu.ids.length > 1}>View metadata</Menu.Item>
      <Menu.Item disabled={!!job || menu.ids.length > 1} onClick={() => action(() => {
        void commit(api.call("favourite", menu.photo.id), menu.photo.favourite ? "Removed from favourites" : "Added to favourites").catch(notify)
      })}>{menu.photo.favourite ? "Remove favourite" : "Add favourite"}</Menu.Item>
      {menu.photo.kind === "photo" && <Menu.Item disabled={!!job || menu.ids.length > 1} onClick={() => action(() => {
        void commit(api.call("gifPicker", menu.photo.id), menu.photo.gifPicker ? "Removed from GIF picker" : "Added to GIF picker").catch(notify)
      })}>{menu.photo.gifPicker ? "Remove from GIF picker" : "Add to GIF picker"}</Menu.Item>}
      <Menu.Item disabled={!!job} onClick={() => action(() => { void generateCaptions({ ids: menu.ids }).catch(notify) })}>Generate captions</Menu.Item>
      <Menu.Separator className="photo-menu-rule" />
      <Menu.Item disabled={!!job} onClick={() => action(() => set({ modal: "Add to album" }))}>Add to album…</Menu.Item>
      {query.album && <>
        <Menu.Item disabled={!!job || summary.albums.length < 2} onClick={() => action(() => set({ modal: "Move to album" }))}>Move to album…</Menu.Item>
        <Menu.Item disabled={!!job} onClick={() => action(() => {
          void (async () => {
            try {
              await api.call("membership", { ids: menu.ids, album: query.album!, add: false })
              await refresh()
              await search({ ...query })
              notify("Removed from album")
            } catch (error) { notify(error) }
          })()
        })}>Remove from this album</Menu.Item>
      </>}
      <Menu.Separator className="photo-menu-rule" />
      <Menu.Item disabled={!!job} onClick={() => action(() => set({ modal: "Export photos", retry: undefined }))}>Export…</Menu.Item>
      </Menu.Popup></Menu.Positioner></Menu.Portal></Menu.Root>}{loading && <small>Loading photos…</small>}</div>
}
