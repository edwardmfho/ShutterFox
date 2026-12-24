import { execFile } from "node:child_process"
import { constants } from "node:fs"
import { lstat, mkdir, open, readdir } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

const exec = promisify(execFile)

// A fresh, protected ACL removes inherited and explicit grants to other accounts.
const windowsPermissions = `
$ErrorActionPreference = 'Stop'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
function Protect-Library([string]$path) {
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { throw 'Library links are not allowed' }
  $directory = $item.PSIsContainer
  if ($directory) {
    $acl = [System.Security.AccessControl.DirectorySecurity]::new()
    $inherit = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
  } else {
    $acl = [System.Security.AccessControl.FileSecurity]::new()
    $inherit = [System.Security.AccessControl.InheritanceFlags]::None
  }
  $acl.SetOwner($user)
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($identity in @($user, $system)) {
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
      $identity, 'FullControl', $inherit, 'None', 'Allow'))
  }
  if ($directory) { [System.IO.Directory]::SetAccessControl($path, $acl) }
  else { [System.IO.File]::SetAccessControl($path, $acl) }
  if ($directory) {
    foreach ($child in Get-ChildItem -LiteralPath $path -Force) { Protect-Library $child.FullName }
  }
}
Protect-Library $env:SHUTTERFOX_PRIVATE_LIBRARY
`

export async function privateLibrary(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (!(await lstat(root)).isDirectory()) throw Error("The library must be a regular directory")
  async function protect(path: string) {
    const info = await lstat(path)
    if ((!info.isDirectory() && !info.isFile()) || (info.isFile() && info.nlink !== 1))
      throw Error("Remove links or special files from the library before opening it: " + path)
    if (process.platform !== "win32") {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const current = await file.stat()
        if (current.ino !== info.ino || current.dev !== info.dev || current.uid !== process.getuid!())
          throw Error("The library must belong to the current user: " + path)
        await file.chmod(info.isDirectory() ? 0o700 : 0o600)
      } finally { await file.close() }
    }
    if (info.isDirectory()) for (const name of await readdir(path)) await protect(join(path, name))
  }
  await protect(root)
  if (process.platform === "win32") {
    const executable = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    await exec(executable, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(windowsPermissions, "utf16le").toString("base64")], {
      windowsHide: true, timeout: 300_000, env: { ...process.env, SHUTTERFOX_PRIVATE_LIBRARY: root }
    })
  }
}
