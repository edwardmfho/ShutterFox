# Development and contributing

For installing and using ShutterFox, start with the [README](README.md). This page covers source builds, troubleshooting, testing, packaging and contributions.

## Run from source

Install Node.js **24.15.0 or later** (see [`package.json`](package.json) for the current minimum) and npm on macOS, Windows or Linux. The first dependency install and any missing recognition or search models require an internet connection. From the project directory, run:

```sh
npm ci --onnxruntime-node-install=skip
npm start
```

The [ONNX installation option](https://www.npmjs.com/package/onnxruntime-node) skips optional CUDA downloads; inference uses the CPU. The postinstall step builds the native SQLite addon for Electron. If a prebuilt addon is unavailable, native build tools may be needed. On Unix-like systems, the [vendored ExifTool distribution](https://photostructure.github.io/exiftool-vendored.js/) needs Perl on PATH; Windows uses its vendored executable. See the [README](README.md#install-and-run) for optional FFmpeg requirements.

### SQLite startup and repair

The lockfile currently pins better-sqlite3 12.11.1 and Electron 45.4.1. This Electron release uses native module ABI 150. Its V8 headers expose `GetPrototype` and `Holder`, while the driver expects the older V2 aliases. Postinstall applies a [version-specific compatibility patch](scripts/sqlite-compat.mjs), runs electron-builder's native rebuild and checks an in-memory SQLite database and FTS5 under Electron. The lockfile uses node-gyp 13 with tar 8 for native rebuilds on fresh CI machines. Before `npm start`, the same check rebuilds the addon if another install replaced it with a Node-targeted binary. Reassess this patch when upgrading either dependency.

If an install failed or you see a missing SQLite binding, close ShutterFox and run:

```sh
npm run rebuild:sqlite
npm start
```

This preserves the library and originals. A plain Node rebuild may target a different ABI. The addon is built for Electron; a direct `node -e "require('better-sqlite3')(':memory:')"` may report a Node version mismatch even when the app works.

## Build and test

| Command | Purpose |
| --- | --- |
| `npm run build` | Strict type check, esbuild main/preload/worker bundles and Vite renderer |
| `npm run lint` | ESLint checks for the TypeScript application and tests |
| `npm test` | Full build, native integration suite using Electron's Node ABI and Electron end-to-end test with temporary data and test-supplied native picker responses |
| `npm run test:offline` | Reduced checks when core build packages and jsdom are installed; skips ExifTool and ONNX, using a separate `reduced-library` catalogue |
| `npm run package` | Full rebuild, verified model downloads and signed host installers in `release/signed/`; requires signing credentials |
| `npm run package:unsigned` | Explicitly unsigned local test installers in `release/unsigned/`; **do not distribute** |

For new renderer controls, prefer [Base UI](https://base-ui.com/react/) primitives over hand-built interactive widgets. Use shared `SelectField` and `CheckboxField` components for consistent behavior and styling; dialogs and gallery actions use Base UI directly. Keep native text inputs and ordinary action buttons where no richer primitive is needed.

The [plan](PLAN.md) describes the architecture. Main owns native dialogs, guarded IPC, credentials and cloud requests. Preload exposes validated actions and native drop handling. The worker owns SQLite WAL migrations, search, media processing, face scans and copy preparation. React and Zustand render small keyset pages of 96 items through TanStack Virtual. The renderer has no Node integration and uses a restricted protocol for cached images and playback of indexed media. Tests use small ONNX graphs with predictable outputs. Testing recognition accuracy requires the YuNet and SFace models and an authorised set of photos.

## Packaging and signing

Run `npm ci --onnxruntime-node-install=skip` and `npm run package` with an internet connection for bundled models. Signed artifacts appear in `release/signed/`; their filenames include the version from `package.json`. The available release installers may differ from locally buildable targets; consult the [Releases page](https://github.com/edwardmfho/ShutterFox/releases) for current availability.

- macOS: set `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY` (path to the private App Store Connect `.p8` key), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. Both signing and notarization must succeed before public distribution.
- Windows: set `CSC_LINK` and `CSC_KEY_PASSWORD` for a trusted code-signing certificate before public distribution.
- Linux: import a release GPG key and set `SHUTTERFOX_GPG_FINGERPRINT` (full fingerprint) and `SHUTTERFOX_GPG_PASSPHRASE`. Detached `.asc` signatures and `shutterfox-release-key.asc` are generated with the packages. Publish the trusted fingerprint through an independent channel. Verify with `gpg --verify <package>.asc <package>`; the key downloaded with a package is not independent proof of identity. Package-manager trust is separate from detached signatures. The first Linux release uses **`3DE8 EE56 F196 804A E356 8FEF 870C 15FE 4315 AF11`**; check release notes for any later key changes.

The [Signed Linux release workflow](.github/workflows/release.yml) runs for `v*` tags, requires approval of the `release` environment and `SHUTTERFOX_GPG_PRIVATE_KEY`, `SHUTTERFOX_GPG_FINGERPRINT`, `SHUTTERFOX_GPG_PASSPHRASE` secrets, and publishes packages only after tests and signing succeed. Never commit signing material or distribute artifacts from `release/unsigned/`.

On Linux, `npm run package` builds AppImage and DEB; install `rpmbuild` (usually in the `rpm` package) for RPM too. DEB builds may need `fakeroot`. Install a signed DEB with `sudo apt install ./release/signed/ShutterFox-*.deb`, the RPM with your distribution's package manager, or make the AppImage executable and run it. For a source build on Linux, `npm run install:launcher` registers the desktop entry and icons; quit the running Electron process and open ShutterFox from the application launcher after `npm run build`. Re-pin an older dock launcher if needed; some desktops cache icons until the next login.

The [CI matrix](.github/workflows/desktop.yml) tests macOS, Windows and Linux and stores unsigned packages as testing artifacts only. Linux builds use rpm and fakeroot with Xvfb. Set `SHUTTERFOX_HOMEPAGE` when packaging outside a repository.

## Contributing and support

Questions, bugs, feature requests and documentation fixes are welcome as [GitHub issues](../../issues). The project is maintained by [@edwardmfho](https://github.com/edwardmfho). Check for an existing report first. For bugs, include operating system, ShutterFox and Node versions (if running from source), reproduction steps, expected and actual behavior and relevant errors. **Remove photos, file paths, GPS coordinates, API keys and other personal information** from logs or screenshots. For feature requests, describe the use case.

For larger changes, open an issue first, then submit a focused pull request with relevant tests. Run `npm run lint` and `npm test` when native dependencies are available; explain any checks you could not run. Contributions are subject to the [repository's licensing status](README.md#license); raise licensing questions before submitting code.
