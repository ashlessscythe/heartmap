import Capacitor
import UIKit
import UniformTypeIdentifiers

/// Lets automatic backups go to a folder the person picks in the Files picker (iCloud Drive, On My iPhone, a USB
/// drive, or a cloud app that shows in Files), instead of only the app's own folder. iOS hands back a security-scoped
/// URL; a bookmark of it is kept in UserDefaults so the folder can be reopened on later launches. The web app reaches
/// this as HeartmapNative.backup (native-entry.js), which writes a backup a piece at a time: write (first piece),
/// append, finish or abort. The pieces go to a file in the app's own temporary folder; finish copies the whole file
/// into the chosen folder in one coordinated write, which is what iCloud Drive and other file providers expect
/// (writing piece by piece straight into an iCloud folder could leave some backups out). holdOn/letGo ask iOS for a
/// little time to finish a backup if the app is closed while it runs.
@objc(BackupFolderPlugin)
public class BackupFolderPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "BackupFolderPlugin"
    public let jsName = "BackupFolder"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "abort", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "holdOn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "letGo", returnType: CAPPluginReturnPromise),
    ]
    private var task: UIBackgroundTaskIdentifier = .invalid
    private let key = "heartmap.backupFolder"
    private var pickCall: CAPPluginCall?

    // MARK: choosing the folder

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else { call.reject("No window to show the picker in"); return }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            picker.allowsMultipleSelection = false
            if let url = self.folderURL() { picker.directoryURL = url }
            self.pickCall = call
            vc.present(picker, animated: true)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickCall else { return }
        pickCall = nil
        guard let url = urls.first else { call.resolve(["cancelled": true]); return }
        let ok = url.startAccessingSecurityScopedResource()
        defer { if ok { url.stopAccessingSecurityScopedResource() } }
        do {
            let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
            UserDefaults.standard.set(data, forKey: key)
            call.resolve(["name": url.lastPathComponent, "path": BackupFolderPlugin.displayPath(url)])
        } catch {
            call.reject("Heartmap can't keep using that folder: \(error.localizedDescription)")
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickCall?.resolve(["cancelled": true])
        pickCall = nil
    }

    @objc func info(_ call: CAPPluginCall) {
        if let url = folderURL() { call.resolve(["name": url.lastPathComponent, "path": BackupFolderPlugin.displayPath(url)]) }
        else { call.resolve(["name": NSNull(), "path": NSNull()]) }
    }

    /// The folder as Files shows it: "iCloud Drive › Backups", "On My iPhone › Heartmap backups", or the last few
    /// folders of the path for other places.
    static func displayPath(_ url: URL) -> String {
        let parts = url.standardizedFileURL.pathComponents
        func after(_ i: Int) -> [String] { Array(parts[(i + 1)...]) }
        if let i = parts.firstIndex(of: "com~apple~CloudDocs") { return (["iCloud Drive"] + after(i)).joined(separator: " › ") }
        if let i = parts.firstIndex(of: "Mobile Documents"), i + 1 < parts.count {
            // Another app's folder in iCloud Drive: Mobile Documents/iCloud~com~maker~App/Documents/…
            let app = parts[i + 1].split(separator: "~").last.map(String.init) ?? parts[i + 1]
            return (["iCloud Drive", app] + after(i + 1).filter { $0 != "Documents" }).joined(separator: " › ")
        }
        if let i = parts.firstIndex(of: "File Provider Storage") { return (["On My iPhone"] + after(i)).joined(separator: " › ") }
        return parts.suffix(3).joined(separator: " › ")
    }

    @objc func clear(_ call: CAPPluginCall) {
        UserDefaults.standard.removeObject(forKey: key)
        call.resolve()
    }

    /// The chosen folder, from its bookmark (refreshed if iOS says it's stale), or nil if none or it's gone.
    private func folderURL() -> URL? {
        guard let data = UserDefaults.standard.data(forKey: key) else { return nil }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else { return nil }
        if stale {
            let ok = url.startAccessingSecurityScopedResource()
            if let fresh = try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil) {
                UserDefaults.standard.set(fresh, forKey: key)
            }
            if ok { url.stopAccessingSecurityScopedResource() }
        }
        return url
    }

    /// Runs `body` with the folder open, rejecting the call with a message the app shows if it can't be reached.
    private func inFolder(_ call: CAPPluginCall, _ body: (URL) throws -> Void) {
        guard let folder = folderURL() else { call.reject("The backup folder can't be found. Choose it again."); return }
        let ok = folder.startAccessingSecurityScopedResource()
        defer { if ok { folder.stopAccessingSecurityScopedResource() } }
        do { try body(folder) } catch { call.reject("Couldn't save to \(folder.lastPathComponent): \(error.localizedDescription)") }
    }

    /// A plain file name only: no folders, nothing hidden.
    private func fileName(_ call: CAPPluginCall) -> String? {
        guard let n = call.getString("name"), !n.isEmpty, !n.contains("/"), !n.hasPrefix(".") else { call.reject("Bad file name"); return nil }
        return n
    }

    // MARK: writing a backup

    /// Where a backup is put together before it's copied into the chosen folder.
    private func partURL(_ name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("backup-parts", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("\(name).part")
    }

    @objc func write(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        guard let b64 = call.getString("data"), let bytes = Data(base64Encoded: b64) else { call.reject("data must be base64"); return }
        let append = call.getBool("append", false)
        do {
            let part = try partURL(name)
            if append, FileManager.default.fileExists(atPath: part.path) {
                let h = try FileHandle(forWritingTo: part)
                defer { try? h.close() }
                try h.seekToEnd()
                try h.write(contentsOf: bytes)
            } else {
                try bytes.write(to: part)
            }
            call.resolve()
        } catch { call.reject("Couldn't put the backup together: \(error.localizedDescription)") }
    }

    /// Runs `body` on `url` inside a coordinated write, so iCloud Drive and other providers see one whole change.
    private func coordinated(_ url: URL, _ options: NSFileCoordinator.WritingOptions, _ body: (URL) throws -> Void) throws {
        var outer: NSError?, inner: Error?
        NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: options, error: &outer) { u in
            do { try body(u) } catch { inner = error }
        }
        if let e = outer ?? inner { throw e }
    }

    @objc func finish(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        guard let part = try? partURL(name), FileManager.default.fileExists(atPath: part.path) else { call.reject("The backup file is missing"); return }
        inFolder(call) { folder in
            defer { try? FileManager.default.removeItem(at: part) }
            try coordinated(folder.appendingPathComponent(name), .forReplacing) { dest in
                if FileManager.default.fileExists(atPath: dest.path) { try FileManager.default.removeItem(at: dest) }
                try FileManager.default.copyItem(at: part, to: dest)
            }
            call.resolve()
        }
    }

    @objc func abort(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        if let part = try? partURL(name) { try? FileManager.default.removeItem(at: part) }
        call.resolve()
    }

    @objc func list(_ call: CAPPluginCall) {
        inFolder(call) { folder in
            // A file iCloud has moved off the phone shows as ".name.icloud"; it's still that backup.
            let names = try FileManager.default.contentsOfDirectory(atPath: folder.path).map { n -> String in
                n.hasPrefix(".") && n.hasSuffix(".icloud") ? String(n.dropFirst().dropLast(7)) : n
            }
            call.resolve(["files": names])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        inFolder(call) { folder in
            try coordinated(folder.appendingPathComponent(name), .forDeleting) { try FileManager.default.removeItem(at: $0) }
            call.resolve()
        }
    }

    // MARK: finishing in the background

    @objc func holdOn(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.task == .invalid {
                self.task = UIApplication.shared.beginBackgroundTask(withName: "Heartmap backup") { self.end() }
            }
            call.resolve()
        }
    }

    @objc func letGo(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.end(); call.resolve() }
    }

    private func end() {
        if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
    }
}
