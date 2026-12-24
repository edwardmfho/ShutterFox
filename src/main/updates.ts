const releases = "https://api.github.com/repos/edwardmfho/ShutterFox/releases/latest"
export const releasePage = "https://github.com/edwardmfho/ShutterFox/releases/latest"

function version(value: string) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+][\w.-]+)?$/.exec(value)
  if (!match) throw Error("Could not read the release version")
  return match.slice(1, 4).map(Number)
}

export async function checkForUpdate(current: string, fetchRelease: (url: string, options?: RequestInit) => Promise<Response> = fetch) {
  const response = await fetchRelease(releases, {
    headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw Error("Could not check GitHub releases (HTTP " + response.status + ")")
  const release: unknown = await response.json()
  if (!release || typeof release !== "object" || !("tag_name" in release) || typeof release.tag_name !== "string")
    throw Error("Could not read the latest GitHub release")
  const latest = version(release.tag_name)
  const installed = version(current)
  const available = latest.findIndex((part, index) => part !== installed[index])
  return { current, latest: release.tag_name, available: available !== -1 && latest[available] > installed[available] }
}
