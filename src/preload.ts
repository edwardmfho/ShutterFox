import { contextBridge, ipcRenderer, webUtils } from "electron"
import type { Bridge, Job } from "./shared/contracts"
const api: Bridge = {
  call: (key, input) => key as string === "drop" ? Promise.reject(Error("Use a native file")) : ipcRenderer.invoke("still", key, input),
  share: (key, input) => ipcRenderer.invoke("still:share", key, input),
  onShareReset(listener) {
    const handle = () => listener()
    ipcRenderer.on("still:share-reset", handle)
    return () => ipcRenderer.removeListener("still:share-reset", handle)
  },
  dragSharedFile: token => ipcRenderer.send("still:share-drag", token),
  drop: (files, album) => ipcRenderer.invoke("still", "drop", { paths: files.map(file => webUtils.getPathForFile(file)), album }),
  progress(listener) {
    const handle = (_: unknown, job: Job | null) => listener(job)
    ipcRenderer.on("progress", handle)
    return () => { ipcRenderer.removeListener("progress", handle) }
  }
}
contextBridge.exposeInMainWorld("still", api)
