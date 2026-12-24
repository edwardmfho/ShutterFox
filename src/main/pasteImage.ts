import { execFile } from "node:child_process"
import { join } from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)
export type PasteTarget = () => Promise<boolean>

async function run(file: string, args: string[]) {
  const { stdout } = await exec(file, args, { windowsHide: true, timeout: 2000, maxBuffer: 16_384 })
  return stdout.trim()
}

const macPaste = `
ObjC.import("AppKit");
function run(args) {
  const pid = Number($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier);
  if (!args.length) return String(pid);
  if (pid !== Number(args[0])) return "";

  ObjC.import("CoreGraphics");
  if (!$.CGPreflightPostEventAccess()) {
    $.CGRequestPostEventAccess();
    return "";
  }
  const vKey = 9;
  const down = $.CGEventCreateKeyboardEvent(null, vKey, true);
  const up = $.CGEventCreateKeyboardEvent(null, vKey, false);
  $.CGEventSetFlags(down, $.kCGEventFlagMaskCommand);
  $.CGEventSetFlags(up, $.kCGEventFlagMaskCommand);
  $.CGEventPostToPid(pid, down);
  $.CGEventPostToPid(pid, up);
  return "sent";
}`

const windowsFocus = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
function Get-EditorTarget {
  $element = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($null -ne $element) {
    $id = $element.GetRuntimeId() -join '.'
    "$($element.Current.ProcessId):$id"
  }
}
`

function runPowerShell(script: string) {
  const executable = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
  const encoded = Buffer.from(script, "utf16le").toString("base64")
  return run(executable, ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded])
}

export async function capturePasteTarget(): Promise<PasteTarget | undefined> {
  try {
    if (process.platform === "darwin") {
      const args = ["-l", "JavaScript", "-e", macPaste]
      const pid = await run("/usr/bin/osascript", args)
      if (/^[1-9]\d*$/.test(pid) && Number(pid) !== process.pid) {
        return async () => await run("/usr/bin/osascript", [...args, pid]) === "sent"
      }
    }
    if (process.platform === "win32") {
      const target = await runPowerShell(windowsFocus + "Get-EditorTarget")
      if (/^[1-9]\d*:-?\d+(?:\.-?\d+)*$/.test(target) && Number(target.split(":")[0]) !== process.pid) {
        return async () => await runPowerShell(windowsFocus + `
Add-Type -AssemblyName System.Windows.Forms
if ((Get-EditorTarget) -eq '${target}') {
  [System.Windows.Forms.SendKeys]::SendWait('^v')
  'sent'
}`) === "sent"
      }
    }
    if (process.platform === "linux" && process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE !== "wayland") {
      const focusedWindow = () => run("xdotool", ["getwindowfocus"])
      const target = await focusedWindow()
      if (/^[1-9]\d*$/.test(target)) return async () => {
        if (await focusedWindow() !== target) return false
        await run("xdotool", ["key", "--clearmodifiers", "ctrl+v"])
        return true
      }
    }
  } catch { /* The clipboard and dragging remain available when the desktop cannot identify a paste target. */ }
}
