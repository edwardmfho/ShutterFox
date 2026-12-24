import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import sharp from "sharp"
import type { InferenceSession } from "onnxruntime-node"
import type { Repository } from "../db/repository"
import type { Job, PetSpecies } from "../shared/contracts"
import { petModels } from "../shared/petModels"
import { nearest, unit } from "./recognition"

const detectorSize = 512, cropSize = 224, classes = 91, queries = 300, embeddingSize = 512
const detectionThreshold = 0.5, matchThreshold = 0.8
const mean = [0.485, 0.456, 0.406], deviation = [0.229, 0.224, 0.225]
const modelPaths = (directory: string) => petModels.map(model => join(directory, model.file))
export type ScanPets = (hash: string, photo: number) => Promise<number | undefined>

function imagenet(rgb: Buffer) {
  const input = new Float32Array(rgb.length)
  const pixels = rgb.length / 3
  for (let i = 0; i < pixels; i++) {
    for (let channel = 0; channel < 3; channel++) {
      input[channel * pixels + i] = (rgb[i * 3 + channel] / 255 - mean[channel]) / deviation[channel]
    }
  }
  return input
}

function petBoxes(boxes: Float32Array, logits: Float32Array, width: number, height: number) {
  if (boxes.length !== queries * 4 || logits.length !== queries * classes) throw Error("Unexpected pet detector output")
  const detections: { species: PetSpecies, score: number, left: number, top: number, width: number, height: number }[] = []
  for (let query = 0; query < queries; query++) {
    const start = query * classes
    let best = 0
    for (let index = 1; index < classes; index++) {
      if (logits[start + index] > logits[start + best]) best = index
    }
    if (best !== 17 && best !== 18) continue
    const score = 1 / (1 + Math.exp(-logits[start + best]))
    if (!(score > detectionThreshold)) continue
    const [x, y, w, h] = boxes.subarray(query * 4, query * 4 + 4)
    const left = Math.max(0, Math.floor((x - w / 2) * width)), top = Math.max(0, Math.floor((y - h / 2) * height))
    const right = Math.min(width, Math.ceil((x + w / 2) * width)), bottom = Math.min(height, Math.ceil((y + h / 2) * height))
    if (!(right - left >= 12 && bottom - top >= 12)) continue
    detections.push({ species: best === 17 ? "cat" : "dog", score, left, top, width: right - left, height: bottom - top })
  }
  return detections.sort((a, b) => b.score - a.score)
}

export async function openPetRecognition(repo: Repository, root: string, stop: () => boolean, modelDirectory: string) {
  if (__OFFLINE__) throw Error("Pet scanning requires the full build of ShutterFox")
  const paths = modelPaths(modelDirectory)
  if (!paths.every(path => existsSync(path))) throw Error("ShutterFox could not find the pet recognition models")
  const [detectorPath, encoderPath] = paths
  const ort: typeof import("onnxruntime-node") = require("onnxruntime-node")
  const load = (path: string) => ort.InferenceSession.create(path, { executionProviders: ["cpu"], intraOpNumThreads: 2 })
  const detector = await load(detectorPath)
  let encoder: InferenceSession | undefined
  const close = async () => {
    try { await detector.release() } finally { await encoder?.release() }
  }
  try {
    const recogniser = encoder = await load(encoderPath)
    const groups = { cat: new Map<number, Float32Array>(), dog: new Map<number, Float32Array>() }
    for (const { id, species, embedding } of repo.all<{ id: number, species: PetSpecies, embedding: Uint8Array | null }>(`
      SELECT g.id,g.species,coalesce(
       (SELECT embedding FROM faces WHERE person=g.id AND hidden=0 AND embedding IS NOT NULL ORDER BY id LIMIT 1),
       (SELECT embedding FROM faces WHERE suggestion=g.id AND hidden=0 AND embedding IS NOT NULL ORDER BY id LIMIT 1)
      ) embedding FROM people g WHERE g.species IS NOT NULL ORDER BY g.id`)) {
      if (embedding?.byteLength === embeddingSize * Float32Array.BYTES_PER_ELEMENT) {
        groups[species].set(id, new Float32Array(Uint8Array.from(embedding).buffer))
      }
    }
    const tensor = (rgb: Buffer, size: number) => new ort.Tensor("float32", imagenet(rgb), [1, 3, size, size])
    const scan: ScanPets = async (hash, photo) => {
      if (stop()) return
      const { data, info } = await sharp(join(root, "thumbs", hash + ".jpg")).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true })
      const image = sharp(data, { raw: info })
      const resized = await image.clone().resize(detectorSize, detectorSize, { fit: "fill" }).raw().toBuffer()
      const out = await detector.run({ input: tensor(resized, detectorSize) })
      const boxes = petBoxes(out.dets.data as Float32Array, out.labels.data as Float32Array, info.width, info.height)
      const files: string[] = []
      const matches: { species: PetSpecies, embedding: Float32Array, crop: string, best: number, score: number }[] = []
      const used = new Set<number>()
      let saved = false
      try {
        for (const { species, left, top, width, height } of boxes) {
          if (stop()) return
          const patch = await image.clone().extract({ left, top, width, height }).resize(cropSize, cropSize, { fit: "fill" }).raw().toBuffer()
          const result = await recogniser.run({ input: tensor(patch, cropSize) })
          const data = result.embedding.data
          if (!(data instanceof Float32Array) || data.length !== embeddingSize) throw Error("Unexpected pet recognition output")
          const embedding = unit(data, "pet")
          const crop = randomBytes(32).toString("hex"), file = join(root, "pets", crop + ".jpg")
          files.push(file)
          await sharp(patch, { raw: { width: cropSize, height: cropSize, channels: 3 } }).jpeg().toFile(file)
          const match = nearest(groups[species], embedding, used, matchThreshold)
          if (match.best) used.add(match.best)
          matches.push({ species, embedding, crop, ...match })
        }
        if (stop()) return
        const added = repo.transaction(() => {
          const newGroups: { id: number, species: PetSpecies, embedding: Float32Array }[] = []
          for (const m of matches) {
            const group = m.best || repo.run("INSERT INTO people(species) VALUES(?)", m.species)
            if (!m.best) newGroups.push({ id: group, species: m.species, embedding: m.embedding })
            repo.run("INSERT INTO faces(photo,suggestion,score,embedding,crop) VALUES(?,?,?,?,?)", photo, group,
              m.best ? m.score : null, Buffer.from(m.embedding.buffer), m.crop)
          }
          repo.run("UPDATE photos SET pets_scanned=1 WHERE id=?", photo)
          return newGroups
        })
        saved = true
        for (const group of added) groups[group.species].set(group.id, group.embedding)
        return matches.length
      } finally {
        if (!saved) await Promise.allSettled(files.map(file => rm(file, { force: true })))
      }
    }
    return { scan, close }
  } catch (error) {
    await close()
    throw error
  }
}

export async function recognisePets(repo: Repository, root: string, report: (job: Job) => void, stop: () => boolean, modelDirectory: string) {
  const { scan, close } = await openPetRecognition(repo, root, stop, modelDirectory)
  try {
    const { total } = repo.one<{ total: number }>("SELECT count(*) total FROM photos WHERE pets_scanned=0")
    let done = 0, count = 0, failed = 0, after = 0, issue = ""
    while (!stop()) {
      const [photo] = repo.all<{ id: number, hash: string }>("SELECT id,hash FROM photos WHERE pets_scanned=0 AND id>? ORDER BY id LIMIT 1", after)
      if (!photo) break
      after = photo.id
      report({ kind: "scan", done: done + failed, total, message: count + " pets found" })
      try {
        const found = await scan(photo.hash, photo.id)
        if (found === undefined) break
        count += found
        done++
      } catch (error) {
        failed++
        issue = (error as Error).message
      }
    }
    return `${stop() ? "Stopped · " : ""}${done} ${done === 1 ? "photo" : "photos"} scanned · ${count} ${count === 1 ? "pet" : "pets"} found${failed ? ` · ${failed} failed. ${issue}` : ""}`
  } finally { await close() }
}
