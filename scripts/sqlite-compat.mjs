import { createRequire } from "node:module"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

const require = createRequire(import.meta.url)
const manifest = require.resolve("better-sqlite3/package.json")

// Electron 45 (ABI 150) removed two V8 aliases used by better-sqlite3.
// Keep the original definitions for builds against the host Node runtime.
if (require(manifest).version === "12.11.1" && require("electron/package.json").version === "45.4.1") {
  const file = join(dirname(manifest), "src/util/macros.cpp")
  const source = readFileSync(file, "utf8")
  let patched = source
  for (const original of [
    "#define GET_PROTOTYPE(obj) ((obj)->GetPrototypeV2())",
    "#define PROPERTY_HOLDER(info) (info).HolderV2()"
  ]) {
    const replacement = [
      "#if NODE_MODULE_VERSION == 150",
      original.replace("V2()", "()"),
      "#else",
      original,
      "#endif"
    ].join("\n")
    if (patched.includes(replacement)) continue
    if (!patched.includes(original)) throw Error("Unexpected better-sqlite3 source. Restore it with npm ci.")
    patched = patched.replace(original, replacement)
  }
  if (patched !== source) writeFileSync(file, patched)
}
