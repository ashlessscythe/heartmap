import Capacitor
import LocalAuthentication

/// Face ID (or Touch ID) for the app lock, through iOS's own LocalAuthentication. The face never reaches the app:
/// iOS only answers yes or no. The web app reaches it as HeartmapNative.biometric (native-entry.js). With a Heartmap
/// passcode set, that passcode is the fallback (biometrics only here); without one, the iPhone's own passcode is.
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
    /// "fallback" (they tapped Use passcode), "cancel", "unavailable" (the iPhone has no passcode at all, so there is
    /// nothing to check) or "failed". devicePasscode: true lets the iPhone's passcode stand in when Face ID can't.
    @objc func verify(_ call: CAPPluginCall) {
        let ctx = LAContext()
        let device = call.getBool("devicePasscode") ?? false
        let policy: LAPolicy = device ? .deviceOwnerAuthentication : .deviceOwnerAuthenticationWithBiometrics
        if !device { ctx.localizedFallbackTitle = call.getString("fallback") ?? "Use passcode" }
        ctx.localizedCancelTitle = call.getString("cancel") ?? "Cancel"
        let reason = call.getString("reason") ?? "Unlock Heartmap"
        var canError: NSError?
        if !ctx.canEvaluatePolicy(policy, error: &canError) {
            let code = (canError as? LAError)?.code
            call.resolve(["ok": false, "reason": code == .passcodeNotSet ? "unavailable" : "failed"]); return
        }
        ctx.evaluatePolicy(policy, localizedReason: reason) { ok, error in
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
