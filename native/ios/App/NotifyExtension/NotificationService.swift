import CryptoKit
import Foundation
import Security
import UserNotifications

/// Notifications arrive with fixed words ("Something new in your story.") and the real ones encrypted in `e`
/// (src/apns.js), so Apple can't read them. This runs on the phone before iOS shows one, decrypts it with the key the
/// app put in the shared Keychain group, and puts the real words in. If anything is missing, the fixed words show.
class NotificationService: UNNotificationServiceExtension {
    private struct Words: Decodable { let title: String; let body: String; let route: String? }

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent, let words = decrypt(request.content.userInfo["e"]) else {
            contentHandler(request.content); return
        }
        content.title = words.title
        content.body = words.body
        if let route = words.route { content.userInfo["route"] = route }
        contentHandler(content)
    }

    private func decrypt(_ sealed: Any?) -> Words? {
        guard let text = sealed as? String, let data = Data(base64Encoded: text), let key = pushKey(),
              let box = try? AES.GCM.SealedBox(combined: data), let plain = try? AES.GCM.open(box, using: key) else { return nil }
        return try? JSONDecoder().decode(Words.self, from: plain)
    }

    private func pushKey() -> SymmetricKey? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "HeartmapSharedKeychain") as? String else { return nil }
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "info.tonysapps.heartmap.shared",
                                kSecAttrAccount as String: "push", kSecAttrAccessGroup as String: group,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data,
              let text = String(data: data, encoding: .utf8), let raw = Data(base64Encoded: text), raw.count == 32 else { return nil }
        return SymmetricKey(data: raw)
    }
}
