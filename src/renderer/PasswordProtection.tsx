import { useState } from "react"
import { api, get, navigate, notify, refresh, set, unlockTarget, useLibrary } from "./store"
import { lockKey, type LockScope } from "../shared/contracts"

function PasswordField({ label, value, onChange, autoComplete, autoFocus, required }: {
  label: string, value: string, onChange: (value: string) => void,
  autoComplete?: string, autoFocus?: boolean, required?: boolean
}) {
  const [visible, show] = useState(false)
  return <div className="password-field"><label>{label}<input type={visible ? "text" : "password"} autoComplete={autoComplete}
    autoFocus={autoFocus} required={required} value={value} onChange={e => onChange(e.target.value)} /></label>
    <button type="button" className="btn" aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
      aria-pressed={visible} onClick={() => show(!visible)}>{visible ? "Hide" : "Show"}</button></div>
}

export function LockScreen({ scope }: { scope: LockScope }) {
  const [password, change] = useState("")
  const [error, fail] = useState("")
  const hint = useLibrary(s => s.locks?.hints[lockKey(scope)])
  const app = scope.kind === "app"
  return <div className="lock-screen"><form onSubmit={async e => {
    e.preventDefault()
    try {
      if (app) {
        await api.call("unlock", { scope, password })
        set({ locks: await api.call("lockStatus", null) })
        await refresh()
        navigate("All photos")
      } else await unlockTarget(password)
    } catch (error) { fail(String(error)) }
  }}><h2>{app ? "Unlock ShutterFox" : "Unlock " + scope.kind}</h2>
    {hint && <p className="password-hint">Hint: {hint}</p>}
    <PasswordField label="Password" autoFocus required autoComplete="current-password" value={password} onChange={change} />
    {error && <p role="alert">{error}</p>}
    <button className="btn primary">Unlock</button>
    {!app && <button type="button" className="btn" onClick={() => set({ lockTarget: undefined })}>Cancel</button>}
  </form></div>
}

export function PasswordProtection({ scope, label }: { scope: LockScope, label: string }) {
  const locks = useLibrary(s => s.locks)
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const [hint, setHint] = useState(() => locks?.hints[lockKey(scope)] ?? "")
  const [error, fail] = useState("")
  const [busy, setBusy] = useState(false)
  const configured = locks?.configured.includes(lockKey(scope))
  const locked = locks?.locked.includes(lockKey(scope))
  async function configure(remove: boolean) {
    setBusy(true); fail("")
    try {
      await api.call("configureLock", { scope, password: remove ? null : password, current, hint })
      set({ locks: await api.call("lockStatus", null) })
      setPassword(""); setCurrent(""); if (remove) setHint("")
      await refresh()
      notify(remove ? `${label} password removed` : `${label} password saved`)
    } catch (error) { fail(String(error)) } finally { setBusy(false) }
  }
  return <div className="password-settings"><h3>{label} password {configured ? "· on" : "· off"}</h3>
    <p>Passwords protect access in ShutterFox, not the original files or other views containing the same photos. {locks?.keychain ? "The verifier uses your system keychain." : "No system keychain is available; a salted password verifier is stored locally."}</p>
    {configured && <PasswordField label="Current password" autoComplete="current-password" value={current} onChange={setCurrent} />}
    <PasswordField label={configured ? "New password" : "Password"} autoComplete="new-password" value={password} onChange={setPassword} />
    <label>Password hint (optional, visible on the lock screen; do not include your password)
      <input type="text" maxLength={200} value={hint} onChange={e => setHint(e.target.value)} /></label>
    {error && <small role="alert">{error}</small>}
    <div className="flex gap-2 flex-wrap"><button className="btn" disabled={busy || !password || !!configured && !current} onClick={() => void configure(false)}>{configured ? "Change password" : "Enable password"}</button>
      {configured && <><button className="btn" disabled={busy || locked} onClick={async () => {
        await api.call("lock", scope)
        set({ locks: await api.call("lockStatus", null), modal: undefined })
        if (scope.kind !== "app") { await refresh(); navigate(scope.kind === "album" ? "Albums" : "People") }
        else set({ rows: [], detail: undefined, selection: [], summary: { ...get().summary, albums: [], people: [], pets: [] } })
      }}>Lock now</button>
      <button className="btn danger" disabled={busy || !current} onClick={() => void configure(true)}>Remove password</button></>}
    </div></div>
}
