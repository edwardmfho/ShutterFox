import sharp from "sharp"
import { join } from "node:path"
import { existsSync } from "node:fs"
import { rm } from "node:fs/promises"
import { randomBytes } from "node:crypto"
import type { Repository } from "../db/repository"
import type { Job } from "../shared/contracts"
import { faceModels } from "../shared/faceModels"

type Box = { x: number, y: number, w: number, h: number, score: number, points: number[] }
type Outputs = Record<string, { data: Float32Array }>
const side = 640
function overlap(a: Box, b: Box) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return w * h / (a.w * a.h + b.w * b.h - w * h)
}
// Decode YuNet's three feature maps and suppress overlapping detections.
export function detect(out: Outputs) {
  const boxes: Box[] = []
  for (const stride of [8, 16, 32]) {
    const n = side / stride, cls = out["cls_" + stride].data, obj = out["obj_" + stride].data
    const box = out["bbox_" + stride].data, kps = out["kps_" + stride].data
    for (let i = 0; i < n * n; i++) {
      const score = Math.sqrt(Math.max(0, cls[i]) * Math.max(0, obj[i]))
      if (score < 0.85) continue
      const col = i % n, row = Math.floor(i / n)
      const w = Math.exp(box[i * 4 + 2]) * stride, h = Math.exp(box[i * 4 + 3]) * stride
      const points = Array.from({ length: 10 }, (_, k) => (kps[i * 10 + k] + (k % 2 ? row : col)) * stride)
      boxes.push({ x: (box[4 * i] + col) * stride - w / 2, y: (box[4 * i + 1] + row) * stride - h / 2, w, h, score, points })
    }
  }
  const kept: Box[] = []
  for (const box of boxes.sort((a, b) => b.score - a.score)) {
    if (kept.every(other => overlap(other, box) < 0.3)) kept.push(box)
  }
  return kept
}
// Fit a least-squares similarity transform from SFace's five canonical landmarks
// into the source, then sample the aligned 112px RGB patch.
export function align(rgb: Buffer, points: number[]) {
  const ref = [38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041]
  const mean = (v: number[], axis: number) => v.reduce((s, n, i) => s + (i % 2 === axis ? n / 5 : 0), 0)
  const x = mean(ref, 0), y = mean(ref, 1), u = mean(points, 0), v = mean(points, 1)
  let a = 0, b = 0, d = 0
  for (let i = 0; i < 10; i += 2) {
    const dx = ref[i] - x, dy = ref[i + 1] - y
    a += dx * (points[i] - u) + dy * (points[i + 1] - v)
    b += dx * (points[i + 1] - v) - dy * (points[i] - u)
    d += dx * dx + dy * dy
  }
  const patch = Buffer.alloc(112 * 112 * 3)
  for (let i = 0; i < 112 * 112; i++) {
    const dx = i % 112 - x, dy = Math.floor(i / 112) - y
    const px = Math.round(u + (a * dx - b * dy) / d), py = Math.round(v + (b * dx + a * dy) / d)
    if (px < 0 || px >= side || py < 0 || py >= side) continue
    const offset = (py * side + px) * 3
    for (let c = 0; c < 3; c++)patch[i * 3 + c] = rgb[offset + c]
  }
  return patch
}
function planar(rgb: Buffer, bgr: boolean) {
  const data = new Float32Array(rgb.length)
  for (let i = 0; i < rgb.length; i++)data[(bgr ? 2 - i % 3 : i % 3) * rgb.length / 3 + Math.floor(i / 3)] = rgb[i]
  return data
}
export function unit(v: Float32Array, subject = "face") {
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0))
  if (!norm || !Number.isFinite(norm)) throw Error("Invalid " + subject + " embedding")
  return v.map(n => n / norm)
}
export function nearest(groups: Map<number, Float32Array>, embedding: Float32Array, used?: Set<number>, minimum = 0.42) {
  let best = 0, score = minimum
  for (const [id, v] of groups) {
    if (used?.has(id)) continue
    let dot = 0
    for (let i = 0; i < v.length; i++)dot += v[i] * embedding[i]
    if (dot > score) { score = dot; best = id }
  }
  return { best, score }
}
export type ScanPhoto = (hash: string, savePhoto: () => number) => Promise<number | undefined>

export async function withRecognition<T>(
  repo: Repository, root: string, stop: () => boolean, run: (scan: ScanPhoto) => Promise<T>, modelDirectory = join(root, "models")
) {
  const models = faceModels.map(model => join(modelDirectory, model.file))
  if (!models.every(path => existsSync(path))) throw Error("ShutterFox could not find the YuNet and SFace models")
  if (__OFFLINE__) throw Error("Install ONNX Runtime and build the full version to scan")
  const ort = require("onnxruntime-node")
  const load = (path: string) => ort.InferenceSession.create(path, { executionProviders: ["cpu"], intraOpNumThreads: 2 })
  const detector = await load(models[0])
  let encoder
  try {
    encoder = await load(models[1])
    const groups = new Map<number, Float32Array>()
    for (const { id, embedding } of repo.all<{ id: number, embedding: Uint8Array | null }>(`
      SELECT g.id,coalesce(
       (SELECT embedding FROM faces WHERE person=g.id AND hidden=0 AND embedding IS NOT NULL ORDER BY id LIMIT 1),
       (SELECT embedding FROM faces WHERE suggestion=g.id AND hidden=0 AND embedding IS NOT NULL ORDER BY id LIMIT 1)
      ) embedding FROM people g WHERE g.species IS NULL ORDER BY g.id`)) {
      if (embedding) groups.set(id, new Float32Array(Uint8Array.from(embedding).buffer))
    }
    const recogniser = encoder
    return await run(async (hash, savePhoto) => {
      if (stop()) return
      const crops: string[] = []
      let saved = false
      try {
        const rgb = await sharp(join(root, "thumbs", hash + ".jpg")).resize(side, side, { fit: "contain" }).removeAlpha().toColourspace("srgb").raw().toBuffer()
        const out = await detector.run({ [detector.inputNames[0]]: new ort.Tensor("float32", planar(rgb, true), [1, 3, side, side]) })
        const matches: { embedding: Float32Array, crop: string, best: number, score: number }[] = []
        const used = new Set<number>()
        for (const box of detect(out)) {
          if (stop()) return
          const patch = align(rgb, box.points)
          const result = await recogniser.run({ [recogniser.inputNames[0]]: new ort.Tensor("float32", planar(patch, false), [1, 3, 112, 112]) })
          const embedding = unit(result[recogniser.outputNames[0]].data)
          const crop = randomBytes(32).toString("hex")
          const path = join(root, "faces", crop + ".jpg")
          crops.push(path)
          await sharp(patch, { raw: { width: 112, height: 112, channels: 3 } }).jpeg().toFile(path)
          const match = nearest(groups, embedding, used)
          if (match.best) used.add(match.best)
          matches.push({ embedding, crop, ...match })
        }
        if (stop()) return
        const newGroups = new Map<number, Float32Array>()
        repo.transaction(() => {
          const photo = savePhoto()
          for (const m of matches) {
            const group = m.best || repo.run("INSERT INTO people DEFAULT VALUES")
            if (!m.best) newGroups.set(group, m.embedding)
            repo.run("INSERT INTO faces(photo,suggestion,score,embedding,crop) VALUES(?,?,?,?,?)", photo, group,
              m.best ? m.score : null, Buffer.from(m.embedding.buffer), m.crop)
          }
          repo.run("UPDATE photos SET scanned=1 WHERE id=?", photo)
        })
        saved = true
        for (const [id, embedding] of newGroups) groups.set(id, embedding)
        return matches.length
      } finally {
        if (!saved) await Promise.allSettled(crops.map(path => rm(path, { force: true })))
      }
    })
  } finally {
    try { await detector.release() } finally { await encoder?.release() }
  }
}

export function recognise(repo: Repository, root: string, report: (job: Job) => void, stop: () => boolean, modelDirectory?: string) {
  return withRecognition(repo, root, stop, async scan => {
    const { total } = repo.one<{ total: number }>("SELECT count(*) total FROM photos WHERE scanned=0")
    let done = 0, count = 0
    while (!stop()) {
      const [p] = repo.all<{ id: number, hash: string }>("SELECT id,hash FROM photos WHERE scanned=0 ORDER BY id LIMIT 1")
      if (!p) break
      report({ kind: "scan", done, total, message: count + " faces found" })
      const found = await scan(p.hash, () => p.id)
      if (found === undefined) break
      count += found
      done++
    }
    return (stop() ? "Stopped · " : "") + done + " photos scanned · " + count + " faces found"
  }, modelDirectory)
}
