import { z } from "zod"

export const gifPickerAccelerator = "CommandOrControl+Alt+G"
export const gifPickerSize = { width: 500, compactHeight: 48, maxHeight: 320 } as const

const id = z.number().int().positive()
export const photoCursor = z.object({
  key: z.union([z.number(), z.string().max(1024)]), id, embeddingLimit: z.number().int().nonnegative().optional()
})
const onlineId = z.object({ source: z.literal("online"), id }).strict()
const localSource = z.enum(["gifs", "photos"])
const term = z.string().trim().max(256)
const search = z.union([
  z.object({ source: z.literal("online"), term: term.min(1), offset: z.number().int().min(0).max(1000).optional() }).strict(),
  z.object({ source: localSource, term, after: photoCursor.optional() }).strict()
])
const item = z.union([onlineId, z.object({ source: localSource, id }).strict()])

export const shareRequests = {
  open: z.null(), close: z.null(),
  resize: z.number().int().min(gifPickerSize.compactHeight).max(gifPickerSize.maxHeight),
  settings: z.null(), allowPhotos: z.boolean(),
  search, prepare: item, copy: z.uuid(), insert: z.uuid(), copyLink: onlineId, viewSource: onlineId
}
export type ShareAction = keyof typeof shareRequests
export type ShareInput<K extends ShareAction> = z.infer<(typeof shareRequests)[K]>
export type ShareItem = ShareInput<"prepare"> & { name: string, preview: string }
export type SharePage = { items: ShareItem[], next?: ShareInput<"search"> }
type Responses = {
  settings: { photosAllowed: boolean, shortcut?: string },
  allowPhotos: boolean, search: SharePage, prepare: { token: string, draggable: boolean, insertable: boolean },
  insert: boolean
}
export type ShareOutput<K extends ShareAction> = K extends keyof Responses ? Responses[K] : void
