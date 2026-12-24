import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { extname } from "node:path"

const exec = promisify(execFile)

function inputArgs(path: string) {
  const webm = extname(path).toLowerCase() === ".webm"
  return ["-protocol_whitelist", "file,pipe", "-f", webm ? "matroska" : "mov",
    ...(webm ? [] : ["-enable_drefs", "0"]), "-i", "file:" + path]
}

async function run(command: "ffmpeg" | "ffprobe", args: string[], message: string, signal?: AbortSignal, timeout?: number) {
  try {
    const { stdout } = await exec(command, ["-v", "error", ...args], { windowsHide: true, signal, timeout, killSignal: "SIGKILL" })
    return stdout
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw Error("Install FFmpeg and FFprobe on your PATH to use video in ShutterFox.")
    throw Error(message)
  }
}

export async function videoInfo(path: string, signal?: AbortSignal) {
  const json = await run("ffprobe", [
    ...inputArgs(path), "-select_streams", "V:0",
    "-show_entries", "format=duration:stream=width,height,duration:stream_side_data=rotation", "-of", "json"
  ], "Could not read this video.", signal, 30_000)
  const { streams, format } = JSON.parse(json)
  const video = streams?.[0]
  if (!video?.width || !video.height) throw Error("No video track found.")
  const duration = Number(video.duration ?? format?.duration)
  const rotated = Math.abs(Number(video.side_data_list?.[0]?.rotation)) % 180 === 90
  return {
    width: rotated ? video.height as number : video.width as number,
    height: rotated ? video.width as number : video.height as number,
    duration: Number.isFinite(duration) && duration > 0 ? duration : null
  }
}

const scale = (limit: number) => `scale=min(${limit}\\,iw):min(${limit}\\,ih):force_original_aspect_ratio=decrease`

export async function videoThumbnail(path: string, output: string, signal?: AbortSignal) {
  await run("ffmpeg", ["-nostdin", "-threads", "2", ...inputArgs(path),
    "-map", "0:V:0", "-frames:v", "1", "-vf", scale(720), "-threads", "2", "-q:v", "3", "-update", "1", output
  ], "Could not create a thumbnail for this video.", signal, 60_000)
}

const stripMetadata = ["-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1"]

export async function exportVideo(path: string, output: string, signal?: AbortSignal) {
  const extension = extname(output).toLowerCase()
  const format = extension === ".webm" ? "webm" : extension === ".mov" ? "mov" : "mp4"
  await run("ffmpeg", ["-nostdin", ...inputArgs(path), "-map", "0:V:0", "-map", "0:a?",
    ...stripMetadata, "-c", "copy", "-f", format, output
  ], "Could not remove metadata from this video.", signal)
}

export async function convertVideo(path: string, output: string, signal: AbortSignal) {
  await run("ffmpeg", ["-nostdin", "-threads", "2", ...inputArgs(path), "-map", "0:V:0", "-map", "0:a:0?",
    ...stripMetadata, "-vf", scale(1280) + ":force_divisible_by=2", "-pix_fmt", "yuv420p",
    "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "5", "-threads", "4", "-crf", "12", "-b:v", "2M",
    "-c:a", "libopus", "-ac", "2", "-f", "webm", output
  ], "Could not prepare playback. Check that FFmpeg includes VP8 and Opus encoders.", signal)
}
