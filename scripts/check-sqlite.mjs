import electron from "electron"
import { spawnSync } from "node:child_process"

// Use Electron's ABI, which usually differs from the system Node installation.
function checkSQLite() {
  try {
    const Database = require("better-sqlite3")
    const db = new Database(":memory:")
    db.exec("CREATE VIRTUAL TABLE photos USING fts5(name,tokenize='trigram')")
    db.prepare("INSERT INTO photos VALUES (?)").run("Still")
    if (db.prepare("SELECT name FROM photos WHERE photos MATCH 'til'").get()?.name !== "Still") {
      throw Error("SQLite search test failed")
    }
    db.close()
    console.log("SQLite ready for Electron " + process.versions.electron + " (ABI " + process.versions.modules + ")")
  } catch (error) {
    console.error(error.message.split("\n")[0])
    process.exitCode = 1
  }
}
const probe = spawnSync(electron, ["-e", "(" + checkSQLite.toString() + ")()"], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  stdio: "inherit", timeout: 30000
})
if (probe.status !== 0) {
  if (probe.error) console.error(probe.error.message)
  if (process.argv.includes("--repair")) {
    console.error("SQLite is not ready for Electron; rebuilding its native module...")
    const npm = process.platform === "win32" ? "npm.cmd" : "npm"
    const rebuild = spawnSync(npm, ["run", "rebuild:sqlite"], { stdio: "inherit" })
    if (rebuild.error) console.error(rebuild.error.message)
    if (rebuild.status === 0) process.exit(0)
  }
  console.error("Cannot load SQLite in Electron. Run npm run rebuild:sqlite before starting ShutterFox.")
  process.exit(1)
}
