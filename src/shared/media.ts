export const mediaTypes = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm"
} as const

export type MediaKind = "photo" | "gif" | "video"
export type MediaSource = { path: string, name: string, bytes: number, mtime: number }

export function mediaType(name: string) {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase()
  return name.includes(".") && Object.hasOwn(mediaTypes, extension) ? mediaTypes[extension as keyof typeof mediaTypes] : undefined
}
