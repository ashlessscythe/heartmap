import Capacitor

/// Gives the web app what was shared to Heartmap from other apps (ShareExtension/ShareViewController.swift). It reaches
/// this as HeartmapNative.shared (native-entry.js), and public/js/inbox.js asks where it goes.
@objc(ShareInboxPlugin)
public class ShareInboxPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ShareInboxPlugin"
    public let jsName = "ShareInbox"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "photo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "video", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discard", returnType: CAPPluginReturnPromise),
    ]

    /// Every share that's waiting: { id, title, items: [{ kind: "text", text } { kind: "photo", id, taken } or
    /// { kind: "video", id, taken }] }.
    @objc func pending(_ call: CAPPluginCall) {
        ShareStore.sweep()
        var batches: [[String: Any]] = []
        for id in ShareStore.shares() {
            guard let data = ShareStore.read(id), var share = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  share["items"] is [[String: Any]] else { continue }
            share["id"] = id
            batches.append(share)
        }
        call.resolve(["batches": batches])
    }

    /// One shared photo, as base64 JPEG.
    @objc func photo(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let data = ShareStore.read(id) else { call.reject("That photo is gone"); return }
        call.resolve(["data": data.base64EncodedString()])
    }

    /// A piece of a shared video from byte `at`, as base64: empty at the end. In pieces, so a long one never has to fit in
    /// memory whole.
    @objc func video(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let url = ShareStore.video(id) else { call.reject("That video is gone"); return }
        let at = UInt64(max(0, call.getInt("at") ?? 0))
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let file = try FileHandle(forReadingFrom: url)
                defer { try? file.close() }
                try file.seek(toOffset: at)
                call.resolve(["data": (try file.read(upToCount: 4 * 1024 * 1024) ?? Data()).base64EncodedString()])
            } catch { call.reject("That video couldn't be read") }
        }
    }

    @objc func discard(_ call: CAPPluginCall) {
        for id in (call.getArray("ids") ?? []).compactMap({ $0 as? String }) { ShareStore.discard(id) }
        call.resolve()
    }
}
