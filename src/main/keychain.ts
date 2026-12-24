import { safeStorage } from "electron"

export async function keychainAvailable() {
  return await safeStorage.isAsyncEncryptionAvailable() && !(process.platform === "linux" &&
    ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()))
}
