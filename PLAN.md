# ShutterFox implementation plan

1. Build the sandboxed Electron window and preload. Keep SQL, hashing, thumbnails and recursive directory traversal in a worker. Render lightweight cursor pages and load details separately.
2. Layer ExifTool ingestion, caption and favourite edits, collection queries and album membership over the same repository. Preserve scroll by updating rows in place.
3. Install missing YuNet and SFace models from OpenCV Zoo on startup and run them locally when importing or scanning photos. Persist suggestions separately from approved identities. Allow corrections, merging and deletion.
4. Export through a native directory picker or an authenticated provider. Use disposable files for transformed copies and keep tokens in the main process.
5. Exercise the repository and image pipeline against temporary libraries, run the compiled UI in Electron and build installers on native CI runners.
