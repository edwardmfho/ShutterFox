// A weight-free ONNX Identity graph exercises native session creation and CPU
// execution in CI without fetching or redistributing biometric models.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { petModels } from "../src/shared/petModels"
import { textModel } from "../src/shared/textModel"
export async function nativeInference() {
  const ort = require("onnxruntime-node")
  const part = (field: number, bytes: number[]) => [(field << 3) | 2, bytes.length, ...bytes]
  const tensorType = part(1, [8, 1, ...part(2, part(1, [8, 1]))])
  const value = (letter: number) => [...part(1, [letter]), ...part(2, tensorType)]
  const node = [...part(1, [88]), ...part(2, [89]), ...part(4, [...Buffer.from("Identity")])]
  const graph = [...part(1, node), ...part(2, [71]), ...part(11, value(88)), ...part(12, value(89))]
  const bytes = Uint8Array.from([8, 8, ...part(7, graph), ...part(8, [16, 13])])
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ["cpu"] })
  try {
    const result = await session.run({ X: new ort.Tensor("float32", Float32Array.of(42), [1]) })
    assert.equal(result.Y.data[0], 42)
  } finally { await session.release() }
}

function varint(value: number): number[] {
  if (value < 128) return [value]
  return [(value & 127) | 128, ...varint(value >>> 7)]
}

function field(tag: number, data: string | Buffer) {
  const bytes = Buffer.from(data)
  return Buffer.concat([Buffer.from([(tag << 3) | 2, ...varint(bytes.length)]), bytes])
}

function valueInfo(name: string, dimensions: (number | string)[], dtype = 1) {
  const shape = Buffer.concat(dimensions.map(size => field(1,
    typeof size === "number" ? Buffer.from([8, ...varint(size)]) : field(2, size))))
  const type = Buffer.concat([Buffer.from([8, dtype]), field(2, shape)])
  return Buffer.concat([field(1, name), field(2, field(1, type))])
}

function constantGraph(size: number, outputs: [string, Float32Array][], input = "image") {
  const graph = [field(2, "Test graph"), field(11, valueInfo(input, [1, 3, size, size]))]
  for (const [name, data] of outputs) {
    const raw = Buffer.alloc(data.byteLength)
    for (let i = 0; i < data.length; i++) raw.writeFloatLE(data[i], i * 4)
    const tensor = Buffer.concat([
      Buffer.from([8, ...varint(data.length), 16, 1]), field(8, name), field(9, raw)
    ])
    graph.push(field(5, tensor), field(12, valueInfo(name, [data.length])))
  }
  return Buffer.concat([Buffer.from([8, 8]), field(7, Buffer.concat(graph)), field(8, Buffer.from([16, 13]))])
}

export function testPetDownloads(downloads: string[]) {
  const boxes = new Float32Array(300 * 4), labels = new Float32Array(300 * 91).fill(-10)
  boxes.set([0.25, 0.5, 0.4, 0.8, 0.75, 0.5, 0.4, 0.8])
  labels[17] = 3
  labels[91 + 18] = 3
  const embedding = Float32Array.from({ length: 512 }, () => 1)
  const graphs = [constantGraph(512, [["dets", boxes], ["labels", labels]], "input"), constantGraph(224, [["embedding", embedding]], "input")]
  return (url: string) => {
    for (const [index, model] of petModels.entries()) {
      const bytes = new Uint8Array(graphs[index])
      if (url === `https://huggingface.co/api/models/${model.repo}/revision/${model.revision}?blobs=true`) {
        return Response.json({ sha: model.revision, siblings: [{ rfilename: model.path,
          lfs: { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } }] })
      }
      if (url === `https://huggingface.co/${model.repo}/resolve/${model.revision}/${model.path}`) {
        downloads.push(model.file)
        return new Response(bytes)
      }
    }
  }
}

export function testTextDownloads() {
  const { dimensions: width, repo, revision, encoder, vocabulary } = textModel
  const vocab = Array.from({ length: 30522 }, (_, i) => "reserved_" + i)
  vocab.splice(100, 8, "[UNK]", "[CLS]", "[SEP]", "puppy", "dog", "snow", "mountain", "fern")
  const vocabBytes = Buffer.from(vocab.join("\n") + "\n")
  const table = Buffer.alloc(108 * width * 4)
  for (const [token, dimension] of [[100, 3], [103, 0], [104, 0], [105, 1], [106, 1], [107, 2]]) {
    table.writeFloatLE(1, (token * width + dimension) * 4)
  }
  const tensor = Buffer.concat([
    Buffer.from([8, 108, 8, ...varint(width), 16, 1]), field(8, "embeddings"), field(9, table)
  ])
  const gather = Buffer.concat([
    field(1, "embeddings"), field(1, "input_ids"), field(2, "last_hidden_state"), field(4, "Gather")
  ])
  const shape = [1, "tokens"]
  const graph = Buffer.concat([
    field(1, gather), field(2, "Test sentence model"), field(5, tensor),
    ...["input_ids", "attention_mask", "token_type_ids"].map(name => field(11, valueInfo(name, shape, 7))),
    field(12, valueInfo("last_hidden_state", [...shape, width]))
  ])
  const bytes = new Uint8Array(Buffer.concat([Buffer.from([8, 8]), field(7, graph), field(8, Buffer.from([16, 13]))]))
  const manifest = { sha: revision, siblings: [
    { rfilename: encoder.path, lfs: { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } },
    { rfilename: vocabulary.path, size: vocabBytes.length,
      blobId: createHash("sha1").update(`blob ${vocabBytes.length}\0`).update(vocabBytes).digest("hex") }
  ] }
  return (url: string) => {
    if (url === `https://huggingface.co/api/models/${repo}/revision/${revision}?blobs=true`) return Response.json(manifest)
    const prefix = `https://huggingface.co/${repo}/resolve/${revision}/`
    if (url === prefix + encoder.path) return new Response(bytes)
    if (url === prefix + vocabulary.path) return new Response(new Uint8Array(vocabBytes))
  }
}

// Predictable model outputs exercise inference and persistence without distributing real weights.
export async function installTestFaceModels(root: string) {
  const models = join(root, "models")
  await mkdir(models, { recursive: true })
  const outputs: [string, Float32Array][] = []
  for (const stride of [8, 16, 32]) {
    const side = 640 / stride
    const count = side ** 2
    const scores = new Float32Array(count)
    const boxes = new Float32Array(count * 4)
    const landmarks = new Float32Array(count * 10)
    if (stride === 8) {
      const centre = (side / 2) * (side + 1)
      scores[centre] = 1
      boxes.set([0, 0, Math.log(8), Math.log(8)], centre * 4)
      landmarks.set([-2, -2, 2, -2, 0, 0, -1, 2, 1, 2], centre * 10)
    }
    outputs.push(["cls_" + stride, scores], ["obj_" + stride, scores], ["bbox_" + stride, boxes], ["kps_" + stride, landmarks])
  }
  await Promise.all([
    writeFile(join(models, "face_detection_yunet_2023mar.onnx"), constantGraph(640, outputs)),
    writeFile(join(models, "face_recognition_sface_2021dec.onnx"), constantGraph(112, [["embedding", Float32Array.of(1, 2, 3, 4)]]))
  ])
}
