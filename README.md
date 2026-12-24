# ShutterFox

ShutterFox is a local-first desktop catalogue for JPEG, PNG, and WebP photos, animated GIFs, and MP4, MOV, M4V, and WebM videos. Organise albums, search metadata and captions, recognise people and pets, and export selected media. Your catalogue lives on your device, and originals stay where you imported them from. The first launch opens an empty library; no account, external database, Python runtime or Docker is required to manage media.

Optional features have different requirements: source builds download missing recognition and search models; online GIF search contacts Wikimedia Commons; managed captions send previews and metadata to the selected provider; and Google Drive exports upload only files you select. See [Library and privacy](#library-and-privacy) before enabling them.

**Project status:** This repository does not yet contain a root `LICENSE` file. Source availability alone does not grant open-source reuse rights; do not assume you can redistribute or modify this project under an open-source license until one is added. If licensing is required for your use, [open an issue](../../issues). The bundled Inter font has its own [SIL Open Font License](src/renderer/fonts/Inter-LICENSE.txt); model terms are linked below.

## Contents

- [Install and run](#install-and-run)
- [Updates](#updates)
- [First use](#first-use)
- [Library and privacy](#library-and-privacy)
- [Development and packaging](#development-and-packaging)
- [Contributing and support](#contributing-and-support)
- [Security](#security)
- [License](#license)

## Install and run

The [Releases page](https://github.com/edwardmfho/ShutterFox/releases) has signed Linux AppImage, DEB and RPM packages when available. Check the signing-key fingerprint below before trusting a download. macOS and Windows installers are not available yet; do not distribute the explicitly unsigned test installers. To run from source on macOS, Windows or Linux, install Node.js **24.15.0 or later** and npm. You need an internet connection for the first dependency install and for missing models in source builds. From the project directory, run:

```sh
npm ci --onnxruntime-node-install=skip
npm start
```

The [ONNX installation option](https://www.npmjs.com/package/onnxruntime-node) skips optional CUDA downloads. Inference uses the CPU. The postinstall step targets Electron's native ABI. If npm cannot obtain a prebuilt SQLite addon for your platform, a source build may need native build tools on the build machine. End users install the resulting desktop package. On Unix-like systems the [vendored ExifTool distribution](https://photostructure.github.io/exiftool-vendored.js/) needs Perl on PATH. Windows uses its vendored executable.

For video import and metadata-stripped video exports, install FFmpeg and FFprobe on the PATH available to ShutterFox, then relaunch the app. For codecs that Electron cannot play directly, ShutterFox uses FFmpeg with the libvpx and libopus encoders and caches a compatible WebM in the local library. Photos and GIFs work without FFmpeg.

### SQLite startup and repair

The lockfile pins better-sqlite3 12.11.1 and Electron 45.4.1. This Electron release uses native module ABI 150. Its V8 headers expose `GetPrototype` and `Holder`. The driver expects the older V2 aliases. The postinstall step applies [a version-specific compatibility patch](scripts/sqlite-compat.mjs) for source builds, runs electron-builder's native rebuild, then checks an in-memory SQLite database and FTS5 search under Electron. The lockfile uses node-gyp 13 with tar 8 so native rebuilds work on fresh CI machines without a vulnerable tar 7 override. Before `npm start`, the same check automatically rebuilds the addon for Electron if another install or rebuild replaced it with a Node-targeted binary.

If a previous install failed or you see a missing SQLite binding, close ShutterFox and run the following in the project directory. This preserves the library and originals.

```sh
npm run rebuild:sqlite
npm start
```

A plain Node rebuild can target a different ABI. Run `npm start` to repair the Electron binding automatically, or `npm run rebuild:sqlite` to repair it manually. The addon is built for Electron, not for direct use with the host `node` executable; a direct `node -e "require('better-sqlite3')(':memory:')"` can therefore report a Node version mismatch even when ShutterFox is working. Reassess the compatibility patch before upgrading either dependency.

## Updates

Open **Settings → Updates** to check the latest published GitHub release. The check sends a request to GitHub only while this page is open; it shows the installed version and whether a newer release exists. **Open releases on GitHub** opens a fixed link to the release page. ShutterFox does not download or install updates automatically. If GitHub is unreachable, the app continues to work and shows an error in Updates. Check release notes and signatures before replacing your installation.

## First use

- Use **Import photos** or drop files or folders anywhere in the ShutterFox window, including into open dialogs. Folder imports recurse and skip symlinks. SHA-256 identifies exact duplicates. The first indexed path remains the source. Keep your originals in place. Changed or missing source files cannot be exported and there is no automatic relinking. Back up originals separately.
- Click a card for details. Double-click to view a photo, play a video, or watch a GIF animate. Use the gallery filter to show only videos or GIFs. Toggle multiple cards with the top-left check or Ctrl / Command click. Export and add-to-album actions use all selected items, up to 10,000 per operation.
- Enter a caption and use **Save caption** or Ctrl / Command + Enter. Unsaved drafts last only in memory. Press Ctrl / Command + K to search filenames, captions, people, pets and photo metadata. You can search extracted tags such as camera, lens, ISO, keywords and location, as well as dates, dimensions and folders. You can switch to date or filename order in the sort menu. Recently imported sorts by import time. When no capture date is available ShutterFox uses the original file's modification time.
- Open an album and click **Add photos** to choose from **All photos** or import files or folders directly into the album. Dropping files or folders into ShutterFox while an album is open imports them into that album. Drag library photos onto an album in the sidebar, or use **Add to album** in the inspector. Click an album chip's × to remove the active photo. Deleting an album leaves its photos intact.
- **View all** shows extracted tags. The full build reads EXIF, IPTC and XMP through ExifTool. Export JSON or CSV for a per-file record including original tags, which may include GPS and local file paths. XMP sidecars contain the edited caption, title, rating and date. Preview export uses a cached frame for videos and GIFs. For photos, it tries the embedded preview and then the embedded thumbnail, where available.
- Local copies and Google Drive exports default to removing embedded metadata, including GPS. GIF exports preserve animation. Video exports remux the main video and audio tracks and drop container tags, stream tags, chapters, and auxiliary tracks. Unchecking metadata removal preserves original bytes. ShutterFox's own face records and embeddings are never added. Export sidecars separately to retain caption edits. Existing destination files get a numeric suffix.

### Use a NAS (Synology, QNAP, TrueNAS and other SMB shares)

Mount the NAS share through your operating system first (for example, Finder **Go → Connect to Server** with `smb://server/share`, Windows File Explorer **Map network drive** or a UNC share, or your Linux file manager / system mount). Sign in to the NAS through the OS; ShutterFox does not store NAS passwords or connect to SMB or WebDAV directly. Ensure the share appears as a filesystem folder in the native picker and is readable for imports or writable for exports. On Linux, use a filesystem mount (such as CIFS) rather than a file manager's `smb://` virtual location.

- To index originals on the NAS, choose **Import photos → Choose folder or mounted NAS share** and select the mounted folder. Imports recurse into subfolders and store thumbnails and the catalogue locally; originals remain on the NAS. Existing exact duplicates retain their first indexed source path. ShutterFox does not sync changes or automatically relink moved files.
- To copy selected photos to the NAS, choose **Export → Media copies · Device or mounted NAS** (or another local export format), then choose a folder on the mounted share. Exports do not replace existing files; filename collisions receive a numeric suffix. Metadata removal works the same as for other local exports.

Keep the NAS mounted under the **same path** while importing, viewing original GIFs or videos, or exporting originals; cached thumbnails may remain visible when it is offline, but originals and exports require a working connection. If a transfer fails or the share disconnects, reconnect it and retry; check the destination before retrying. Do not select a local folder left behind at an unmounted mount point as an export destination. ShutterFox does not automatically detect whether a folder is backed by a NAS.

## Share GIFs and photos in other apps

1. Open **GIF picker** in the ShutterFox sidebar. While ShutterFox is running, you can also press **Ctrl + Alt + G** on Windows or Linux, or **Command + Option + G** on macOS. Use the sidebar if the desktop cannot register the shortcut.
2. Type a search and press **Enter**. Use the source menu to switch between **Online GIFs** on Wikimedia Commons and **Library GIFs** offline. Select a result and click **Copy GIF file**, then paste into a composer that accepts pasted attachments. You can also drag the file to a supported drop area when **Drag file** is available. For an online GIF, **Copy link** pastes a URL in a plain text box. **Source & license** opens the Commons attribution and reuse information for that GIF.
3. To make a photo pickable, select it in the library and click **Add to GIF picker** beside the heart in Photo details or the photo preview, or right-click its gallery card and choose **Add to GIF picker**. Use the same control to remove it. Only added photos appear under **Library photos**; GIFs remain available under **Library GIFs**.
4. To insert an added photo, focus a text box that accepts pasted images and open the picker with the shortcut. Choose **Library photos**, allow access if prompted, then select a photo and click **Insert image**. ShutterFox pastes into the editor you were using. On macOS, allow Accessibility access when prompted. On Linux, automatic paste requires an X11 session with `xdotool`. You can also drag the image directly into an editor that accepts image drops or choose **Copy image**. Clear **Allow sharing photos added to the GIF picker** to turn access off.

Online GIF search sends the submitted term to Wikimedia Commons. Library searches run locally. Shared library files have embedded metadata removed. GIF copies keep their animation, and clipboard file references point to temporary copies that ShutterFox clears at the next restart.

## Optional passwords

Passwords are **off by default**. Open **Settings** to enable, change or remove a password for the app, an album or a person. You can also use **Password** on an open album or person page, or right-click its card. **Lock now** requires the password again before that scope can be opened; app protection also locks on every restart. Changing or removing a password requires the current password. If a system keychain is available, Electron's secure storage protects the salted password verifier; otherwise the salted verifier is stored locally. If the keychain becomes unavailable after setup, unlock it through the operating system before using or changing that password.

This is an **in-app access lock, not file or database encryption**. Album and person passwords protect their pages and some associated actions, but the same photos, face labels and metadata may still appear in All photos, search, other albums, exports or the GIF picker. The original files stay at their existing paths and are never encrypted. Use OS account protection or disk encryption when you need confidentiality from other users of the device.

## Library and privacy

ShutterFox creates a **library** folder under Electron's user data directory. Expected packaged locations are below. Development builds use the same app name.

| System | Library |
| --- | --- |
| Windows | `%APPDATA%\ShutterFox\library` |
| macOS | `~/Library/Application Support/ShutterFox/library` |
| Linux | `${XDG_CONFIG_HOME:-~/.config}/ShutterFox/library` |

Packaged ShutterFox automatically opens an existing Pixtray library in its original location when the new location has no library, preserving the catalogue, previews and credentials without copying large files. New libraries use the locations above. Source builds also open an existing `pixtray` library when present. For an older Still installation, quit both apps and copy `Still/library` (or `still-photos/library` for source builds) into the appropriate library directory before opening ShutterFox. Keep a backup before moving any library. There you will find the SQLite catalogue, cached thumbnails, optional face crops, installed models and encrypted Google credentials. On each startup ShutterFox restricts the library tree to your account (0700 directories and 0600 files on Unix; protected account and SYSTEM ACLs on Windows) before opening the database, including older libraries. Links, hard-linked files and special files inside the library are rejected rather than followed; move them out before reopening. This can take time for large libraries. Staged export files are removed after each operation and at next startup after an interruption. Quit before copying a library for backup. Originals outside the library are never permission-repaired. Photos, metadata, face vectors and thumbnails are not separately encrypted. Keep them outside synced or shared folders and use device encryption if needed.

### Search by caption meaning

Search for a phrase such as **a dog playing on the beach** to find captions with similar meaning, such as “Puppy chasing a ball by the ocean.” Relevance combines SQLite BM25 rank with caption cosine similarity, weighted 65% to BM25 and 35% to similarity. Short queries use text matching.

ShutterFox uses the English [all-MiniLM-L6-v2 sentence transformer](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) through a [quantized ONNX model](https://huggingface.co/Xenova/all-MiniLM-L6-v2). The desktop installer includes it. When running from source, ShutterFox downloads the model and vocabulary in the background. Caption embeddings are stored in SQLite and updated in the background when captions change. Searches and inference run on your device. Keyword search stays available while captions are indexed or the model is unavailable.

### Optional caption generation (local or managed)

Choose **Settings → Captions → Caption service**. The default is local Ollama. For a managed service, choose **Gemini · API key** or **OpenAI · API key**, then save the corresponding key (encrypted using the system keychain). API usage is billed separately from a Gemini or ChatGPT subscription. Alternatively, install the official [Gemini CLI](https://github.com/google-gemini/gemini-cli) or [Codex CLI](https://github.com/openai/codex), sign in to your account in a terminal, restart ShutterFox, and choose the corresponding **Signed-in account** option. CLI sign-in may use a subscription where your provider permits it; account eligibility, quotas and CLI availability are controlled by Google/OpenAI. ShutterFox does not ask for your account password or reuse browser cookies. Ensure the CLI executable is on the application's PATH. Managed captioning sends the cached preview JPEG and catalogue context (filename, date, dimensions, camera, original metadata tags including possible GPS or other sensitive information, and confirmed person/pet names) to the selected service; it does not upload the original file or face embeddings. The local CLI services receive the same context. Video/GIF captioning sends one preview frame. After-import captioning also uses the selected service and may incur charges.

For local captioning:

1. Open **Settings → Captions → Caption service → Ollama**. If ShutterFox cannot reach Ollama, **Get Ollama** opens the official setup page for your operating system. Install and start Ollama, then click **Refresh caption models**. ShutterFox connects on `127.0.0.1:11434`.
2. Click **Install recommended model** to download and set up the suggested model from ShutterFox. Ollama stores the model locally. The download shows progress and can be cancelled. Automatic mode uses the suggested model if it is installed and within the estimated size budget, or the smallest compatible installed model within that budget. You can choose any listed model and ShutterFox remembers your choice. The list includes locally installed models that accept images and generate text.
3. In **Settings**, set **Generate captions** to **After import** to fill blank captions on newly imported photos. The default is **On demand**. Use **Caption detail** to choose a brief caption (one short sentence), a standard caption (one or two sentences), or a detailed caption (three to five sentences). Brief is the default. These preferences are saved in the library.
4. For one photo, open its details and click **Generate caption**. For a group of photos, select their cards and click **Caption selection**. To caption an entire album, open it from **Albums** and click **Caption album** below its name. To fill blank captions across the library, open **Needs captions** and click **Fill missing captions**. The album and library actions include photos outside the current search.

ShutterFox suggests [Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl:2b-instruct) for a typical CPU, [MiniCPM-V 4.6 1B](https://ollama.com/library/minicpm-v4.6:1b) below 7.5 GiB of RAM or four available CPU threads, and [Qwen3-VL 4B Instruct](https://ollama.com/library/qwen3-vl:4b-instruct) from 15 GiB of RAM and eight available CPU threads. These are starting points. The model size shown in the picker is its disk size. Actual RAM use and caption speed depend on the model and machine.

With Ollama, ShutterFox sends the cached preview JPEG and the same catalogue context only to the local Ollama process. Captions use confirmed, named people and pets; suggested matches and unnamed detections are not treated as identities. The inspector warns when a detected face or pet has not been confirmed and named, and caption results warn when those identities may be missing. Video and GIF captioning, face recognition, and pet recognition use a single preview frame. Local captions run on CPU; all caption services process one item at a time and save as each finishes. The batch fills blank captions and preserves captions saved while it is running. The progress bar shows how many items the batch has processed. **Pause** lets the current item finish and holds the batch until you click **Resume**. Use **Cancel** to stop and run the batch again to continue with blank captions. Generated captions can contain errors and can be edited, searched and exported like any other caption.

### Face recognition on import

The desktop installer includes the face and pet recognition models, so imports and scans can run offline from the first launch. When running from source with `npm start`, ShutterFox downloads missing models in the background and caches the verified files in the library's `models` directory. The reduced development build has no ONNX support and uses a separate catalogue.

| Model | Source and upstream terms |
| --- | --- |
| YuNet detector | [face_detection_yunet_2023mar.onnx](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/face_detection_yunet_2023mar.onnx) · [MIT](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/LICENSE) |
| SFace encoder | [face_recognition_sface_2021dec.onnx](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface/face_recognition_sface_2021dec.onnx) · [Apache 2.0](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_recognition_sface/LICENSE) |

ShutterFox scans each new photo on this device before adding it to the library. If a scan fails, the photo can be retried by importing it again. Use **People → Scan existing photos** to scan photos from earlier versions or after clearing face data. The library worker processes one cached image at a time, detects faces on a 640-pixel canvas, aligns five landmarks and computes normalised embeddings. Small or obscured faces may be missed. A cosine similarity score over 0.42 suggests a match to a group exemplar.

Detected faces are pre-grouped in **People**. Drag a person card onto **Hidden faces** to hide the whole group. Open **Review faces** to see a group together, confirm suggestions, or drag individual faces onto an existing group, **New group**, or **Hidden faces**. You can also use **Move selected** or **Hide selected**. Restore hidden faces from **People → Hidden faces**. Use **Discard selected** to remove incorrect detections and **Name or merge** to combine whole groups. In the inspector, split a detected face into its own group, remove the label with ×, or add a person manually. **Settings → Clear people and face data** removes all manual labels, crops, embeddings and suggestions and resets scan progress. Changing model versions requires a reset to avoid mixing embedding spaces.

### Recognise individual cats and dogs

ShutterFox scans new imports for cats and dogs. Open **Pets → Scan existing photos** to scan photos already in the library. ShutterFox runs both models on your CPU using cached previews. The models are [RF-DETR Small](https://huggingface.co/open-noodle/rfdetr-small/blob/main/README.md) and [Open Noodle Pet Recognition Small](https://huggingface.co/open-noodle/pet-recognition-small), both published under Apache 2.0.

Open **Review pet photos** to check each suggested group. You can confirm, move, hide or discard detections, then use **Name or merge** to name a pet or combine groups of the same species. Search for a confirmed name or a species such as **cats** or **dogs**, or select **With pets** to see all visible pet detections. If a scan is cancelled or some photos fail, use **Scan existing photos** again to pick up unscanned photos. **Settings → Clear pet data** deletes pet labels, crops, embeddings and suggestions and resets pet scan progress.

### Optional Google Drive

Open **Cloud destinations → Configure in Settings → How to set up Google Drive** for the guided setup and links. Google currently requires you to create your own Desktop app OAuth client; ShutterFox lets you select the downloaded JSON directly instead of moving it into the library. Keep the JSON private. After connecting, select photos and choose **Export → Google Drive**. Only files you choose are uploaded. Disconnect removes the locally encrypted credentials; revoke access separately in your Google account if desired.

## Development and packaging

| Command | Purpose |
| --- | --- |
| `npm run build` | Strict type check, esbuild main/preload/worker bundles and Vite renderer |
| `npm run lint` | ESLint checks for the TypeScript application and tests |
| `npm test` | Full build, native integration suite using Electron's Node ABI and Electron end-to-end test with temporary data and native picker responses supplied by the test |
| `npm run test:offline` | Reduced development checks when core build packages and jsdom are installed. Skips ExifTool and ONNX and isolates the reduced catalogue in `reduced-library` |
| `npm run package` | Full rebuild, verified model downloads, and signed host installers in `release/signed/` (requires signing credentials) |
| `npm run package:unsigned` | Explicitly unsigned local test installers in `release/unsigned/`; do not distribute |

For new renderer controls, prefer [Base UI](https://base-ui.com/react/) primitives over hand-built interactive widgets. Use the shared `SelectField` and `CheckboxField` components for consistent behavior and styling; dialogs and gallery actions use Base UI directly. Keep native text inputs and ordinary action buttons where no richer primitive is needed.

To package this machine, run `npm ci --onnxruntime-node-install=skip` and then `npm run package` with an internet connection for the bundled models. Signed output is in `release/signed/`, named `ShutterFox-0.1.0-<os>-<arch>.<ext>`. On macOS, set `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY` (path to your private App Store Connect `.p8` key), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`; signing and notarization must both succeed. On Windows, set `CSC_LINK` and `CSC_KEY_PASSWORD` for a trusted code-signing certificate. On Linux, import a release GPG key and set `SHUTTERFOX_GPG_FINGERPRINT` (full fingerprint) and `SHUTTERFOX_GPG_PASSPHRASE`; detached `.asc` signatures and `shutterfox-release-key.asc` are generated alongside packages. Publish the trusted release public-key fingerprint through an independent channel and verify packages with `gpg --verify <package>.asc <package>`. Linux package-manager trust is separate from detached signatures. The first Linux release uses GPG fingerprint **`3DE8 EE56 F196 804A E356 8FEF 870C 15FE 4315 AF11`**. Compare it against a source you trust independently of the release download; the key is included in each release for verification, but a key downloaded alongside a package is not independent proof of identity. The `Signed Linux release` workflow runs for `v*` tags, requires an approved `release` environment and `SHUTTERFOX_GPG_PRIVATE_KEY`, `SHUTTERFOX_GPG_FINGERPRINT`, `SHUTTERFOX_GPG_PASSPHRASE` secrets, and publishes signed Linux packages only after tests and signing succeed. Mac and Windows require separate signing and notarization before public distribution. Do not commit signing material or distribute artifacts from `release/unsigned/`.

On Linux, `npm run package` builds AppImage and DEB; install `rpmbuild` (usually provided by the `rpm` package) to build the RPM too. The DEB build may need `fakeroot`. Install the DEB with `sudo apt install ./release/signed/ShutterFox-*.deb`, the RPM with your distribution's package manager, or make the AppImage executable and run it. FFmpeg/FFprobe and, on Unix, Perl remain optional system requirements as described above. Existing `Pixtray-*` files in `release/` are older builds and will not change when source files change; build and install a new `ShutterFox-*` package, then remove the old `pixtray` installation and unpin its old dock launcher. When running from source on Linux instead, run `npm run install:launcher` once to register the ShutterFox desktop entry and hicolor icons, then quit the running Electron process and open ShutterFox from the application launcher after `npm run build`. Re-pin that launcher if the dock still shows the old generic initial; on desktops that cache application icons until login, log out and back in.

The [CI matrix](.github/workflows/desktop.yml) tests macOS, Windows and Linux, and stores unsigned packages as CI artifacts for testing only. Linux builds use rpm and fakeroot with Xvfb for window testing. Set `SHUTTERFOX_HOMEPAGE` to your project URL when packaging outside a repository. Configure a real release identity, signing and Apple notarisation before public distribution: the maintainer address in `package.json` is currently a placeholder.

The [plan](PLAN.md) describes the boundaries. Main owns native dialogs, guarded IPC, credentials and cloud requests. Preload exposes validated actions and native drop handling. The worker owns SQLite WAL migrations, search, media processing, face scans and copy preparation. React and Zustand render small keyset pages of 96 items through TanStack Virtual. The renderer has no Node integration and uses a restricted protocol for cached images and playback of indexed media. The tests use small ONNX graphs with predictable outputs. Testing recognition accuracy requires the YuNet and SFace models and an authorised set of photos.

## Contributing and support

Questions, bugs, feature requests and documentation fixes are welcome as [GitHub issues](../../issues). The project is maintained by [@edwardmfho](https://github.com/edwardmfho). Before opening an issue, check for an existing report. For a bug, include your operating system, ShutterFox and Node versions (if running from source), steps to reproduce, expected and actual results, and relevant error output. **Remove photos, file paths, GPS coordinates, API keys and other personal information** from logs or screenshots before posting. For a feature request, describe the use case and desired behavior.

If you want to propose a change, open an issue first for larger work, then submit a pull request with a focused description and any relevant tests. Run `npm run lint` and `npm test` before submitting when your environment supports the native dependencies; explain any checks you could not run. Contributions are subject to the repository's licensing status described below—please raise licensing questions before submitting code.

## Security

Do not put passwords, OAuth credentials, private photos, or unredacted library databases in a public issue. For a potential security vulnerability, open an issue **without exploit details or sensitive data** to request a private reporting channel from the maintainer; do not publish a proof of concept there. No dedicated security contact or private reporting policy is currently published. App and album passwords are access locks, **not encryption**; see [Optional passwords](#optional-passwords) and [Library and privacy](#library-and-privacy).

## License

A project-wide license has not been published in this repository. Until the maintainer adds a `LICENSE` file, do not assume that the source or binaries are licensed for reuse, modification or redistribution. For licensing or permission requests, [open an issue](../../issues). Bundled fonts and downloaded third-party models have separate upstream terms linked above.
