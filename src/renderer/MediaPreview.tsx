import { useState } from "react"
import type { Details } from "../shared/contracts"
import { api, media, notify, thumb, useLibrary } from "./store"

export function MediaPreview({ item }: { item: Details }) {
  const job = useLibrary(state => state.job)
  const [status, setStatus] = useState<"original" | "preparing" | "compatible" | "error">("original")
  const [issue, setIssue] = useState("")
  const poster = thumb(item.hash)

  async function preparePlayback() {
    setStatus("preparing")
    setIssue("")
    try {
      const ready = await api.call("videoPreview", item.id)
      if (ready) setStatus("compatible")
      else {
        setIssue("Playback preparation cancelled.")
        setStatus("error")
      }
    } catch (error) {
      setIssue(String(error).replace(/^Error: Error invoking remote method 'still': Error: /, ""))
      setStatus("error")
    }
  }

  if (item.kind === "video" && (status === "original" || status === "compatible")) {
    return <video key={status} className="media-preview w-full" controls preload="metadata" poster={poster} aria-label={item.name}
      src={status === "compatible" ? "still://playback/" + item.hash + ".webm" : media(item.hash)}
      onError={() => {
        if (status === "original") void preparePlayback()
        else {
          setIssue("Could not play this video.")
          setStatus("error")
        }
      }} />
  }
  return <>
    <img className="w-full" src={item.kind === "gif" && status === "original" ? media(item.hash) : poster} alt={item.name}
      onError={item.kind === "gif" && status === "original" ? () => {
        setIssue("The original GIF has moved or changed.")
        setStatus("error")
      } : undefined} />
    {status === "preparing" && <>
      <p role="status">Preparing compatible playback…</p>
      <button className="btn" onClick={() => void api.call("cancel", null).catch(notify)}>Cancel</button>
    </>}
    {issue && <p role="status">{issue}</p>}
    {item.kind === "video" && status === "error" &&
      <button className="btn" disabled={!!job} onClick={() => void preparePlayback()}>Retry playback</button>}
  </>
}
