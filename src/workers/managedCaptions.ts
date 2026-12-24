import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import type { CaptionSource } from "../shared/contracts"

const execute = promisify(execFile)
const timeout = 300_000

export async function managedCaption(source: Exclude<CaptionSource, "ollama">, key: string | undefined,
  image: Buffer, prompt: string, tokens: number, signal: AbortSignal, request = fetch): Promise<string> {
  let caption: string
  if (source === "geminiApi" || source === "openaiApi") {
    if (!key) throw Error("Add a " + (source === "geminiApi" ? "Gemini" : "OpenAI") + " API key in Settings.")
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    const gemini = source === "geminiApi"
    const url = gemini ? "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
      : "https://api.openai.com/v1/responses"
    const body = gemini ? { contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: "image/jpeg", data: image.toString("base64") } }] }],
      generationConfig: { maxOutputTokens: tokens, temperature: 0.2, thinkingConfig: { thinkingBudget: 0 } } }
      : { model: "gpt-4.1-mini", max_output_tokens: tokens, input: [{ role: "user", content: [
        { type: "input_text", text: prompt }, { type: "input_image", image_url: "data:image/jpeg;base64," + image.toString("base64") }
      ] }] }
    let response: Response
    try { response = await request(url, { method: "POST", redirect: "error", signal: deadline,
      headers: gemini ? { "Content-Type": "application/json", "x-goog-api-key": key } : { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(body) }) }
    catch { signal.throwIfAborted(); throw Error(deadline.aborted ? "Caption request timed out." : "Could not reach the caption service.") }
    const data = await response.json().catch(() => null) as any
    signal.throwIfAborted()
    if (!response.ok) throw Error((gemini ? "Gemini" : "OpenAI") + " returned HTTP " + response.status +
      (typeof data?.error?.message === "string" ? " · " + data.error.message.slice(0, 180) : ""))
    if (gemini && data?.candidates?.[0]?.finishReason === "MAX_TOKENS" || !gemini && data?.status === "incomplete") return ""
    caption = gemini ? data?.candidates?.[0]?.content?.parts?.filter((part: { text?: unknown }) => typeof part.text === "string")
      .map((part: { text: string }) => part.text).join(" ") : data?.output?.flatMap((item: { content?: { type: string, text?: string }[] }) => item.content ?? [])
      .filter((part: { type: string }) => part.type === "output_text").map((part: { text: string }) => part.text).join(" ")
    if (typeof caption !== "string") throw Error("Caption service returned an invalid response.")
  } else {
    const dir = await mkdtemp(join(tmpdir(), "shutterfox-caption-"))
    const photo = join(dir, "preview.jpg")
    const output = join(dir, "caption.txt")
    try {
      await writeFile(photo, image, { mode: 0o600 })
      signal.throwIfAborted()
      const command = source === "codexCli" ? "codex" : "gemini"
      const args = source === "codexCli"
        ? ["exec", "--no-subagents", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only", "--image", photo, "--output-last-message", output, prompt]
        : ["-p", prompt + "\n\nImage: @preview.jpg", "--approval-mode", "plan", "--output-format", "json"]
      const result = await execute(command, args, { cwd: dir, signal, timeout, maxBuffer: 1024 * 1024, env: { ...process.env, CI: "1" } })
      signal.throwIfAborted()
      caption = source === "codexCli" ? await readFile(output, "utf8") : JSON.parse(result.stdout).response
    } catch (error) {
      signal.throwIfAborted()
      const e = error as NodeJS.ErrnoException
      if (e.code === "ENOENT") throw Error("Install and sign in to the " + (source === "codexCli" ? "Codex" : "Gemini") + " CLI first.")
      if (e.code === "ETIMEDOUT") throw Error("Caption CLI timed out.")
      throw Error("Caption CLI failed. Check that it is installed, signed in, and supports image input.")
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  return caption.replace(/\s+/g, " ").trim().slice(0, 8192)
}
