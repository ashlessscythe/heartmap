import AuthenticationServices
import Capacitor

/// Sign in with Apple, through iOS's own sheet. Asks for no name and no email: only who it is, so someone can get back
/// into their Heartmap on a new phone. The web app reaches it as HeartmapNative.apple (native-entry.js) and hands what
/// Apple answers to the server, which checks it (src/apple.js).
@objc(AppleSignInPlugin)
public class AppleSignInPlugin: CAPPlugin, CAPBridgedPlugin, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "AppleSignInPlugin"
    public let jsName = "AppleSignIn"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
    ]
    private var call: CAPPluginCall?
    private var controller: ASAuthorizationController?

    /// nonce: what Apple signs into its answer (already hashed). Resolves { idToken, code }, or { cancelled: true }.
    @objc func signIn(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce") else { call.reject("nonce is required"); return }
        DispatchQueue.main.async {
            guard self.call == nil else { call.reject("Apple is already asking."); return }
            self.call = call
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = []
            request.nonce = nonce
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.controller = controller
            controller.performRequests()
        }
    }

    private func finish(_ answer: (CAPPluginCall) -> Void) {
        if let call = call { answer(call) }
        call = nil
        controller = nil
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        finish { call in
            guard let who = authorization.credential as? ASAuthorizationAppleIDCredential,
                  let token = who.identityToken.flatMap({ String(data: $0, encoding: .utf8) }),
                  let code = who.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) }) else {
                call.reject("Apple didn't answer. Try again."); return
            }
            call.resolve(["idToken": token, "code": code])
        }
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        finish { call in
            if (error as? ASAuthorizationError)?.code == .canceled { call.resolve(["cancelled": true]); return }
            call.reject("Sign in with Apple didn't work. Check that this iPhone is signed in to an Apple Account, then try again.")
        }
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
