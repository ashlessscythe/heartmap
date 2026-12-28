import AVFoundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Heartmap in the share sheet. It posts nothing itself: it leaves what was shared (photos, videos, a link, text) in the
/// Keychain group it shares with the app (App/ShareStore.swift) and opens Heartmap at heartmap://share, which asks where
/// it goes. If Heartmap can't be opened from here, the person is told to open it: the app looks whenever it comes to the
/// front. What nobody picks up is forgotten after a day.
final class ShareViewController: UIViewController {
    private static let maxItems = 10

    private let spinner = UIActivityIndicatorView(style: .large)
    private let label = UILabel()
    private let doneButton = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        label.text = "Getting it ready…"
        label.font = .preferredFont(forTextStyle: .body)
        label.textAlignment = .center
        label.numberOfLines = 0
        doneButton.setTitle("Done", for: .normal)
        doneButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        doneButton.isHidden = true
        doneButton.addTarget(self, action: #selector(finish), for: .touchUpInside)
        spinner.startAnimating()
        let stack = UIStackView(arrangedSubviews: [spinner, label, doneButton])
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: view.layoutMarginsGuide.trailingAnchor),
        ])
        Task { await run() }
    }

    @objc private func finish() { extensionContext?.completeRequest(returningItems: nil) }

    private func show(_ text: String) {
        spinner.stopAnimating()
        spinner.isHidden = true
        label.text = text
        doneButton.isHidden = false
    }

    @MainActor
    private func run() async {
        ShareStore.sweep()
        let id = UUID().uuidString
        let inputs = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        var items: [[String: Any]] = [], count = 0, tooBig = false
        for provider in inputs.flatMap({ $0.attachments ?? [] }).prefix(Self.maxItems) {
            switch await Shared.take(provider, id, count) {
            case .text(let text): items.append(["kind": "text", "text": text])
            case .photo(let jpeg, let taken):
                let name = ShareStore.photoName(id, count)
                guard ShareStore.write(name, jpeg) else { ShareStore.discard(id); return show("Heartmap couldn’t take this. Open Heartmap and add it from there.") }
                var item: [String: Any] = ["kind": "photo", "id": name]
                if let taken { item["taken"] = taken }
                items.append(item)
                count += 1
            case .video(let name, let taken):
                var item: [String: Any] = ["kind": "video", "id": name]
                if let taken { item["taken"] = taken }
                items.append(item)
                count += 1
            case .tooBig: tooBig = true
            case nil: continue
            }
        }
        if items.isEmpty {
            return show(tooBig ? "That video is too big to share this way. Trim it in Photos first: Heartmap keeps up to a minute."
                               : "Heartmap can take photos, videos, links and text. This couldn’t be read.")
        }
        // What the other app calls it, such as a web page's title.
        var share: [String: Any] = ["items": items]
        if let title = inputs.compactMap({ $0.attributedTitle?.string ?? $0.attributedContentText?.string }).first(where: { !$0.isEmpty }) { share["title"] = title }
        guard let data = try? JSONSerialization.data(withJSONObject: share), ShareStore.write(id, data) else {
            ShareStore.discard(id)
            return show("Heartmap couldn’t take this. Open Heartmap and add it from there.")
        }
        openApp(URL(string: "heartmap://share")!) { [weak self] opened in
            if opened { self?.finish() } else { self?.show("Open Heartmap to choose where it goes.") }
        }
    }

    /// Extensions can't call UIApplication.shared, so this walks up to the extension's own application object and asks it
    /// to open the address, reporting whether it did (the same way Deadrop's share extension does).
    private func openApp(_ url: URL, _ completion: @escaping (Bool) -> Void) {
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current is UIApplication, current.responds(to: selector) {
                typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
                let open = unsafeBitCast(current.method(for: selector), to: Open.self)
                let handler: @convention(block) (Bool) -> Void = { ok in DispatchQueue.main.async { completion(ok) } }
                open(current, selector, url as NSURL, NSDictionary(), unsafeBitCast(handler, to: AnyObject.self))
                return
            }
            responder = current.next
        }
        completion(false)
    }
}

/// Reading what was shared. Not tied to the main thread: the item providers call back on their own queues.
enum Shared {
    case text(String)
    case photo(Data, taken: String?)
    case video(String, taken: String?)
    case tooBig

    static func take(_ p: NSItemProvider, _ share: String, _ n: Int) async -> Shared? {
        let types = p.registeredTypeIdentifiers.compactMap { UTType($0) }
        // A photo first: its provider often offers an address or words as well.
        if let type = types.first(where: { $0.conforms(to: .image) }) { return await photo(p, type) }
        if let type = types.first(where: { $0.conforms(to: .movie) }) { return await video(p, type, share, n) }
        if types.contains(where: { $0.conforms(to: .url) }), let url = await item(p, .url) as? URL {
            if !url.isFileURL { return .text(url.absoluteString) }
            if UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) == true { return keep(url, share, n) }
            return CGImageSourceCreateWithURL(url as CFURL, nil).flatMap(shrink)
        }
        if types.contains(where: { $0.conforms(to: .plainText) }) {
            let words = await item(p, .plainText)
            let text = (words as? String) ?? (words as? Data).flatMap { String(data: $0, encoding: .utf8) } ?? ""
            return text.isEmpty ? nil : .text(text)
        }
        return nil
    }

    private static func item(_ p: NSItemProvider, _ type: UTType) async -> NSSecureCoding? {
        await withCheckedContinuation { done in p.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in done.resume(returning: item) } }
    }

    private static func photo(_ p: NSItemProvider, _ type: UTType) async -> Shared? {
        // The file only exists during the callback.
        let made: Shared? = await withCheckedContinuation { done in
            p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                done.resume(returning: url.flatMap { CGImageSourceCreateWithURL($0 as CFURL, nil) }.flatMap(shrink))
            }
        }
        if let made { return made }
        // Some apps (the screenshot editor) hand over the picture itself.
        let raw = await item(p, type)
        if let image = raw as? UIImage, let data = image.jpegData(compressionQuality: 0.95) { return CGImageSourceCreateWithData(data as CFData, nil).flatMap(shrink) }
        if let data = raw as? Data { return CGImageSourceCreateWithData(data as CFData, nil).flatMap(shrink) }
        return nil
    }

    /// Copied as it is: the app cuts it to a minute, makes it smaller and leaves out where it was taken (public/js/video.js).
    private static func video(_ p: NSItemProvider, _ type: UTType, _ share: String, _ n: Int) async -> Shared? {
        await withCheckedContinuation { done in
            p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in done.resume(returning: url.flatMap { keep($0, share, n) }) }
        }
    }
    private static func keep(_ url: URL, _ share: String, _ n: Int) -> Shared? {
        if ((try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) > ShareStore.maxVideo { return .tooBig }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        let taken = AVURLAsset(url: url).creationDate?.dateValue.map(format.string(from:))
        return ShareStore.addVideo(url, share, n).map { .video($0, taken: taken) }
    }

    /// A JPEG at the size Heartmap keeps (shrinkPhoto in public/js/util.js), made without opening the whole photo in memory:
    /// extensions get little. Only the pixels go in, so where it was taken stays out; the day is passed along.
    private static func shrink(_ source: CGImageSource) -> Shared? {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                        kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: 1600]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.9) else { return nil }
        let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let exif = info?[kCGImagePropertyExifDictionary] as? [CFString: Any]
        return .photo(jpeg, taken: (exif?[kCGImagePropertyExifDateTimeOriginal] as? String).flatMap(day))
    }
    /// "2026:12:20 18:22:01" as "2026-12-20T18:22:01".
    private static func day(_ text: String) -> String? {
        let parts = text.split(separator: " ")
        guard parts.count == 2, parts[0].count == 10, parts[1].count == 8, !text.hasPrefix("0000") else { return nil }
        return parts[0].replacingOccurrences(of: ":", with: "-") + "T" + parts[1]
    }
}
