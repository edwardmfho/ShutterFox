import { availableParallelism, totalmem } from "node:os"
import { z } from "zod"
import { requests, type CaptionHardware, type CaptionModel, type Job, type Result } from "../shared/contracts"

export const ollama = "http://127.0.0.1:11434"
export const startOllama = "Start Ollama on this device at 127.0.0.1:11434 and try again."

const modelDetails = z.object({
  remote_host: z.string().optional(),
  remote_model: z.string().optional(),
  capabilities: z.array(z.string()).optional(),
  thinking: z.object({ values: z.array(z.union([z.boolean(), z.string()])) }).nullish()
})
const listedModel = modelDetails.extend({
  name: requests.setCaptionModel.unwrap(),
  size: z.number().int().nonnegative()
})
const installedModels = z.object({ models: z.array(z.unknown()).nullable() })
const pullEvent = z.object({
  status: z.string().optional(),
  error: z.string().optional(),
  total: z.number().int().nonnegative().optional(),
  completed: z.number().int().nonnegative().optional()
})
const gib = 1024 ** 3

function recommend({ memory, threads }: CaptionHardware) {
  // These are starting points for CPU batches. Model sizes on disk are not RAM requirements.
  if (memory >= 15 * gib && threads >= 8) return { name: "qwen3-vl:4b-instruct", downloadGB: 3.3, maxBytes: 4e9 }
  if (memory < 7.5 * gib || threads < 4) return { name: "minicpm-v4.6:1b", downloadGB: 1.6, maxBytes: 2e9 }
  return { name: "qwen3-vl:2b-instruct", downloadGB: 1.9, maxBytes: 2.5e9 }
}

const currentHardware = (): CaptionHardware => ({ memory: totalmem(), threads: availableParallelism() })

function isRemote(model: z.infer<typeof modelDetails>) {
  return Boolean(model.remote_host || model.remote_model)
}

async function listModels(signal: AbortSignal, request: typeof fetch): Promise<CaptionModel[]> {
  let response: Response
  try { response = await request(ollama + "/api/tags", { redirect: "error", signal }) }
  catch {
    signal.throwIfAborted()
    throw Error(startOllama)
  }
  if (!response.ok) throw Error("Ollama could not list installed models (HTTP " + response.status + ").")
  const { models } = installedModels.parse(await response.json())
  const compatible = await Promise.all((models ?? []).map(async entry => {
    const parsed = listedModel.safeParse(entry)
    if (!parsed.success) return
    const model = parsed.data
    if (!model.size || isRemote(model) || /(?:-|:)cloud$/i.test(model.name)) return
    let details: z.infer<typeof modelDetails> = model
    // Older Ollama versions only report capabilities from /api/show.
    if (!model.capabilities || model.capabilities.includes("thinking") && !model.thinking) {
      try {
        const response = await request(ollama + "/api/show", {
          method: "POST", redirect: "error", signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: model.name })
        })
        if (!response.ok) return
        details = modelDetails.parse(await response.json())
      } catch { return }
    }
    if (isRemote(details) || !details.capabilities?.includes("vision") || !details.capabilities.includes("completion")) return
    const disableThinking = details.thinking?.values.includes(false) ?? details.capabilities.includes("thinking")
    return { name: model.name, bytes: model.size, disableThinking }
  }))
  signal.throwIfAborted()
  return compatible.filter(model => model !== undefined).sort((a, b) => a.bytes - b.bytes || a.name.localeCompare(b.name))
}

export async function getCaptionModels(selected: string | null, signal?: AbortSignal, request = fetch,
  hardware = currentHardware()): Promise<Result["captionModels"]> {
  const recommendation = recommend(hardware)
  const info = { selected, hardware, recommended: recommendation.name, downloadGB: recommendation.downloadGB }
  const timeout = AbortSignal.timeout(8000)
  try {
    const models = await listModels(signal ? AbortSignal.any([timeout, signal]) : timeout, request)
    const budget = Math.min(recommendation.maxBytes, hardware.memory / 2)
    const automatic = models.find(model => model.name === recommendation.name && model.bytes <= budget)
      ?? models.find(model => model.bytes <= budget)
    return { ...info, models, automatic: automatic?.name }
  } catch (error) {
    signal?.throwIfAborted()
    const issue = timeout.aborted ? "Ollama took too long to list caption models."
      : error instanceof z.ZodError || error instanceof SyntaxError ? "Ollama returned an invalid model list."
      : (error as Error).message
    return { ...info, models: [], issue }
  }
}

export async function installCaptionModel(report: (job: Job) => void, signal: AbortSignal, request = fetch,
  hardware = currentHardware()): Promise<Result["installCaptionModel"]> {
  const { name } = recommend(hardware)
  function update(line: string) {
    if (!line.trim()) return false
    const event = pullEvent.parse(JSON.parse(line))
    if (event.error) throw Error(event.error.slice(0, 200))
    if (event.status === "success") return true
    if (event.total) {
      report({ kind: "model", message: "Downloading model file", done: Math.min(event.completed ?? 0, event.total), total: event.total })
    } else if (event.status) {
      report({ kind: "model", message: /^(verifying|writing)/.test(event.status) ? "Finishing model setup" : "Preparing model download", done: 0 })
    }
    return false
  }
  try {
    if (signal.aborted) return null
    let response: Response
    try {
      response = await request(ollama + "/api/pull", {
        method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal,
        body: JSON.stringify({ model: name, stream: true })
      })
    } catch {
      throw Error(startOllama)
    }
    if (!response.ok) {
      const error = pullEvent.safeParse(await response.json().catch(() => null))
      throw Error(error.data?.error?.slice(0, 200) || "Ollama could not download the model (HTTP " + response.status + ").")
    }
    if (!response.body) throw Error("Ollama did not send download progress.")
    let pending = ""
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      signal.throwIfAborted()
      const lines = (pending + chunk).split("\n")
      pending = lines.pop()!
      for (const line of lines) {
        signal.throwIfAborted()
        if (update(line)) return name
      }
      if (pending.length > 65536) throw Error("Ollama sent an invalid download update.")
    }
    signal.throwIfAborted()
    if (update(pending)) return name
    throw Error("The model download ended before Ollama confirmed installation. Try again.")
  } catch (error) {
    if (signal.aborted) return null
    if (error instanceof SyntaxError || error instanceof z.ZodError) throw Error("Ollama sent an invalid download update.")
    throw error
  }
}
