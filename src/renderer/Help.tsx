import { useEffect, useRef, useState, type ReactNode } from "react"
import type { Result } from "../shared/contracts"
import { gifPickerAccelerator } from "../shared/sharing"
import { api } from "./store"

const mac = navigator.platform.startsWith("Mac")
export const primaryModifier = mac ? "Command" : "Ctrl"
const keyNames: Record<string, string> = {
  commandorcontrol: primaryModifier, cmdorctrl: primaryModifier, cmd: "Command", control: "Ctrl",
  alt: mac ? "Option" : "Alt", plus: "+"
}

function Keys({ accelerator }: { accelerator: string }) {
  return <span className="shortcut-keys">{accelerator.split("+").map((key, index) =>
    <kbd key={index}>{keyNames[key.toLowerCase()] ?? key}</kbd>)}</span>
}

function Shortcut({ label, accelerator, alternative, children }: { label: string, accelerator: string, alternative?: string, children?: ReactNode }) {
  return <div className="shortcut-row">
    <dt>{label}{children && <small>{children}</small>}</dt>
    <dd><Keys accelerator={accelerator} />{alternative && <>or <Keys accelerator={alternative} /></>}</dd>
  </div>
}

export function Help() {
  const [info, setInfo] = useState<Result["shortcutHelp"]>()
  const [failed, setFailed] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    title.current?.focus()
    void api.call("shortcutHelp", null).then(setInfo).catch(() => setFailed(true))
  }, [])

  return <>
    <header className="header"><h1 ref={title} tabIndex={-1}>Keyboard shortcuts</h1></header>
    <div className="view help-page">
      <div className="shortcut-groups">
        <section className="shortcut-group"><h2>Library and GIF picker</h2><dl>
          <Shortcut label="Focus search" accelerator="CommandOrControl+K">When a search field is visible</Shortcut>
          <Shortcut label="Save caption" accelerator="CommandOrControl+Enter">While editing a caption</Shortcut>
          <Shortcut label="View a photo" accelerator="Double Click">In any photo gallery, or click the inspector preview</Shortcut>
          <Shortcut label="Previous or next photo" accelerator="←" alternative="→">In the photo viewer; arrows on screen also work</Shortcut>
          <Shortcut label="Toggle favourite" accelerator="F">In the photo viewer</Shortcut>
          <Shortcut label="Add to album" accelerator="A">In the photo viewer</Shortcut>
          <Shortcut label="Edit tags" accelerator="T">In the photo viewer</Shortcut>
          <Shortcut label="Remove from library" accelerator="Delete">In the photo viewer; confirmation required and original files remain</Shortcut>
          <Shortcut label="Toggle an item’s selection" accelerator="CommandOrControl+Click">In the gallery</Shortcut>
          <Shortcut label="Open GIF picker" accelerator={gifPickerAccelerator}>
            {info?.gifPickerAvailable === false ? "Shortcut unavailable on this desktop. Open GIF picker from the sidebar." : "From any app while ShutterFox is running"}
          </Shortcut>
          <Shortcut label="Run GIF search" accelerator="Enter">While typing in the picker’s search field</Shortcut>
          <Shortcut label="Browse GIF results" accelerator="↑" alternative="↓">From search, move into results. Use all four arrow keys to browse; Up from the first row returns to search.</Shortcut>
          <Shortcut label="First or last GIF result" accelerator="Home" alternative="End" />
          <Shortcut label="Select a GIF result" accelerator="Enter" alternative="Space">Then Tab to the sharing actions</Shortcut>
        </dl></section>
        <section className="shortcut-group"><h2>Keyboard navigation</h2><dl>
          <Shortcut label="Move to the next control" accelerator="Tab" />
          <Shortcut label="Move to the previous control" accelerator="Shift+Tab" />
          <Shortcut label="Activate the focused button" accelerator="Enter" alternative="Space" />
          <Shortcut label="Close the dialog or GIF picker" accelerator="Esc" />
          {!mac && <Shortcut label="Show or hide the menu bar" accelerator="Alt" />}
        </dl></section>
        {info?.menus.map(menu => <section className="shortcut-group" key={menu.label}><h2>{menu.label}</h2><dl>
          {menu.shortcuts.map(({ label, accelerator }) => <Shortcut key={`${label}-${accelerator}`} label={label} accelerator={accelerator} />)}
        </dl></section>)}
      </div>
      {failed && <p role="status">Menu shortcuts are temporarily unavailable.</p>}
    </div>
  </>
}
