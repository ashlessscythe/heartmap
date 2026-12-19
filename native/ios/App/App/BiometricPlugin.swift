import Capacitor
import LocalAuthentication

/// Face ID (or Touch ID) for the app lock, through iOS's own LocalAuthentication. The face never reaches the app:
/// iOS only answers yes or no. The web app reaches it as HeartmapNative.biometric (native-entry.js) and keeps its own
/// passcode as the fallback (public/js/lock.js), so it asks for biometrics only, not the iPhone's passcode.
@objc(BiometricPlugin)
public class BiometricPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricPlugin"
    public let jsName = "Biometric"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "kind", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "verify", returnType: CAPPluginReturnPromise),
    ]

    /// "faceID", "touchID" or "opticID" when it can be used now; "none" when the device has none, it isn't set up,
    /// or the person said no to Heartmap using it.
    @objc func kind(_ call: CAPPluginCall) {
        let ctx = LAContext()
        var error: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
            call.resolve(["kind": "none"]); return
        }
        switch ctx.biometryType {
        case .faceID: call.resolve(["kind": "faceID"])
        case .touchID: call.resolve(["kind": "touchID"])
        default:
            if #available(iOS 17.0, *), ctx.biometryType == .opticID { call.resolve(["kind": "opticID"]) }
            else { call.resolve(["kind": "none"]) }
        }
    }

    /// Resolves { ok: true } when iOS recognised the person. Otherwise { ok: false, reason }, where reason is
    /// "fallback" (they tapped Use passcode), "cancel" or "failed".
    @objc func verify(_ call: CAPPluginCall) {
        let ctx = LAContext()
        ctx.localizedFallbackTitle = call.getString("fallback") ?? "Use passcode"
        ctx.localizedCancelTitle = call.getString("cancel") ?? "Cancel"
        let reason = call.getString("reason") ?? "Unlock Heartmap"
        ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, error in
            if ok { call.resolve(["ok": true]); return }
            let code = (error as? LAError)?.code
            let why: String
            switch code {
            case .userFallback?: why = "fallback"
            case .userCancel?, .systemCancel?, .appCancel?: why = "cancel"
            default: why = "failed"
            }
            call.resolve(["ok": false, "reason": why])
        }
    }
}
