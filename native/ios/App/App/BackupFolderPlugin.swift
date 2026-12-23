import Capacitor
import UIKit
import UniformTypeIdentifiers

/// Lets automatic backups go to a folder the person picks in the Files picker (iCloud Drive, On My iPhone, a USB
/// drive, or a cloud app that shows in Files), instead of only the app's own folder. iOS hands back a security-scoped
/// URL; a bookmark of it is kept in UserDefaults so the folder can be reopened on later launches. The web app reaches
/// this as HeartmapNative.backup (native-entry.js), which writes a backup a piece at a time: write (first piece),
/// append, finish (renames the .part file into place) or abort.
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
    ]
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
            call.resolve(["name": url.lastPathComponent])
        } catch {
            call.reject("Heartmap can't keep using that folder: \(error.localizedDescription)")
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickCall?.resolve(["cancelled": true])
        pickCall = nil
    }

    @objc func info(_ call: CAPPluginCall) {
        if let url = folderURL() { call.resolve(["name": url.lastPathComponent]) } else { call.resolve(["name": NSNull()]) }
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

    @objc func write(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        guard let b64 = call.getString("data"), let bytes = Data(base64Encoded: b64) else { call.reject("data must be base64"); return }
        let append = call.getBool("append", false)
        inFolder(call) { folder in
            let part = folder.appendingPathComponent(".\(name).part")
            if append, FileManager.default.fileExists(atPath: part.path) {
                let h = try FileHandle(forWritingTo: part)
                defer { try? h.close() }
                try h.seekToEnd()
                try h.write(contentsOf: bytes)
            } else {
                try bytes.write(to: part, options: .atomic)
            }
            call.resolve()
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        inFolder(call) { folder in
            let part = folder.appendingPathComponent(".\(name).part"), dest = folder.appendingPathComponent(name)
            if FileManager.default.fileExists(atPath: dest.path) { try FileManager.default.removeItem(at: dest) }
            try FileManager.default.moveItem(at: part, to: dest)
            call.resolve()
        }
    }

    @objc func abort(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        inFolder(call) { folder in
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(".\(name).part"))
            call.resolve()
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        inFolder(call) { folder in
            call.resolve(["files": try FileManager.default.contentsOfDirectory(atPath: folder.path)])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let name = fileName(call) else { return }
        inFolder(call) { folder in
            try FileManager.default.removeItem(at: folder.appendingPathComponent(name))
            call.resolve()
        }
    }
}
