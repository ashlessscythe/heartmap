import Capacitor
import WidgetKit

/// Hands the Home Screen widgets (the Widgets extension) what they show. The web app decides what that is
/// (public/js/widget.js) and reaches this as HeartmapNative.widget (native-entry.js).
@objc(WidgetPlugin)
public class WidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WidgetPlugin"
    public let jsName = "Widget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "photos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    /// The photos already there, so only new ones are sent.
    @objc func photos(_ call: CAPPluginCall) { call.resolve(["ids": WidgetStore.photos()]) }

    /// data: the JSON; photos: { id: base64 JPEG } to add; keep: the ids it uses (every other photo goes).
    @objc func set(_ call: CAPPluginCall) {
        guard let data = call.getString("data") else { call.reject("data is required"); return }
        for (id, value) in call.getObject("photos") ?? [:] {
            if let text = value as? String, let bytes = Data(base64Encoded: text) { _ = WidgetStore.setPhoto(id, bytes) }
        }
        guard WidgetStore.setDays(Data(data.utf8)) else { call.reject("The widgets couldn't be updated"); return }
        let keep = Set((call.getArray("keep") ?? []).compactMap { $0 as? String })
        for id in WidgetStore.photos() where !keep.contains(id) { WidgetStore.removePhoto(id) }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        WidgetStore.clear()
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
