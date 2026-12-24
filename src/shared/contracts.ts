import { z } from "zod"
import type { MediaKind } from "./media"
import { photoCursor } from "./sharing"
import type { ShareAction, ShareInput, ShareOutput } from "./sharing"

declare global {
  const __OFFLINE__: boolean
  interface Window { still: Bridge }
}

const id = z.number().int().positive()
const name = z.string().trim().min(1).max(120)
const ids = z.array(id).min(1).max(10000)
const faceCursor = z.object({ pending: z.union([z.literal(0), z.literal(1)]), id })
const query = z.object({
  search: z.string().max(256), sort: z.enum(["new", "old", "name", "recent", "relevance"]),
  filter: z.enum(["all", "faces", "pets", "captioned", "empty", "fav", "videos", "gifs", "photos", "pickerPhotos"]),
  album: id.optional(), person: id.optional(), pet: id.optional(), folder: z.string().max(32768).optional(),
  excludeAlbum: id.optional(),
  favourites: z.boolean().optional(), empty: z.boolean().optional(),
  after: photoCursor.optional()
}).strict()
export const captionPreferences = z.object({
  timing: z.enum(["manual", "afterImport"]),
  detail: z.enum(["brief", "standard", "detailed"])
}).strict()
export type CaptionPreferences = z.infer<typeof captionPreferences>
export const captionSource = z.enum(["ollama", "geminiApi", "openaiApi", "geminiCli", "codexCli"])
export type CaptionSource = z.infer<typeof captionSource>
export const defaultCaptionPreferences: CaptionPreferences = { timing: "manual", detail: "brief" }

export const lockScope = z.object({ kind: z.enum(["app", "album", "person"]), id: id.optional() }).strict().refine(value => value.kind === "app" ? value.id === undefined : value.id !== undefined)
export type LockScope = z.infer<typeof lockScope>
export type LockStatus = { keychain: boolean, locked: string[], configured: string[], hints: Record<string, string> }
export const lockKey = (scope: LockScope) => scope.kind + ":" + (scope.id ?? "app")

export const requests = {
  lockStatus: z.null(), unlock: z.object({ scope: lockScope, password: z.string().min(1).max(1024) }).strict(),
  configureLock: z.object({ scope: lockScope, password: z.string().min(1).max(1024).nullable(), current: z.string().max(1024), hint: z.string().trim().max(200).optional() }).strict(),
  lock: lockScope,
  page: query, details: id, summary: z.null(), folders: z.null(), history: z.null(),
  shortcutHelp: z.null(), checkForUpdate: z.null(), openReleases: z.null(),
  iphoneStart: z.null(), iphoneStop: z.null(), iphoneStatus: z.null(),
  videoPreview: id,
  pick: z.object({ source: z.enum(["files", "folder"]), album: id.optional() }).strict(),
  drop: z.object({ paths: z.array(z.string().max(32768)).min(1).max(10000), album: id.optional() }).strict(),
  caption: z.object({ id, caption: z.string().max(8192) }),
  captionModels: z.null(), installCaptionModel: z.null(), getOllama: z.null(),
  captionConnection: z.null(), setCaptionSource: captionSource,
  setCaptionKey: z.object({ provider: z.enum(["geminiApi", "openaiApi"]), key: z.string().trim().max(4096) }).strict(),
  setCaptionModel: z.string().min(1).max(600).regex(/^[\w./:-]+$/).nullable(),
  captionPreferences: z.null(), setCaptionPreferences: captionPreferences,
  generateCaptions: z.union([z.literal("missing"), z.object({ ids }).strict(), z.object({ album: id }).strict()]),
  setCaptionPaused: z.boolean(),
  favourite: id, gifPicker: id,
  keywords: z.object({ id, keywords: z.array(name).max(50) }).strict(),
  deletePhotos: ids,
  album: name, deleteAlbum: id, membership: z.object({ ids, album: id, add: z.boolean() }),
  scan: z.null(), scanPets: z.null(), clearFaces: z.null(), clearPets: z.null(),
  groupFaces: z.object({ group: id, after: faceCursor.optional() }),
  hiddenFaces: z.object({ after: id.optional(), pets: z.boolean().optional() }),
  restoreFace: id,
  confirmGroup: id,
  hideGroup: id,
  moveFaces: z.object({ group: id, faces: ids, to: z.union([id, z.enum(["new", "hidden"]), z.null()]) }),
  rename: z.object({ id, name }), merge: z.object({ from: id, to: id }),
  assign: z.object({ face: id, person: z.union([id, z.literal("new"), z.null()]) }),
  tag: z.object({ id, person: z.union([id, name]) }),
  createFolder: name, connect: z.null(), disconnect: z.null(), driveStatus: z.null(), destinations: z.null(), cancel: z.null(),
  driveSetupLink: z.enum(["project", "api", "consent", "clients"]),
  export: z.object({
    ids, format: z.enum(["json", "csv", "copy", "xmp", "preview", "drive"]),
    strip: z.boolean(), folder: z.string().regex(/^[\w-]{1,256}$/).optional()
  }).strict()
}
export type Action = keyof typeof requests
export type Input<K extends Action> = z.infer<(typeof requests)[K]>
export type Query = Input<"page">
export type Photo = { id: number, name: string, hash: string, taken: number, imported: number, favourite: number, gifPicker: number, caption: string, faces: number, petCount: number, bytes: number, kind: MediaKind, duration: number | null }
export type PetSpecies = "cat" | "dog"
export type Person = { id: number, name: string, count: number, pending: number, avatar: string | null, species: PetSpecies | null }
export type Face = { id: number, person: number | null, name: string | null, crop: string | null, photo: number, species: PetSpecies | null }
export type FacePreview = { id: number, crop: string | null, name: string, hash: string }
export type GroupFace = FacePreview & z.infer<typeof faceCursor>
export type Details = Photo & { path: string, width: number, height: number, tags: Record<string, unknown>, albums: number[], labels: Face[], pets: Face[], unclassified: { faces: number, pets: number } }
export type Summary = { total: number, fav: number, empty: number, albums: { id: number, name: string, count: number, hash: string | null }[], people: Person[], pending: number, hidden: number,
  pets: Person[], pendingPets: number, hiddenPets: number }
export type Change = { added: number, duplicates: number, errors: number, issue: string, facesFound?: number, petsFound?: number, petScanIssue?: string, addedToAlbum?: number, captions?: CaptionResult }
export type IPhoneStatus = { addresses: string[], port: number, code: string }
type JobProgress = { message: string, done: number, total?: number }
export type CaptionJob = JobProgress & { kind: "caption", state: "running" | "pausing" | "paused" }
export type Job = CaptionJob | (JobProgress & { kind: "import" | "scan" | "export" | "model" | "preview" })
export type CaptionHardware = { memory: number, threads: number }
export type CaptionModel = { name: string, bytes: number, disableThinking: boolean }
export type MenuShortcut = { label: string, accelerator: string }
type CaptionResult = { saved: number, failed: number, cancelled: boolean, issue?: string, needsSetup?: boolean,
  unclassified?: { faces: number, pets: number } }
export type Result = {
  page: { rows: Photo[], next?: Query["after"] }, details: Details, summary: Summary,
  shortcutHelp: { gifPickerAvailable: boolean, menus: { label: string, shortcuts: MenuShortcut[] }[] },
  checkForUpdate: { current: string, latest: string, available: boolean },
  iphoneStart: IPhoneStatus | null, iphoneStatus: IPhoneStatus | null,
  folders: { folder: string, count: number }[], history: { id: number, created: number, format: string, name: string, status: string, destination: string, photo: number, strip: number }[],
  groupFaces: { faces: GroupFace[], next?: z.infer<typeof faceCursor> },
  hiddenFaces: { faces: FacePreview[], next?: number },
  createFolder: { id: string, name: string }, connect: boolean, driveStatus: { connected: boolean }, destinations: { id: string, name: string }[], pick: Change | null, drop: Change, album: number,
  scan: string, scanPets: string, export: string,
  videoPreview: boolean,
  installCaptionModel: string | null,
  captionPreferences: CaptionPreferences,
  captionConnection: { source: CaptionSource, keys: { geminiApi: boolean, openaiApi: boolean } },
  captionModels: {
    selected: string | null, automatic?: string, recommended: string, downloadGB: number,
    hardware: CaptionHardware, models: CaptionModel[], issue?: string
  },
  generateCaptions: CaptionResult, lockStatus: LockStatus
}
export type Output<K extends Action> = K extends keyof Result ? Result[K] : void
export interface Bridge {
  call<K extends Exclude<Action, "drop">>(key: K, input: Input<K>): Promise<Output<K>>
  share<K extends ShareAction>(key: K, input: ShareInput<K>): Promise<ShareOutput<K>>
  onShareReset(listener: () => void): () => void
  dragSharedFile(token: string): void
  drop(files: File[], album?: number): Promise<Change>
  progress(listener: (job: Job | null) => void): () => void
}
