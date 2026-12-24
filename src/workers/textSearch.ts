import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { setImmediate } from "node:timers/promises"
import type { InferenceSession } from "onnxruntime-node"
import type { Repository } from "../db/repository"
import type { Query } from "../shared/contracts"
import { textModel } from "../shared/textModel"
import { unit } from "./recognition"

// MiniLM uses the uncased BERT WordPiece vocabulary, with a 256-token sentence limit.
function wordPiece(text: string, vocab: Map<string, number>): number[] {
  const tokens = [vocab.get("[CLS]")!]
  const unknown = vocab.get("[UNK]")!
  const words = text.replace(/\s/gu, " ").replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, "")
    .toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
    .replace(/[\p{P}\p{Unified_Ideograph}\u0021-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u007E]/gu, " $& ")
    .trim().split(/ +/)
  for (const word of words) {
    if (!word) continue
    const chars = Array.from(word)
    const pieces: number[] = []
    for (let start = 0; chars.length <= 100 && start < chars.length;) {
      let end = chars.length
      let id: number | undefined
      for (; end > start; end--) {
        id = vocab.get((start === 0 ? "" : "##") + chars.slice(start, end).join(""))
        if (id !== undefined) break
      }
      if (id === undefined) { pieces.length = 0; break }
      pieces.push(id)
      start = end
    }
    tokens.push(...(pieces.length ? pieces : [unknown]))
    if (tokens.length >= 255) break
  }
  tokens.length = Math.min(tokens.length, 255)
  tokens.push(vocab.get("[SEP]")!)
  return tokens
}

class SentenceEncoder {
  private tail: Promise<unknown> = Promise.resolve()

  private constructor(private session: InferenceSession, private vocab: Map<string, number>) {}

  static async open(directory: string) {
    const words = (await readFile(join(directory, textModel.vocabulary.file), "utf8")).trimEnd().split(/\r?\n/)
    const vocab = new Map(words.map((word, i) => [word, i]))
    if (vocab.size !== 30522 || vocab.get("[UNK]") !== 100 || vocab.get("[CLS]") !== 101 || vocab.get("[SEP]") !== 102)
      throw Error("Invalid MiniLM vocabulary")
    const ort = require("onnxruntime-node") as typeof import("onnxruntime-node")
    const session = await ort.InferenceSession.create(join(directory, textModel.encoder.file), {
      executionProviders: ["cpu"], intraOpNumThreads: 2, interOpNumThreads: 1
    })
    return new SentenceEncoder(session, vocab)
  }

  encode(text: string): Promise<Float32Array> {
    const result = this.tail.then(async () => {
      const { Tensor } = require("onnxruntime-node") as typeof import("onnxruntime-node")
      const ids = wordPiece(text, this.vocab)
      const shape = [1, ids.length]
      const output = await this.session.run({
        input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), shape),
        attention_mask: new Tensor("int64", new BigInt64Array(ids.length).fill(1n), shape),
        token_type_ids: new Tensor("int64", new BigInt64Array(ids.length), shape)
      })
      const { data, dims } = output.last_hidden_state
      const { dimensions } = textModel
      if (!(data instanceof Float32Array) || dims.length !== 3 || dims[0] !== 1 || dims[1] !== ids.length || dims[2] !== dimensions)
        throw Error("Unexpected MiniLM output")
      const pooled = new Float32Array(dimensions)
      for (let i = 0; i < data.length; i++) pooled[i % dimensions] += data[i]
      // Every input token is attended. Normalizing the sum yields the normalized mean.
      return unit(pooled, "caption search")
    })
    this.tail = result.catch(() => {})
    return result
  }

  async close() {
    await this.tail
    await this.session.release()
  }
}

export class TextSearch {
  private opening?: Promise<SentenceEncoder>
  private encoder?: SentenceEncoder
  private indexing?: Promise<void>
  private query?: { term: string, vector: Promise<Float32Array> }
  private closed = false

  constructor(private repo: Repository) {}

  async start(directory: string) {
    this.opening = SentenceEncoder.open(directory)
    this.encoder = await this.opening
    this.index()
  }

  index() {
    if (this.closed || !this.encoder || this.indexing) return
    this.indexing = this.backfill(this.encoder).catch(error => {
      console.warn("Could not index captions for search:", error)
    }).finally(() => { this.indexing = undefined })
  }

  private async backfill(encoder: SentenceEncoder) {
    while (!this.closed) {
      await setImmediate()
      if (this.closed) return
      const item = this.repo.pendingCaptionEmbedding()
      if (!item) return
      const embedding = await encoder.encode(item.caption)
      if (!this.closed) this.repo.saveCaptionEmbedding(item.serial, embedding)
    }
  }

  async page(q: Query) {
    const term = q.search.trim()
    if (!this.encoder || Array.from(term).length < 3 || !/\p{L}/u.test(term)
      || (q.after ? q.after.embeddingLimit === undefined : !this.repo.hasCaptionEmbeddings())) return this.repo.page(q)
    if (this.query?.term !== term) this.query = { term, vector: this.encoder.encode(term) }
    const query = this.query
    const vector = await query.vector.catch(error => {
      if (this.query === query) this.query = undefined
      console.warn("Could not encode the caption search query:", error)
      return undefined
    })
    if (this.closed) throw Error("Library is closing")
    return this.repo.page(q, vector)
  }

  async close() {
    this.closed = true
    await this.indexing
    const encoder = await this.opening?.catch(() => undefined)
    await encoder?.close()
  }
}
