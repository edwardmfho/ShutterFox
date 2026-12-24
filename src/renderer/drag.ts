import { useEffect, useState } from "react"
import type { DragEvent as ReactDragEvent } from "react"
import { api, get, imported, notify, set } from "./store"

export const photoDragType = "application/x-still-photos"
export const faceDragType = "application/x-still-faces"
export const personDragType = "application/x-still-person"
type DropEffect = "copy" | "move"

export function startDrag(event: ReactDragEvent, type: string, effect: DropEffect) {
  event.dataTransfer.setData(type, "1")
  event.dataTransfer.effectAllowed = effect
}

export function dropTarget(type: string, effect: DropEffect, drop: () => void) {
  return {
    onDragOver(event: ReactDragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes(type)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = effect
      event.currentTarget.dataset.dropActive = ""
    },
    onDragLeave(event: ReactDragEvent<HTMLElement>) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      delete event.currentTarget.dataset.dropActive
    },
    onDrop(event: ReactDragEvent<HTMLElement>) {
      if (event.dataTransfer.getData(type) !== "1") return
      event.preventDefault()
      event.stopPropagation()
      delete event.currentTarget.dataset.dropActive
      drop()
    }
  }
}

export function useFileDrop() {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let importing = false
    function dragOver(event: DragEvent) {
      event.preventDefault()
      if (!event.dataTransfer) return
      const files = event.dataTransfer.types.includes("Files")
      event.dataTransfer.dropEffect = files && !get().job && !importing ? "copy" : "none"
      if (!files) return
      setOver(true)
    }
    function dragLeave(event: DragEvent) {
      if (!event.relatedTarget) setOver(false)
    }
    function drop(event: DragEvent) {
      event.preventDefault()
      setOver(false)
      clearPhotoDrag()
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (!files.length) return
      const { job, query, summary } = get()
      if (job || importing) { notify("Wait for the current task to finish before importing"); return }
      const album = summary.albums.find(album => album.id === query.album)
      importing = true
      void imported(api.drop(files, album?.id), "drop", album).catch(notify).finally(() => { importing = false })
    }
    function clearPhotoDrag() {
      if (get().photoDrag) set({ photoDrag: undefined })
    }
    window.addEventListener("dragover", dragOver)
    window.addEventListener("dragleave", dragLeave)
    window.addEventListener("drop", drop)
    window.addEventListener("dragend", clearPhotoDrag)
    return () => {
      window.removeEventListener("dragover", dragOver)
      window.removeEventListener("dragleave", dragLeave)
      window.removeEventListener("drop", drop)
      window.removeEventListener("dragend", clearPhotoDrag)
    }
  }, [])
  return over
}
