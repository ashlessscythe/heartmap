import Capacitor
import Security

/// Keeps private spaces' keys in the iOS Keychain (this device only, readable after the first unlock), so a key
/// survives iOS clearing the web view's storage. The web app reaches it as HeartmapNative.keychain (native-entry.js).
/// The Keychain is part of iOS, so the app still uses only the system's own encryption.
@objc(KeychainPlugin)
public class KeychainPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KeychainPlugin"
    public let jsName = "Keychain"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setShared", returnType: CAPPluginReturnPromise),
    ]
    private let service = "info.tonysapps.heartmap.keys"

    private func query(_ key: String) -> [String: Any] {
        return [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else { call.reject("key is required"); return }
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { call.resolve(["value": NSNull()]); return }
        guard status == errSecSuccess, let data = out as? Data, let value = String(data: data, encoding: .utf8) else {
            call.reject("Keychain read failed (\(status))"); return
        }
        call.resolve(["value": value])
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), let value = call.getString("value") else { call.reject("key and value are required"); return }
        SecItemDelete(query(key) as CFDictionary)
        var q = query(key)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        if status == errSecSuccess { call.resolve() } else { call.reject("Keychain write failed (\(status))") }
    }

    /// Keeps a value where the notification extension can read it too (a Keychain group shared by the two). Only the
    /// key that decrypts notifications goes here; private spaces' keys stay in the app's own group.
    @objc func setShared(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), let value = call.getString("value") else { call.reject("key and value are required"); return }
        guard let group = Bundle.main.object(forInfoDictionaryKey: "HeartmapSharedKeychain") as? String else { call.reject("No shared Keychain group"); return }
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "info.tonysapps.heartmap.shared",
                                kSecAttrAccount as String: key, kSecAttrAccessGroup as String: group]
        SecItemDelete(q as CFDictionary)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        if status == errSecSuccess { call.resolve() } else { call.reject("Keychain write failed (\(status))") }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else { call.reject("key is required"); return }
        SecItemDelete(query(key) as CFDictionary)
        call.resolve()
    }
}

/// The app's web view controller: Capacitor's own, plus the plugins that live in this app (Main.storyboard uses it).
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        // Scroll like an iPhone app: Capacitor turns the spring at the ends off, and paints what shows behind it in the
        // system colour (black in dark mode). With no colour of its own the web view uses the page's, so it follows the theme.
        if let scroll = webView?.scrollView {
            scroll.bounces = true
            scroll.decelerationRate = .normal
            scroll.backgroundColor = nil
        }
        bridge?.registerPluginInstance(KeychainPlugin())
        bridge?.registerPluginInstance(BiometricPlugin())
        bridge?.registerPluginInstance(WidgetPlugin())
        bridge?.registerPluginInstance(AppleSignInPlugin())
        bridge?.registerPluginInstance(BackupFolderPlugin())
        bridge?.registerPluginInstance(ShareInboxPlugin())
    }
}
