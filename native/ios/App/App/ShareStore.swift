import Foundation
import Security

/// Where the share sheet leaves what was shared, and where the app picks it up (built into both): the Keychain group the
/// app shares with its extensions, like WidgetStore. It holds photos already made smaller, links and text. Videos are too
/// big for it: they wait as files in the App Group's folder. Each share has an id; its photos and videos are kept first,
/// and the list that names them last, so half a share is never picked up.
enum ShareStore {
    private static let service = "info.tonysapps.heartmap.shared-in"
    static let maxAge: TimeInterval = 24 * 3600

    private static func query(_ account: String?) -> [String: Any]? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "HeartmapSharedKeychain") as? String else { return nil }
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccessGroup as String: group]
        if let account = account { q[kSecAttrAccount as String] = account }
        return q
    }
    static func write(_ account: String, _ data: Data) -> Bool {
        guard var q = query(account) else { return false }
        SecItemDelete(q as CFDictionary)
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
    static func read(_ account: String) -> Data? {
        guard var q = query(account) else { return nil }
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    /// Every item's name and when it was put there.
    private static func all() -> [(account: String, created: Date)] {
        guard var q = query(nil) else { return [] }
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitAll
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let items = out as? [[String: Any]] else { return [] }
        return items.compactMap { item in
            (item[kSecAttrAccount as String] as? String).map { ($0, item[kSecAttrCreationDate as String] as? Date ?? .distantPast) }
        }
    }
    private static func remove(_ account: String) { if let q = query(account) { SecItemDelete(q as CFDictionary) } }

    /// The list of a share is "<id>", and its photos "<id>/0", "<id>/1"…
    static func photoName(_ id: String, _ n: Int) -> String { "\(id)/\(n)" }
    /// Finished shares, oldest first.
    static func shares() -> [String] { all().filter { !$0.account.contains("/") }.sorted { $0.created < $1.created }.map { $0.account } }
    static func discard(_ id: String) {
        if UUID(uuidString: id) != nil, let folder = videos { try? FileManager.default.removeItem(at: folder.appendingPathComponent(id, isDirectory: true)) }
        for item in all() where item.account == id || item.account.hasPrefix(id + "/") { remove(item.account) }
    }
    /// Forgets what nobody picked up within a day.
    static func sweep() {
        let cutoff = Date().addingTimeInterval(-maxAge), files = FileManager.default
        for item in all() where item.created < cutoff { remove(item.account) }
        guard let folder = videos, let shares = try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.creationDateKey]) else { return }
        for share in shares where ((try? share.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast) < cutoff { try? files.removeItem(at: share) }
    }

    // MARK: - Videos

    /// The largest video handed over. The app keeps a minute of it, made smaller.
    static let maxVideo = 500 * 1024 * 1024
    private static var videos: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.info.tonysapps.heartmap")?.appendingPathComponent("Shared", isDirectory: true)
    }
    /// Copies a video in as "<id>/<n>.<ext>"; that name, or nil if it couldn't be.
    static func addVideo(_ source: URL, _ id: String, _ n: Int) -> String? {
        guard let folder = videos?.appendingPathComponent(id, isDirectory: true) else { return nil }
        let ext = source.pathExtension.lowercased(), name = "\(n).\(["mp4", "mov", "m4v"].contains(ext) ? ext : "mov")"
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var target = folder.appendingPathComponent(name)
            try FileManager.default.copyItem(at: source, to: target)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try target.setResourceValues(values)
            return "\(id)/\(name)"
        } catch { return nil }
    }
    /// Where a video is, for a name made by addVideo and nothing else.
    static func video(_ name: String) -> URL? {
        let parts = name.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2, UUID(uuidString: parts[0]) != nil, parts[1].range(of: "^[0-9]+\\.(mp4|mov|m4v)$", options: .regularExpression) != nil else { return nil }
        return videos?.appendingPathComponent(name)
    }
}
