import { mkdir, writeFile } from "node:fs/promises"
import sharp from "sharp"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

if (process.platform !== "linux") throw Error("The desktop launcher is only available on Linux")

const root = resolve(".")
const desktop = join(homedir(), ".local/share/applications/app.shutterfox.desktop")
const quote = path => '"' + path.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"'
for (const size of [16, 32, 48, 64, 128, 256, 512]) {
  const icons = join(homedir(), `.local/share/icons/hicolor/${size}x${size}/apps`)
  await mkdir(icons, { recursive: true })
  const image = await sharp(join(root, "build/shutterfox-512.png")).resize(size, size).png().toBuffer()
  await writeFile(join(icons, "app.shutterfox.png"), image)
  await writeFile(join(icons, "shutterfox.png"), image)
}
await mkdir(join(homedir(), ".local/share/applications"), { recursive: true })
await writeFile(desktop, `[Desktop Entry]
Type=Application
Name=ShutterFox
Comment=Local photo and GIF library
Exec=${quote(join(root, "node_modules/electron/dist/electron"))} ${quote(root)}
Path=${root}
Icon=app.shutterfox
Terminal=false
Categories=Graphics;Photography;
StartupNotify=true
StartupWMClass=shutterfox
`)
console.log(`Installed ${desktop} and themed app icons. Run npm run build before launching after source changes.`)
