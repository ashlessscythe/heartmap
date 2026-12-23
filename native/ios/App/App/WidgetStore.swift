import Foundation
import Security

/// Where the app leaves what the Home Screen widgets show, and where they read it: the Keychain group the app shares
/// with its extensions (built into both). It is encrypted by iOS, stays on this iPhone and isn't in backups restored
/// to another one. One item holds the words for every space and day (JSON, public/js/widget.js), and one each photo.
enum WidgetStore {
    private static let service = "info.tonysapps.heartmap.widget"
    private static let words = "days", photo = "photo:"

    private static func query(_ account: String?) -> [String: Any]? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "HeartmapSharedKeychain") as? String else { return nil }
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccessGroup as String: group]
        if let account = account { q[kSecAttrAccount as String] = account }
        return q
    }
    private static func read(_ account: String) -> Data? {
        guard var q = query(account) else { return nil }
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    private static func write(_ account: String, _ data: Data) -> Bool {
        guard var q = query(account) else { return false }
        let status = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status != errSecItemNotFound { return status == errSecSuccess }
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func days() -> Data? { read(words) }
    static func setDays(_ data: Data) -> Bool { write(words, data) }
    static func photo(_ id: String) -> Data? { read(photo + id) }
    static func setPhoto(_ id: String, _ data: Data) -> Bool { write(photo + id, data) }
    static func photos() -> [String] {
        guard var q = query(nil) else { return [] }
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitAll
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let items = out as? [[String: Any]] else { return [] }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }.filter { $0.hasPrefix(photo) }.map { String($0.dropFirst(photo.count)) }
    }
    static func removePhoto(_ id: String) { if let q = query(photo + id) { SecItemDelete(q as CFDictionary) } }
    static func clear() { if let q = query(nil) { SecItemDelete(q as CFDictionary) } }
}
