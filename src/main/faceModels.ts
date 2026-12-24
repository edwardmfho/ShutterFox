import { createHash, randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import { z } from "zod"
import { faceModels } from "../shared/faceModels"
import { petModels } from "../shared/petModels"
import { textModel } from "../shared/textModel"

const source = "https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models"
const hub = "https://huggingface.co"
const zoo = "https://raw.githubusercontent.com/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models"
const modelSize = z.number().int().positive().max(256 * 1024 * 1024)
const hubModel = z.object({
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  siblings: z.array(z.object({
    rfilename: z.string(), size: modelSize.optional(), blobId: z.string().regex(/^[a-f0-9]{40}$/).optional(),
    lfs: z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/), size: modelSize }).optional()
  }))
})
type Download = (url: string, options: RequestInit) => Promise<Response>
type ModelFile = { url: string, bytes: number } & ({ sha256: string } | { blobId: string })

export function installFaceModels(root: string, signal: AbortSignal, report: (message: string) => void, download: Download) {
  return installModels(root, signal, report, download, faceModels, model => ({
    ...model, url: source + "/" + model.directory + "/" + model.file
  }))
}

export function installPetModels(root: string, signal: AbortSignal, report: (message: string) => void, download: Download) {
  return installHubModels(root, signal, report, download, petModels)
}

export function installTextModel(root: string, signal: AbortSignal, report: (message: string) => void, download: Download) {
  const files = [textModel.encoder, textModel.vocabulary].map(file => ({
    ...file, repo: textModel.repo, revision: textModel.revision
  }))
  return installHubModels(root, signal, report, download, files)
}

function installHubModels(
  root: string, signal: AbortSignal, report: (message: string) => void, download: Download,
  models: readonly { name: string, file: string, path: string, repo: string, revision: string }[]
) {
  return installModels(root, signal, report, download, models, async (model, options) => {
    const response = await download(`${hub}/api/models/${model.repo}/revision/${model.revision}?blobs=true`, options)
    if (response.status !== 200) {
      await response.body?.cancel()
      throw Error("Model registry returned HTTP " + response.status)
    }
    const metadata = hubModel.parse(await response.json())
    const file = metadata.siblings.find(file => file.rfilename === model.path)
    if (metadata.sha !== model.revision || !file) throw Error("Model registry returned unexpected file metadata")
    const url = `${hub}/${model.repo}/resolve/${model.revision}/${model.path}`
    if (file.lfs) return { url, bytes: file.lfs.size, sha256: file.lfs.sha256 }
    if (!model.path.endsWith(".onnx") && file.size && file.blobId) return { url, bytes: file.size, blobId: file.blobId }
    throw Error("Model registry returned incomplete file metadata")
  })
}

export async function stageBundledModels(root: string, signal: AbortSignal, report: (message: string) => void, download: Download) {
  await mkdir(join(root, "staging"), { recursive: true })
  await installFaceModels(root, signal, report, download)
  await installPetModels(root, signal, report, download)
  await installTextModel(root, signal, report, download)
  const directory = join(root, "models")
  const notices = [
    ...faceModels.map(model => [`${model.name}-LICENSE.txt`, `${zoo}/${model.directory}/LICENSE`]),
    ["Apache-2.0.txt", "https://www.apache.org/licenses/LICENSE-2.0.txt"],
    ["minilm-l6-v2-MODEL-CARD.md", `${hub}/${textModel.repo}/raw/${textModel.revision}/README.md`],
    ...petModels.map(model => [`${model.file.replace(/\.onnx$/, "")}-MODEL-CARD.md`, `${hub}/${model.repo}/raw/${model.revision}/README.md`])
  ]
  for (const [file, url] of notices) {
    const response = await download(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), credentials: "omit", cache: "no-store" })
    if (!response.ok) {
      await response.body?.cancel()
      throw Error(`Could not fetch ${file} (HTTP ${response.status})`)
    }
    const notice = await response.text()
    if (!notice.trim()) throw Error(`Empty model notice: ${file}`)
    await writeFile(join(directory, file), notice)
  }
  return directory
}

async function installModels<T extends { name: string, file: string }>(
  root: string, signal: AbortSignal, report: (message: string) => void, download: Download, models: readonly T[],
  resolve: (model: T, options: RequestInit) => ModelFile | Promise<ModelFile>
) {
  const directory = join(root, "models")
  await mkdir(directory, { recursive: true })
  for (const model of models) {
    signal.throwIfAborted()
    const destination = join(directory, model.file)
    const existing = await stat(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })
    if (existing?.isFile()) continue
    if (existing) throw Error("ShutterFox needs a regular model file at " + destination)

    report("Downloading " + model.name)
    const temporary = join(root, "staging", randomUUID() + ".part")
    const transfer = AbortSignal.any([signal, AbortSignal.timeout(300_000)])
    try {
      const options: RequestInit = { signal: transfer, credentials: "omit", cache: "no-store" }
      const file = await resolve(model, options)
      const { url, bytes: expectedBytes } = file
      const response = await download(url, options)
      if (response.status !== 200 || !response.body) {
        await response.body?.cancel()
        throw Error("Download returned HTTP " + response.status)
      }

      const hash = "sha256" in file ? createHash("sha256") : createHash("sha1").update(`blob ${expectedBytes}\0`)
      const expectedHash = "sha256" in file ? file.sha256 : file.blobId
      let bytes = 0
      const verify = new Transform({
        transform(chunk: Buffer, _, done) {
          bytes += chunk.length
          if (bytes > expectedBytes) return done(Error("Download exceeded the expected size"))
          hash.update(chunk)
          done(null, chunk)
        }
      })
      await pipeline(response.body, verify, createWriteStream(temporary, { flags: "wx" }), { signal: transfer })
      if (bytes !== expectedBytes || hash.digest("hex") !== expectedHash) throw Error("Download failed its integrity check")
      transfer.throwIfAborted()
      await rename(temporary, destination)
    } catch (error) {
      if (signal.aborted) throw error
      const detail = transfer.aborted ? "The download timed out" : (error as Error).message
      throw Error("Could not install " + model.name + ". " + detail + ". Try again with an internet connection.", { cause: error })
    } finally {
      await rm(temporary, { force: true })
    }
  }
}
