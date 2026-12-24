import { useState, useEffect, useMemo, useRef } from "react"
import { Dialog } from "@base-ui/react/dialog"
import { SelectField } from "./SelectField"
import { CheckboxField } from "./CheckboxField"
import { X, Images, Folder, Upload, LockKeyhole, Captions, Database, Cloud, ChevronRight, Download } from "lucide-react"
import { api, commit, imported, navigate, notify, personName, refresh, requireUnlock, search, set, useLibrary } from "./store"
import { AlbumPhotoPicker } from "./AlbumPhotoPicker"
import { GroupFaces } from "./GroupFaces"
import { PhotoViewer } from "./PhotoViewer"
import { PasswordProtection } from "./PasswordProtection"
import { defaultCaptionPreferences, lockKey, type CaptionPreferences, type CaptionSource, type IPhoneStatus, type Input, type LockScope, type Result, type Summary } from "../shared/contracts"

function UpdateSettings() {
  const [status, setStatus] = useState<Result["checkForUpdate"]>()
  const [error, setError] = useState("")
  const [checking, setChecking] = useState(false)
  const check = () => {
    setChecking(true); setError("")
    void api.call("checkForUpdate", null).then(setStatus).catch(e => setError(String(e))).finally(() => setChecking(false))
  }
  useEffect(() => { check() }, [])
  return <section>
    <p>{checking ? "Checking GitHub releases…" : error || (status?.available
      ? `Version ${status.latest} is available. You have ${status.current}.`
      : status ? `You have the latest release (${status.current}).` : "")}</p>
    <button className="btn" disabled={checking} onClick={check}>Check again</button>{" "}
    <button className="btn" onClick={() => void api.call("openReleases", null).catch(notify)}>Open releases on GitHub</button>
    <p>ShutterFox does not download or install updates automatically. Check the release notes and signatures before installing.</p>
  </section>
}

function IPhoneSync() {
  const [status, change] = useState<IPhoneStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    void api.call("iphoneStatus", null).then(value => { if (mounted.current) change(value) }).catch(notify)
    return () => { mounted.current = false; void api.call("iphoneStop", null).catch(notify) }
  }, [])
  async function start() {
    setBusy(true)
    try {
      const value = await api.call("iphoneStart", null)
      if (mounted.current) change(value)
      else await api.call("iphoneStop", null)
    }
    catch (error) { notify(error) }
    finally { setBusy(false) }
  }
  return <section>
    <p>On your iPhone, open ShutterFox Sync, select a Photos album and tap Sync. iCloud photos are downloaded by the iPhone as needed. Only new items are added; removing an item from the iPhone album never removes it here.</p>
    {!status ? <button className="btn primary" disabled={busy} onClick={() => void start()}>Receive from iPhone</button> : <>
      <p>Enter one of these local IP addresses and port in the iPhone app: <strong>{status.addresses.length ? status.addresses.join(", ") : "No local network address found"}:{status.port}</strong></p>
      <p>Pairing code (keep private): <strong className="iphone-code">{status.code}</strong></p>
      <button className="btn" onClick={() => void api.call("iphoneStop", null).then(() => change(null)).catch(notify)}>Stop receiving</button>
      <button className="btn" onClick={() => void refresh().then(() => search({ ...useLibrary.getState().query })).catch(notify)}>Refresh library</button>
    </>}
    <p className="caption-warning">Transfers use unencrypted HTTP on your local network. Only turn on receiving on a trusted private Wi-Fi network, never on public Wi-Fi. The code changes each time you start receiving. Keep the desktop open during transfer; files copied from iPhone remain in ShutterFox's private library.</p>
  </section>
}

function ExportForm() {
  const { selection, retry } = useLibrary()
  const ids = retry?.ids ?? selection
  const [format, choose] = useState<Input<"export">["format"]>(retry?.format ?? "copy")
  const [strip, remove] = useState(retry?.strip ?? true)
  const [folders, list] = useState<Result["destinations"]>([])
  const [folder, change] = useState(retry?.folder ?? "root")
  const [error, fail] = useState("")
  const [folderName, type] = useState("")
  const drive = format === "drive"
  useEffect(() => {
    if (drive) api.call("destinations", null).then(list).catch(e => fail(String(e)))
  }, [drive])
  return <><p>{ids.length} selected · Originals stay unchanged</p>
    <label>Destination<SelectField value={format} onChange={value => choose(value as typeof format)} options={[
      { value: "copy", label: "Media copies · Device or mounted NAS" }, { value: "xmp", label: "XMP sidecars with captions" },
      { value: "json", label: "Metadata and captions · JSON" }, { value: "csv", label: "Metadata and captions · CSV" },
      { value: "preview", label: "Previews or thumbnails" }, { value: "drive", label: "Google Drive · Media copies" }
    ]} /></label>
    {!drive && <p>To export to a Synology, QNAP, TrueNAS or other NAS, first mount its SMB share in your operating system, then choose that folder. The NAS must stay connected until export finishes.</p>}
    {drive && <label>Drive folder<SelectField value={folder} onChange={change} options={folders.map(f => ({ value: f.id, label: f.name }))} />
      <p>{error || "Only folders available to ShutterFox are listed."}</p></label>}
    {drive && !!folders.length && <div className="flex items-center gap-2">
      <input type="text" aria-label="New Drive folder" placeholder="New folder in My Drive" value={folderName} onChange={e => type(e.target.value)} maxLength={120} />
      <button className="btn" disabled={!folderName.trim()} onClick={async () => {
        const created = await api.call("createFolder", folderName)
        list([...folders, created]); change(created.id); type("")
      }}>Create folder</button></div>}
    {(drive || format === "copy") ? <><label className="checkline"><CheckboxField checked={strip} onChange={remove} />Remove GPS and other embedded metadata</label>
      <p>{strip ? "GIFs stay animated. Video copies keep the video and audio tracks." : "Copies the original, including any location and embedded tags."} Export XMP separately for your ShutterFox captions.</p></> : <p>{format === "xmp" ? "Saves caption, rating and date." : "One file per item. Metadata may include location data."}</p>}
    <button className="btn primary" disabled={drive && !folders.some(f => f.id === folder)} onClick={async () => {
      set({ modal: undefined })
      try { notify(await api.call("export", { ids, format, strip, folder: drive ? folder : undefined })) } finally { await refresh() }
    }}>{drive ? "Upload " + ids.length + " to Google Drive" : "Choose export folder"}</button></>
}

function CloudSettings() {
  const [connected, setConnected] = useState<boolean>()
  const [connecting, setConnecting] = useState(false)
  useEffect(() => { void api.call("driveStatus", null).then(status => setConnected(status.connected)).catch(notify) }, [])
  const open = (page: Input<"driveSetupLink">) => void api.call("driveSetupLink", page).catch(notify)
  return <div className="drive-settings">
    <div className="drive-status">
      <strong>{connected === undefined ? "Checking connection…" : connected ? "Google Drive is connected." : "No Google Drive account connected."}</strong>
      <div className="drive-actions">
        <button className="btn primary" disabled={connecting || connected === undefined} onClick={async () => {
          setConnecting(true)
          try {
            if (await api.call("connect", null)) { setConnected(true); notify("Google Drive connected") }
          } catch (e) { notify(e) }
          finally { setConnecting(false) }
        }}>{connecting ? "Waiting for browser…" : connected ? "Reconnect account" : "Connect account"}</button>
        {connected && <button className="btn" disabled={connecting} onClick={async () => {
          try { await api.call("disconnect", null); setConnected(false); notify("Local credentials removed") } catch (e) { notify(e) }
        }}>Disconnect</button>}
      </div>
    </div>
    <details className="drive-guide" open={!connected}>
      <summary>How to set up Google Drive</summary>
      <div className="drive-guide-content">
        <p>Google requires an OAuth client to connect. If you already have a Desktop app OAuth client JSON, skip to step 5.</p>
        <ol className="drive-steps">
          <li><div><strong>Create a Google Cloud project</strong><p>Create a project or select one you own. Use the same project for the next steps.</p><button className="btn" onClick={() => open("project")}>Open Google Cloud</button></div></li>
          <li><div><strong>Enable the Drive API</strong><p>Enable Google Drive API for your selected project.</p><button className="btn" onClick={() => open("api")}>Enable Google Drive API</button></div></li>
          <li><div><strong>Set up the consent screen</strong><p>For a personal Google account, choose External and fill in the required details. If the app is in testing, add your email as a test user. Google may require another sign-in after seven days.</p><button className="btn" onClick={() => open("consent")}>Configure OAuth consent</button></div></li>
          <li><div><strong>Download your client file</strong><p>Create an OAuth client with <b>Desktop app</b> as its application type and download the JSON. Keep it private; don't share or upload it.</p><button className="btn" onClick={() => open("clients")}>Create Desktop app client</button></div></li>
          <li><div><strong>Connect your account</strong><p>Click <b>{connected ? "Reconnect account" : "Connect account"}</b> above, choose the downloaded JSON, then sign in through your browser. You don't need to move the file into the library.</p></div></li>
        </ol>
        <p className="drive-privacy">Only photos you choose to export are uploaded. Saved Google credentials are encrypted using your operating system's secure storage. The downloaded JSON stays wherever you saved it; ShutterFox does not encrypt that file. Disconnect removes the saved credentials, but you must revoke access separately in your Google account.</p>
      </div>
    </details>
  </div>
}

function CaptionPreferenceSettings() {
  const [preferences, setPreferences] = useState<CaptionPreferences>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    api.call("captionPreferences", null).then(setPreferences).catch(error => setError(String(error)))
  }, [])

  async function save(next: CaptionPreferences) {
    setSaving(true)
    setError("")
    try {
      await api.call("setCaptionPreferences", next)
      setPreferences(next)
    } catch (error) { setError(String(error)) }
    finally { setSaving(false) }
  }

  const { timing, detail } = preferences ?? defaultCaptionPreferences
  return <>
    <label>Generate captions
      <SelectField value={timing} disabled={!preferences || saving} aria-describedby="caption-timing-description"
        onChange={value => void save({ timing: value as CaptionPreferences["timing"], detail })}
        options={[{ value: "manual", label: "On demand" }, { value: "afterImport", label: "After import" }]} />
    </label>
    <small id="caption-timing-description">After import fills blank captions on newly imported photos using your selected caption service.</small>
    <label>Caption detail
      <SelectField value={detail} disabled={!preferences || saving}
        onChange={value => void save({ timing, detail: value as CaptionPreferences["detail"] })}
        options={[{ value: "brief", label: "Brief · One short sentence" }, { value: "standard", label: "Standard · One or two sentences" },
          { value: "detailed", label: "Detailed · Three to five sentences" }]} />
    </label>
    {error && <small role="status">{error}</small>}
  </>
}

function CaptionServiceSettings() {
  const [connection, setConnection] = useState<Result["captionConnection"]>()
  const [key, setKey] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { api.call("captionConnection", null).then(setConnection).catch(error => setError(String(error))) }, [])
  const source = connection?.source ?? "ollama"
  const apiProvider = source === "geminiApi" || source === "openaiApi" ? source : null
  async function choose(source: CaptionSource) {
    setBusy(true); setError(""); setKey("")
    try { await api.call("setCaptionSource", source); setConnection(previous => previous && { ...previous, source }) }
    catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }
  async function saveKey(value: string) {
    if (!apiProvider) return
    setBusy(true); setError("")
    try {
      await api.call("setCaptionKey", { provider: apiProvider, key: value })
      setConnection(previous => previous && { ...previous, keys: { ...previous.keys, [apiProvider]: !!value } })
      setKey("")
    } catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }
  return <>
    <label>Caption service
      <SelectField value={source} disabled={!connection || busy} onChange={value => void choose(value as CaptionSource)}
        options={[{ value: "ollama", label: "Ollama · On this device" },
          { value: "geminiApi", label: "Gemini · API key" }, { value: "openaiApi", label: "OpenAI · API key" },
          { value: "geminiCli", label: "Gemini CLI · Signed-in account" }, { value: "codexCli", label: "Codex CLI · ChatGPT account" }]} />
    </label>
    {source === "ollama" ? <CaptionModelSettings /> : <>
      <small>Captioning sends each selected preview image and its filename, date, camera, dimensions, original metadata tags (which can include GPS or sensitive details), and confirmed person/pet names to {source.startsWith("gemini") ? "Google" : "OpenAI"}. It does not send the original file or face embeddings. Charges, quotas and account eligibility depend on the provider. API keys require separate API billing; a subscription does not include API credits.</small>
      {apiProvider ? <>
        <label>{apiProvider === "geminiApi" ? "Gemini" : "OpenAI"} API key
          <input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={connection?.keys[apiProvider] ? "Key saved in system keychain" : "Paste API key"} />
        </label>
        <small>Keys are encrypted with your system keychain and never stored in the photo database.</small>
        <button className="btn primary" disabled={busy || !key.trim()} onClick={() => void saveKey(key.trim())}>Save API key</button>
        {connection?.keys[apiProvider] && <button className="btn" disabled={busy} onClick={() => void saveKey("")}>Remove API key</button>}
      </> : <small>Install the official {source === "codexCli" ? "Codex" : "Gemini"} CLI, sign in with your account in a terminal, then restart ShutterFox. The CLI must be on ShutterFox’s PATH and support image input. Subscription access is subject to your provider’s plan and CLI quotas.</small>}
    </>}
    {error && <small role="status">{error}</small>}
  </>
}

function CaptionModelSettings() {
  const { job } = useLibrary()
  const download = job?.kind === "model" ? job : undefined
  const [info, setInfo] = useState<Result["captionModels"]>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState("")
  const [openedDuringDownload] = useState(Boolean(download))
  const waitingForDownload = openedDuringDownload && Boolean(download)
  async function refreshModels() {
    setBusy(true)
    setError("")
    try { setInfo(await api.call("captionModels", null)) }
    catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }
  const downloading = Boolean(download)
  useEffect(() => { if (!waitingForDownload) void refreshModels() }, [waitingForDownload])

  async function chooseModel(selected: string | null) {
    setBusy(true)
    setError("")
    try {
      await api.call("setCaptionModel", selected)
      setInfo(previous => previous && { ...previous, selected })
    } catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }

  async function installModel() {
    setBusy(true)
    setError("")
    try {
      const model = await api.call("installCaptionModel", null)
      setInfo(await api.call("captionModels", null))
      notify(model ? model + " installed." : "Model download cancelled.")
    } catch (error) { notify(error) }
    finally { setBusy(false) }
  }

  const recommendedInstalled = info?.models.some(model => model.name === info.recommended)
  return <>
    <label>Caption model
      <SelectField value={info?.selected ?? ""} disabled={busy || downloading || !info} onChange={value => void chooseModel(value || null)}
        options={[{ value: "", label: info?.automatic ? "Automatic · " + info.automatic : "Automatic" },
          ...(info?.selected && !info.models.some(model => model.name === info.selected)
            ? [{ value: info.selected, label: `${info.selected} (unavailable)`, disabled: true }] : []),
          ...(info?.models.map(model => ({ value: model.name, label: `${model.name} · ${(model.bytes / 1e9).toFixed(1)} GB` })) ?? [])]} />
    </label>
    {info && <>
      <small>{(info.hardware.memory / 1024 ** 3).toFixed(1)} GiB RAM · {info.hardware.threads} CPU threads available</small>
      <small>Suggested starting point for this computer is <b>{info.recommended}</b>.</small>
    </>}
    {download ? <>
      <small role="status">{download.message}</small>
      <progress className="w-full" aria-label="Caption model download" max={download.total} value={download.total ? download.done : undefined} />
      <button className="btn" onClick={() => void api.call("cancel", null).catch(notify)}>Cancel download</button>
    </> : <>
      {(error || info?.issue) && <small role="status">{error || info?.issue}</small>}
      {info?.issue && <button className="btn primary" disabled={busy} onClick={() => void api.call("getOllama", null).catch(notify)}>Get Ollama</button>}
      {info && !info.issue && !recommendedInstalled && <button className="btn primary" disabled={busy || !!job}
        onClick={() => void installModel()}>Install recommended model · {info.downloadGB} GB</button>}
      <button className="btn" disabled={busy} onClick={() => void refreshModels()}>Refresh caption models</button>
    </>}
  </>
}

const passwordPageSize = 25

function PasswordDirectory({ summary, open, hidden }: { summary: Summary, open: (target: { scope: LockScope, label: string }) => void, hidden: boolean }) {
  const locks = useLibrary(s => s.locks)
  const [category, setCategory] = useState<"all" | "album" | "person">("all")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const options = useMemo(() => [
    { scope: { kind: "app" } as LockScope, label: "App", type: "App" },
    ...summary.albums.map(a => ({ scope: { kind: "album" as const, id: a.id }, label: a.name, type: "Album" })),
    ...summary.people.map(p => ({ scope: { kind: "person" as const, id: p.id }, label: personName(p), type: "Person" }))
  ], [summary.albums, summary.people])
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return options.filter(option => (category === "all" || option.scope.kind === category) && option.label.toLocaleLowerCase().includes(term))
      .sort((a, b) => (a.scope.kind === "app" ? -1 : b.scope.kind === "app" ? 1 : a.type.localeCompare(b.type)) || a.label.localeCompare(b.label))
  }, [options, category, search])
  const pages = Math.max(1, Math.ceil(filtered.length / passwordPageSize))
  const currentPage = Math.min(page, pages)
  const visible = filtered.slice((currentPage - 1) * passwordPageSize, currentPage * passwordPageSize)
  const configured = new Set(locks?.configured)
  return <div className="password-directory" hidden={hidden}>
    <p>Choose what you want to protect.</p>
    <div className="password-filters" role="group" aria-label="Password category">
      {([ ["all", "All"], ["album", "Albums"], ["person", "People"] ] as const).map(([value, label]) =>
        <button key={value} className="btn" aria-pressed={category === value} onClick={() => { setCategory(value); setPage(1) }}>{label}</button>)}
    </div>
    <input type="search" aria-label="Search password targets" placeholder="Search app, albums or people" value={search}
      onChange={e => { setSearch(e.target.value); setPage(1) }} />
    <p className="password-count" role="status">{filtered.length} {filtered.length === 1 ? "result" : "results"}</p>
    {visible.length ? <div className="password-table-wrap"><table className="password-table">
      <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Password</th><th scope="col">Action</th></tr></thead>
      <tbody>{visible.map(option => <tr key={lockKey(option.scope)}>
        <td>{option.label}</td><td>{option.type}</td><td>{configured.has(lockKey(option.scope)) ? "On" : "Off"}</td>
        <td><button className="btn" onClick={() => open({ scope: option.scope, label: option.type === "App" ? "App" : `${option.type}: ${option.label}` })}
          aria-label={`Manage ${option.type.toLowerCase()} password for ${option.label}`}>Manage</button></td>
      </tr>)}</tbody>
    </table></div> : <p>No matching app, albums or people.</p>}
    {pages > 1 && <div className="password-pages">
      <button className="btn" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <span>Page {currentPage} of {pages}</span>
      <button className="btn" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next</button>
    </div>}
  </div>
}

function KeywordEditor({ id, keywords }: { id: number, keywords: unknown }) {
  const [value, edit] = useState(Array.isArray(keywords) ? keywords.filter((word): word is string => typeof word === "string").join(", ") : "")
  const words = [...new Set(value.split(",").map(word => word.trim()).filter(Boolean))]
  const valid = words.length <= 50 && words.every(word => word.length <= 120)
  return <><p>Add searchable tags, separated by commas. These are stored in the library; original files stay unchanged.</p>
    <label>Tags<input type="text" aria-label="Tags" value={value} onChange={event => edit(event.target.value)} placeholder="Holiday, mountains, sunset" /></label>
    {!valid && <p role="alert">Use at most 50 tags, each no longer than 120 characters.</p>}
    <button className="btn primary" disabled={!valid} onClick={() => void commit(api.call("keywords", { id, keywords: words }), "Tags saved").catch(notify)}>Save tags</button></>
}

export function Dialogs({ dropMessage }: { dropMessage?: string }) {
  const { modal, summary, person, detail, selection, query, toast, job, settingsSection } = useLibrary()
  const [name, edit] = useState("")
  const [target, choose] = useState(0)
  const [settingsPage, openSettingsPage] = useState<"home" | "passwords" | "captions" | "data" | "updates">(settingsSection ?? "home")
  useEffect(() => { if (settingsSection) set({ settingsSection: undefined }) }, [])
  const [passwordTarget, openPasswordTarget] = useState<{ scope: LockScope, label: string }>()
  const close = () => set({ modal: undefined })
  const pets = modal === "Review pets" || modal === "Clear pets"
  const reviewing = modal === "Review faces" || modal === "Review pets"
  const groups = pets ? summary.pets : summary.people
  const group = reviewing ? groups.find(p => p.id === person) : undefined
  const album = summary.albums.find(album => album.id === query.album)
  const title = modal === "Import photos" ? album ? `Import into ${album.name}` : "Import photos and videos"
    : modal === "Settings" && passwordTarget ? passwordTarget.label + " password"
    : modal === "Settings" && settingsPage !== "home" ? { passwords: "Password protection", captions: "Captions", data: "Library data", updates: "Updates" }[settingsPage]
    : modal === "Cloud settings" ? "Cloud destinations" : modal === "Export photos" ? "Export media" : reviewing && group ? personName(group) : modal
  const dialogClass = modal === "Preview" ? "modal viewer-modal" : modal === "Choose from All photos" ? "modal album-photo-modal" : reviewing ? "modal face-group-modal"
    : modal === "Cloud settings" ? "modal drive-modal"
    : modal === "Settings" && settingsPage === "passwords" && !passwordTarget ? "modal password-directory-modal" : "modal"
  const pick = (source: Input<"pick">["source"]) => void imported(api.call("pick", { source, album: album?.id }), "picker", album).catch(notify)
  const field = (placeholder: string) => <input type="text" placeholder={placeholder} aria-label={placeholder} maxLength={120} value={name} onChange={e => edit(e.target.value)} />
  const picker = <SelectField aria-label={pets ? "Pet" : "Person"} value={String(target)} onChange={value => choose(Number(value))}
    options={[{ value: "0", label: pets ? "Choose pet…" : "Choose person…" },
      ...groups.filter(p => !reviewing || (p.id !== person && p.species === group?.species)).map(p => ({ value: String(p.id), label: personName(p) }))]} />
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal><Dialog.Backdrop className="base-dialog-backdrop" /><Dialog.Viewport className="base-dialog-viewport">
    <Dialog.Popup className={dialogClass}>
    <div className="modal-title"><Dialog.Title id="dialog-title">{title}</Dialog.Title><Dialog.Close aria-label="Close" className="iconbtn"><X size={16} /></Dialog.Close></div>
    {dropMessage && <div className="file-drop-hint" role="status">{dropMessage}</div>}
    <div className="modal-body">
      {toast && <small role="status">{toast}</small>}
      {modal === "Add photos" && album && <>
        <button className="option-card" onClick={() => set({ modal: "Choose from All photos" })}><Images /><span><b>Choose from All photos</b></span></button>
        <button className="option-card" onClick={() => set({ modal: "Import photos" })}><Upload /><span><b>Import photos</b><small>Choose files or a folder on your device or mounted NAS</small></span></button>
      </>}
      {modal === "Choose from All photos" && album && <AlbumPhotoPicker album={album} />}
      {modal === "Import photos" && <>
        <p>Files stay where they are. {album ? "If a file is already in your library, ShutterFox adds it to this album." : "ShutterFox skips exact duplicates."}</p>
        <button className="option-card" disabled={!!job} onClick={() => pick("files")}><Images /><span><b>Choose photos or videos</b><small>JPEG, PNG, WebP, GIF, MP4, MOV, M4V, WebM</small></span></button>
        <button className="option-card" disabled={!!job} onClick={() => pick("folder")}><Folder /><span><b>Choose folder or mounted NAS share</b><small>Includes all subfolders; mount the share in your operating system first</small></span></button>
        <button className="option-card" disabled={!!job} onClick={() => set({ modal: "Sync from iPhone" })}><Images /><span><b>Sync from iPhone</b><small>Choose a Photos album in the iPhone companion app</small></span></button>
        <small>Synology, QNAP, TrueNAS and other SMB shares work as folders. Keep the share mounted to view originals and export media; ShutterFox stores previews locally but does not copy originals on import.</small>
        {album && <div className="modal-actions"><button className="btn" onClick={() => set({ modal: "Add photos" })}>Back</button></div>}</>}
      {modal === "Sync from iPhone" && <IPhoneSync />}
      {modal === "Export photos" && <ExportForm />}
      {modal === "Preview" && <PhotoViewer />}
      {modal === "Edit tags" && detail && <KeywordEditor key={detail.id} id={detail.id} keywords={detail.tags.ShutterFoxKeywords} />}
      {modal === "Delete photos" && <><p>Remove {selection.length} {selection.length === 1 ? "item" : "items"} from the library? This removes them from all albums. Original files on disk will not be deleted.</p>
        <button className="btn danger" disabled={!!job || !selection.length} onClick={async () => {
          try {
            await api.call("deletePhotos", selection)
            set({ modal: undefined })
            await refresh()
            await search({ ...query })
            notify("Removed from library · original files unchanged")
          } catch (error) { notify(error) }
        }}>Remove from library</button></>}
      {modal === "Photo metadata" && <pre>{JSON.stringify(detail?.tags, null, 2)}</pre>}
      {modal === "Password protection" && <PasswordProtection scope={useLibrary.getState().protectionScope!} label={useLibrary.getState().protectionScope!.kind === "album" ? "Album" : "Person"} />}
      {modal === "Cloud settings" && <><button className="btn settings-back" onClick={() => set({ modal: "Settings" })}>← Back to settings</button><CloudSettings /></>}
      {modal === "Settings" && <>
        {settingsPage === "home" ? <>
          <p>ShutterFox stores its library and recognition data on this device.</p>
          <button className="option-card settings-option" onClick={() => openSettingsPage("passwords")}><LockKeyhole size={20} /><span><b>Password protection</b><small>Manage app, album and person passwords</small></span><ChevronRight size={16} /></button>
          <button className="option-card settings-option" onClick={() => openSettingsPage("captions")}><Captions size={20} /><span><b>Captions</b><small>Local or managed caption services</small></span><ChevronRight size={16} /></button>
          <button className="option-card settings-option" onClick={() => set({ modal: "Cloud settings" })}><Cloud size={20} /><span><b>Cloud destinations</b><small>Connect or disconnect Google Drive</small></span><ChevronRight size={16} /></button>
          <button className="option-card settings-option" onClick={() => openSettingsPage("data")}><Database size={20} /><span><b>Library data</b><small>Manage people and pet recognition data</small></span><ChevronRight size={16} /></button>
          <button className="option-card settings-option" onClick={() => openSettingsPage("updates")}><Download size={20} /><span><b>Updates</b><small>Check GitHub for the latest release</small></span><ChevronRight size={16} /></button>
        </> : <>
          <button className="btn settings-back" onClick={() => passwordTarget ? openPasswordTarget(undefined) : openSettingsPage("home")}>← Back to {passwordTarget ? "password protection" : "settings"}</button>
          {settingsPage === "passwords" && <>
            <PasswordDirectory summary={summary} open={openPasswordTarget} hidden={!!passwordTarget} />
            {passwordTarget && <PasswordProtection key={lockKey(passwordTarget.scope)} scope={passwordTarget.scope} label={passwordTarget.label} />}
          </>}
          {settingsPage === "captions" && <><CaptionPreferenceSettings /><CaptionServiceSettings /></>}
          {settingsPage === "updates" && <UpdateSettings />}
          {settingsPage === "data" && <><p>Remove recognition data from this library. This cannot be undone.</p>
            <button className="btn danger" onClick={() => set({ modal: "Clear people" })}>Clear people and face data…</button>
            {!__OFFLINE__ && <button className="btn danger" onClick={() => set({ modal: "Clear pets" })}>Clear pet data…</button>}</>}
        </>}
      </>}
      {modal === "Clear people" && <><p>Delete all names, manual tags, detected faces, embeddings and pending matches? This cannot be undone.</p>
        <button className="btn danger" onClick={async () => { await commit(api.call("clearFaces", null), "People cleared"); navigate("People") }}>Delete all face data</button></>}
      {modal === "Clear pets" && <><p>Delete pet names, detections, embeddings and suggested matches from this library?</p>
        <button className="btn danger" disabled={!!job} onClick={async () => { await commit(api.call("clearPets", null), "Pets cleared"); navigate("Pets") }}>Delete all pet data</button></>}
      {reviewing && (group ? <>
        <GroupFaces key={group.id} group={group} />
        <section className="group-settings" aria-label={pets ? "Pet settings" : "Person settings"}>
          <h3>Name or merge</h3>
          {field(pets ? "Pet name" : "Person name")}
          <button disabled={!name.trim() || !!job} className="btn primary" onClick={async () => {
            try { await api.call("rename", { id: group.id, name }); await refresh(); edit(""); notify("Name saved") } catch (e) { notify(e) }
          }}>Save name</button>
          <p>Merge this entire group into another {group.species || "person"}. All photos will move to that group.</p>{picker}
          <button className="btn" disabled={!target || !!job} onClick={async () => { await commit(api.call("merge", { from: group.id, to: target }), "Groups merged"); navigate(pets ? "Pets" : "People") }}>Merge groups</button>
        </section>
        {!pets && <PasswordProtection scope={{ kind: "person", id: group.id }} label="Person" />}
      </> : <p>This group is empty.</p>)}
      {modal === "Add person" && detail && <>{field("New person")}{picker}
        <button className="btn primary" disabled={!target && !name.trim()} onClick={() => commit(api.call("tag", { id: detail.id, person: target || name }), "Person added")}>Add person</button></>}
      {modal === "Add to album" && summary.albums.map(a => <button className="btn" key={a.id} onClick={() => requireUnlock({ kind: "album", id: a.id }, () => {
        void commit(api.call("membership", { album: a.id, ids: selection, add: true }), "Added to " + a.name).catch(notify)
      })}>{a.name}</button>)}
      {modal === "Move to album" && query.album && <>
        <p>Move {selection.length} {selection.length === 1 ? "item" : "items"} from this album to another. Original files stay where they are.</p>
        {summary.albums.filter(a => a.id !== query.album).map(a => <button className="btn" key={a.id} disabled={!!job} onClick={() => requireUnlock({ kind: "album", id: a.id }, () => {
          const ids = [...selection], source = query.album!
          void (async () => {
            try {
              await api.call("membership", { album: a.id, ids, add: true })
              await api.call("membership", { album: source, ids, add: false })
              set({ modal: undefined })
              await refresh()
              await search({ ...query })
              notify("Moved to " + a.name)
            } catch (error) { notify(error) }
          })()
        })}>{a.name}</button>)}
      </>}
      {(modal === "New album" || modal === "Add to album") && <>{field("New album name")}
        <button className="btn primary" disabled={!name.trim()} onClick={async () => {
          const album = await api.call("album", name)
          await commit(modal === "Add to album" ? api.call("membership", { album, ids: selection, add: true }) : Promise.resolve(), "Album created")
        }}>Create album{modal === "Add to album" ? " and add selection" : ""}</button></>}
      {modal === "Delete album" && <><p>Photos will remain in your library.</p><button className="btn danger" onClick={async () => {
        await commit(api.call("deleteAlbum", query.album!), "Album deleted"); navigate("Albums")
      }}>Delete album</button></>}
    </div></Dialog.Popup></Dialog.Viewport></Dialog.Portal></Dialog.Root>
}
