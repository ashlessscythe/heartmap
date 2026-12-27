import Foundation
import Security

/// Where the share sheet leaves what was shared, and where the app picks it up (built into both): the Keychain group the
/// app shares with its extensions, like WidgetStore. It holds photos already made smaller, links and text. Each share has
/// an id; its photos are kept first, and the list that names them last, so half a share is never picked up.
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
    static func discard(_ id: String) { for item in all() where item.account == id || item.account.hasPrefix(id + "/") { remove(item.account) } }
    /// Forgets what nobody picked up within a day.
    static func sweep() { for item in all() where item.created < Date().addingTimeInterval(-maxAge) { remove(item.account) } }
}
