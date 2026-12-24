import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { Clipboard, CornerDownLeft, Grip, Link, LoaderCircle, SquareArrowDown, X } from "lucide-react"
import { gifPickerSize, type ShareInput, type ShareItem, type ShareOutput, type SharePage } from "../shared/sharing"
import { api } from "./store"
import { FoxMark } from "./FoxMark"
import { SelectField } from "./SelectField"
import { CheckboxField } from "./CheckboxField"
import "./sharePicker.css"

const sources = { online: "Online GIFs", gifs: "Library GIFs", photos: "Library photos" } as const
type Source = keyof typeof sources
const errorMessage = (error: unknown) => String(error).replace(/^Error: Error invoking remote method 'still:share': (?:Error: )?/, "")

export function SharePicker() {
  const [source, setSource] = useState<Source>("online")
  const [sourceOpen, setSourceOpen] = useState(false)
  const [term, setTerm] = useState("")
  const [page, setPage] = useState<SharePage>()
  const [focusedResult, setFocusedResult] = useState(0)
  const [settings, setSettings] = useState<ShareOutput<"settings">>()
  const [settingsIssue, setSettingsIssue] = useState("")
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState("")
  const [item, setItem] = useState<ShareItem>()
  const [prepared, setPrepared] = useState<ShareOutput<"prepare">>()
  const [prepareIssue, setPrepareIssue] = useState("")
  const [sharing, setSharing] = useState(false)
  const [status, setStatus] = useState("")
  const searchRun = useRef(0)
  const selectionRun = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const allowed = source !== "photos" || settings?.photosAllowed
  const needsPermission = source === "photos" && settings?.photosAllowed === false
  const resultsProblem = problem || (source === "photos" ? settingsIssue : "")
  const showResults = Boolean(page || resultsProblem || needsPermission)

  useEffect(() => {
    document.title = "GIF picker · ShutterFox"
    void api.share("settings", null).then(setSettings).catch(error => setSettingsIssue(errorMessage(error)))
  }, [])

  useEffect(() => {
    const element = panel.current
    if (!element) return
    const { compactHeight, maxHeight } = gifPickerSize
    let lastHeight: number | undefined
    const observer = new ResizeObserver(() => {
      const measured = Math.ceil(element.getBoundingClientRect().height)
      const height = Math.min(maxHeight, Math.max(compactHeight, measured))
      if (height === lastHeight) return
      lastHeight = height
      void api.share("resize", height).catch(() => { })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  function clearSelection() {
    selectionRun.current++
    setItem(undefined)
    setPrepared(undefined)
    setPrepareIssue("")
    setSharing(false)
    setStatus("")
  }

  function clearResults() {
    searchRun.current++
    setLoading(false)
    setPage(undefined)
    setFocusedResult(0)
    setProblem("")
    clearSelection()
  }

  useEffect(() => api.onShareReset(() => {
    clearResults()
    setSourceOpen(false)
    setSource("online")
    setTerm("")
    requestAnimationFrame(() => input.current?.focus())
  }), [])

  async function find(query: ShareInput<"search">, append = false) {
    const run = ++searchRun.current
    setLoading(true)
    setProblem("")
    if (!append) {
      setPage(undefined)
      setFocusedResult(0)
      clearSelection()
      results.current?.scrollTo(0, 0)
    }
    try {
      const next = await api.share("search", query)
      if (run === searchRun.current) setPage(previous => append && previous
        ? { items: [...previous.items, ...next.items.filter(item => !previous.items.some(prior => prior.id === item.id))], next: next.next }
        : next)
    } catch (error) { if (run === searchRun.current) setProblem(errorMessage(error)) }
    finally { if (run === searchRun.current) setLoading(false) }
  }

  function changeSource(next: Source) {
    if (source === next) return
    clearResults()
    setSource(next)
    setTerm("")
    if (next === "gifs" || (next === "photos" && settings?.photosAllowed)) void find({ source: next, term: "" })
    if (next !== "photos" || settings?.photosAllowed) requestAnimationFrame(() => input.current?.focus())
  }

  async function allowPhotos(allow: boolean) {
    setSaving(true)
    setProblem("")
    if (!allow) clearResults()
    try {
      const photosAllowed = await api.share("allowPhotos", allow)
      setSettings(previous => ({ ...previous, photosAllowed }))
      if (photosAllowed) void find({ source: "photos", term: "" })
    } catch (error) { setProblem(errorMessage(error)) }
    finally { setSaving(false) }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (allowed && (source !== "online" || term.trim())) void find({ source, term })
  }

  async function select(next: ShareItem) {
    clearSelection()
    const run = selectionRun.current
    setItem(next)
    try {
      const result = await api.share("prepare", { source: next.source, id: next.id })
      if (run === selectionRun.current) setPrepared(result)
    } catch (error) { if (run === selectionRun.current) setPrepareIssue(errorMessage(error)) }
  }

  async function shareSelection(action: () => Promise<string>) {
    const run = selectionRun.current
    setSharing(true)
    try { const message = await action(); if (run === selectionRun.current) setStatus(message) }
    catch (error) { if (run === selectionRun.current) setStatus(errorMessage(error)) }
    finally { if (run === selectionRun.current) setSharing(false) }
  }

  function focusResult(index: number) {
    const buttons = results.current?.querySelectorAll<HTMLButtonElement>(".share-result")
    const button = buttons?.[index]
    if (!button) return
    setFocusedResult(index)
    button.focus()
    button.scrollIntoView({ block: "nearest" })
  }

  function navigateResults(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const grid = event.currentTarget.parentElement!
    const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length
    const count = page?.items.length ?? 0
    let next: number
    switch (event.key) {
      case "ArrowRight": next = Math.min(count - 1, index + 1); break
      case "ArrowLeft": next = Math.max(0, index - 1); break
      case "ArrowDown": next = Math.min(count - 1, index + columns); break
      case "ArrowUp": next = index - columns; break
      case "Home": next = 0; break
      case "End": next = count - 1; break
      default: return
    }
    event.preventDefault()
    if (next < 0) input.current?.focus()
    else focusResult(next)
  }

  const isPhoto = item?.source === "photos"
  const dragToInsert = isPhoto && !prepared?.insertable && prepared?.draggable

  return <main className="share-picker" aria-label="GIF picker" ref={panel}>
    <form className="share-search" onSubmit={submit}>
      <FoxMark className="share-search-icon" />
      <input ref={input} type="search" aria-label={`Search ${sources[source].toLowerCase()}`}
        placeholder={`Search ${source === "online" ? "GIFs" : sources[source].toLowerCase()}`} value={term} disabled={!allowed}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
          if (page?.items.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault()
            focusResult(event.key === "ArrowDown" ? 0 : page.items.length - 1)
          }
        }}
        onChange={event => {
          const value = event.target.value
          setTerm(value)
          if (source === "online" && !value.trim()) clearResults()
        }} maxLength={256} autoFocus />
      <button className="share-icon-button" aria-label="Search" title={loading ? "Searching…" : "Search (Enter)"} disabled={!allowed || loading || (source === "online" && !term.trim())}>
        {loading ? <LoaderCircle className="motion-safe:animate-spin" size={16} aria-hidden="true" /> : <CornerDownLeft size={16} aria-hidden="true" />}
      </button>
      <span className="sr-only" role="status">{loading ? "Searching…" : ""}</span>
      <div className="share-source">
        <SelectField aria-label="Image source" value={source} disabled={saving} onOpenChange={setSourceOpen} onChange={value => changeSource(value as Source)}
          options={Object.entries(sources).map(([value, label]) => ({ value, label }))} />
      </div>
      <button className="share-icon-button" type="button" aria-label="Close GIF picker" title="Close (Esc)"
        onClick={() => void api.share("close", null).catch(error => setProblem(errorMessage(error)))}>
        <X size={17} aria-hidden="true" />
      </button>
    </form>
    {sourceOpen && <div className="share-source-space" aria-hidden="true" />}

    {source === "photos" && settings?.photosAllowed && <label className="share-permission">
      <CheckboxField checked disabled={saving} onChange={value => void allowPhotos(value)} />Allow sharing photos added to the GIF picker
    </label>}

    {showResults && <div className="share-results" ref={results} aria-label="Search results" aria-busy={loading}>
      {needsPermission && <div className="share-opt-in">
        <p>Allow the picker to search and copy photos you’ve added to the GIF picker from the library.</p>
        <button className="btn primary" disabled={saving} onClick={() => void allowPhotos(true)}>Allow picker photos</button>
      </div>}
      {page && !page.items.length && !loading && !resultsProblem && <p>{source === "online" ? "No animated GIFs on this page." : source === "photos" ? "No photos added to the GIF picker match your search." : "No matching library items."}</p>}
      {!!page?.items.length && <div className="share-grid">
        {page.items.map((result, index) => <button type="button" className="share-result" title={result.name} key={result.id}
          tabIndex={focusedResult === index ? 0 : -1} onFocus={() => setFocusedResult(index)}
          onKeyDown={event => navigateResults(event, index)} aria-pressed={item?.id === result.id} onClick={() => { if (item?.id !== result.id || prepareIssue) void select(result) }}>
          <img src={result.preview} alt="" loading="lazy" draggable={false} />
          <span className="truncate">{result.name}</span>
        </button>)}
      </div>}
      {resultsProblem && <p role="alert">{resultsProblem}</p>}
      {page?.next && <button className="btn" disabled={loading} onClick={() => void find(page.next!, true)}>Load more</button>}
    </div>}

    {item && <footer className="share-footer">
      <div className="share-selection"><strong className="truncate" title={item.name}>{item.name}</strong>
        {item.source === "online" && <button className="textbtn" onClick={() => void api.share("viewSource", { source: "online", id: item.id }).catch(error => setStatus(errorMessage(error)))}>Source &amp; license</button>}
      </div>
      <div className="share-actions">
        {isPhoto && prepared?.insertable && <button className="btn primary" disabled={sharing} onClick={() => void shareSelection(async () => {
          const sent = await api.share("insert", prepared.token)
          return sent ? "Paste sent." : "Image copied. Return to your editor and paste."
        })}><SquareArrowDown size={15} />Insert image</button>}
        <button className={`btn${prepared?.insertable || dragToInsert ? "" : " primary"}`} disabled={!prepared || sharing} onClick={() => prepared && void shareSelection(async () => {
          await api.share("copy", prepared.token)
          return "Copied. Switch to the destination and paste."
        })}>
          <Clipboard size={15} />{isPhoto ? "Copy image" : "Copy GIF file"}
        </button>
        {item.source === "online" && <button className="btn" disabled={sharing} onClick={() => void shareSelection(async () => {
          await api.share("copyLink", { source: "online", id: item.id })
          return "GIF link copied."
        })}><Link size={15} />Copy link</button>}
        {prepared?.draggable && <span className={`btn share-drag${dragToInsert ? " primary" : ""}`} draggable={!isPhoto || !sharing}
          title={isPhoto ? "Drag into a text box that accepts images" : undefined} onDragStart={event => {
            event.preventDefault()
            if (!isPhoto || !sharing) api.dragSharedFile(prepared.token)
          }}><Grip size={15} />{isPhoto ? "Drag image to insert" : "Drag file"}</span>}
      </div>
      <small role="status">{status || prepareIssue || (!prepared ? "Preparing file…" : "")}</small>
    </footer>}
  </main>
}
