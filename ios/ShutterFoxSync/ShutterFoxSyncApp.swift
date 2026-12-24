import SwiftUI
import Photos
import ImageIO
import UniformTypeIdentifiers

@main
struct ShutterFoxSyncApp: App {
    var body: some Scene {
        WindowGroup { SyncView() }
    }
}

@MainActor
final class SyncModel: ObservableObject {
    struct Album: Identifiable, Hashable {
        let id: String
        let title: String
        let count: Int
    }

    @Published var albums: [Album] = []
    @Published var selected = ""
    @Published var host = UserDefaults.standard.string(forKey: "desktopHost") ?? ""
    @Published var port = ""
    @Published var code = ""
    @Published var message = "Select an album to sync."
    @Published var running = false
    @Published var processed = 0
    @Published var total = 0

    func loadAlbums() async {
        let authorization = await withCheckedContinuation { continuation in
            PHPhotoLibrary.requestAuthorization(for: .readWrite) { continuation.resume(returning: $0) }
        }
        guard authorization == .authorized else {
            message = "Allow full Photos access in Settings to choose albums. Limited access cannot list all albums."
            return
        }
        var found: [Album] = []
        for type in [PHAssetCollectionType.album, .smartAlbum] {
            let collections = PHAssetCollection.fetchAssetCollections(with: type, subtype: .any, options: nil)
            collections.enumerateObjects { collection, _, _ in
                let count = PHAsset.fetchAssets(in: collection, options: nil).count
                if count > 0 {
                    found.append(Album(id: collection.localIdentifier, title: collection.localizedTitle ?? "Untitled", count: count))
                }
            }
        }
        albums = found.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        if selected.isEmpty { selected = albums.first?.id ?? "" }
    }

    private func checkpoint(_ album: String) -> String { "synced:\(host):\(album)" }

    func reset() {
        guard !selected.isEmpty else { return }
        UserDefaults.standard.removeObject(forKey: checkpoint(selected))
        message = "Next sync will resend every item. Desktop duplicates will be skipped."
    }

    func sync() async {
        guard !running else { return }
        let address = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let portNumber = Int(port), (1...65535).contains(portNumber),
              let url = URL(string: "http://\(address):\(portNumber)/upload"),
              url.host == address, code.range(of: "^[0-9a-fA-F]{32}$", options: .regularExpression) != nil,
              let collection = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [selected], options: nil).firstObject else {
            message = "Enter a valid desktop IP address, port and 32-character pairing code; select an album."
            return
        }
        UserDefaults.standard.set(address, forKey: "desktopHost")
        running = true
        defer { running = false }
        let assets = PHAsset.fetchAssets(in: collection, options: nil)
        let saved = Set(UserDefaults.standard.stringArray(forKey: checkpoint(selected)) ?? [])
        var done = saved
        var pending: [PHAsset] = []
        assets.enumerateObjects { asset, _, _ in
            if !saved.contains(asset.localIdentifier) { pending.append(asset) }
        }
        processed = 0
        total = pending.count
        var failed = 0
        for asset in pending {
            do {
                let (file, name) = try await export(asset)
                defer { try? FileManager.default.removeItem(at: file) }
                var request = URLRequest(url: url)
                request.httpMethod = "POST"
                request.setValue(code.lowercased(), forHTTPHeaderField: "X-ShutterFox-Code")
                request.setValue(Data(name.utf8).base64EncodedString(), forHTTPHeaderField: "X-ShutterFox-Name")
                request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
                request.setValue(String(try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int ?? 0), forHTTPHeaderField: "Content-Length")
                let (body, response) = try await URLSession.shared.upload(for: request, fromFile: file)
                guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                    throw NSError(domain: "ShutterFox", code: 1, userInfo: [NSLocalizedDescriptionKey: "Desktop rejected \(name): \(String(data: body, encoding: .utf8) ?? "unknown error")"])
                }
                done.insert(asset.localIdentifier)
                UserDefaults.standard.set(Array(done), forKey: checkpoint(selected))
            } catch {
                failed += 1
                message = "\(asset.localIdentifier): \(error.localizedDescription)"
            }
            processed += 1
        }
        if failed == 0 { message = "Sync complete: \(processed) sent, \(assets.count - pending.count) already synced. Refresh the desktop library." }
        else { message = "Sync finished with \(failed) failures. Tap Sync to retry; last error: \(message)" }
    }

    private func export(_ asset: PHAsset) async throws -> (URL, String) {
        let resources = PHAssetResource.assetResources(for: asset)
        let wanted: [PHAssetResourceType] = asset.mediaType == .video ? [.fullSizeVideo, .video] : [.fullSizePhoto, .photo]
        guard let resource = wanted.compactMap({ type in resources.first { $0.type == type } }).first else {
            throw NSError(domain: "ShutterFox", code: 2, userInfo: [NSLocalizedDescriptionKey: "No photo or video resource available"])
        }
        let rawName = (resource.originalFilename as NSString).lastPathComponent
        let ext = (rawName as NSString).pathExtension.lowercased()
        let supported = ["jpg", "jpeg", "png", "webp", "gif", "mp4", "mov", "m4v", "webm"]
        let name = rawName.utf8.count < 240 && supported.contains(ext) ? rawName : UUID().uuidString + (ext == "heic" || ext == "heif" ? ".jpg" : "." + ext)
        let source = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext.isEmpty ? "bin" : ext)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true // Download iCloud originals on demand.
        do {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                PHAssetResourceManager.default().writeData(for: resource, toFile: source, options: options) { error in
                    if let error { continuation.resume(throwing: error) }
                    else { continuation.resume() }
                }
            }
            if ext == "heic" || ext == "heif" {
                let jpeg = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension("jpg")
                guard let image = CGImageSourceCreateWithURL(source as CFURL, nil),
                      let output = CGImageDestinationCreateWithURL(jpeg as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
                    throw NSError(domain: "ShutterFox", code: 3, userInfo: [NSLocalizedDescriptionKey: "Cannot convert HEIC photo"])
                }
                CGImageDestinationAddImageFromSource(output, image, 0, nil)
                guard CGImageDestinationFinalize(output) else {
                    throw NSError(domain: "ShutterFox", code: 4, userInfo: [NSLocalizedDescriptionKey: "Cannot save JPEG photo"])
                }
                try? FileManager.default.removeItem(at: source)
                return (jpeg, name)
            }
            guard supported.contains(ext) else {
                throw NSError(domain: "ShutterFox", code: 5, userInfo: [NSLocalizedDescriptionKey: "Unsupported file format: \(ext)"])
            }
            return (source, name)
        } catch {
            try? FileManager.default.removeItem(at: source)
            throw error
        }
    }
}

struct SyncView: View {
    @StateObject private var model = SyncModel()
    var body: some View {
        NavigationStack {
            Form {
                Section("Desktop (same private Wi-Fi)") {
                    TextField("IP address", text: $model.host).textInputAutocapitalization(.never).keyboardType(.numbersAndPunctuation)
                    TextField("Port", text: $model.port).keyboardType(.numberPad)
                    SecureField("Pairing code", text: $model.code).textInputAutocapitalization(.never)
                }
                Section("Photos album") {
                    Picker("Sync from", selection: $model.selected) {
                        ForEach(model.albums) { album in
                            Text("\(album.title) (\(album.count))").tag(album.id)
                        }
                    }
                    Button("Reload albums") { Task { await model.loadAlbums() } }
                    Button("Resend all from this album") { model.reset() }.disabled(model.running || model.selected.isEmpty)
                }
                Section {
                    Button(model.running ? "Syncing…" : "Sync now") { Task { await model.sync() } }
                        .disabled(model.running || model.selected.isEmpty)
                    if model.running { ProgressView(value: Double(model.processed), total: Double(max(1, model.total))) }
                    Text(model.message)
                } footer: {
                    Text("Add-only: photos removed from the album are not deleted from ShutterFox. Transfers are unencrypted: use only a trusted private Wi-Fi network. iCloud originals may take time to download. Keep both apps open.")
                }
            }
            .navigationTitle("ShutterFox Sync")
            .task { await model.loadAlbums() }
        }
    }
}
