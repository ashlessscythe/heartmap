import SwiftUI
import WidgetKit

/// The widgets' faces, in plain SwiftUI: Widgets.swift puts them on the Home Screen, and tools/widget-preview draws them
/// to pictures. They look like the cards on the app's Home, in the theme chosen there.

extension Color {
    init(hex: String) {
        let v = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x3A2E39
        self.init(.sRGB, red: Double(v >> 16 & 0xFF) / 255, green: Double(v >> 8 & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}
extension Image {
    init?(jpeg: Data?) {
        #if canImport(UIKit)
        guard let d = jpeg, let i = UIImage(data: d) else { return nil }
        self.init(uiImage: i)
        #else
        guard let d = jpeg, let i = NSImage(data: d) else { return nil }
        self.init(nsImage: i)
        #endif
    }
    /// A photo stays a photo when the Home Screen is tinted, instead of a flat block of colour.
    @ViewBuilder func asPhoto() -> some View {
        #if os(iOS)
        if #available(iOS 18.0, *) { self.resizable().widgetAccentedRenderingMode(.fullColor).scaledToFill() } else { self.resizable().scaledToFill() }
        #else
        self.resizable().scaledToFill()
        #endif
    }
}

private struct Eyebrow: View {
    let text: String, color: Color, heart: Color
    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "heart.fill").font(.system(size: 10, weight: .bold)).foregroundStyle(heart).widgetAccentable()
            Text(verbatim: text.uppercased()).font(.system(size: 11, weight: .heavy, design: .rounded)).kerning(0.4).foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}

/// When there is nothing to show, why.
private struct Note: View {
    let title: String, text: String, ink: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: title).font(.system(size: 16, weight: .bold, design: .rounded))
            Text(verbatim: text).font(.system(size: 13, weight: .medium, design: .rounded)).opacity(0.8)
        }
        .foregroundStyle(ink).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true)
    }
}
private func trouble(_ s: Shown) -> (String, String)? {
    switch s.state {
    case .ready: return nil
    case .empty: return ("Your story, here", "Open Heartmap to fill this in.")
    case .stale: return ("It's been a while", "Open Heartmap to catch up.")
    case .left: return ("Not here anymore", "Touch and hold to choose another space.")
    }
}

/// The countdown to the next plan or anniversary.
struct CountdownFace: View {
    let shown: Shown
    var body: some View {
        let ink = Color(hex: shown.theme.ink), tone = Color(hex: shown.theme.pinkInk), heart = Color(hex: shown.theme.heart)
        VStack(alignment: .leading, spacing: 0) {
            Eyebrow(text: shown.next?.eyebrow ?? "Next together", color: tone, heart: heart)
            Spacer(minLength: 4)
            if let t = trouble(shown) {
                Note(title: t.0, text: t.1, ink: ink)
            } else if let n = shown.next {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(verbatim: n.big).font(.system(size: n.unit == nil ? 32 : 50, weight: .bold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.6)
                    if let u = n.unit { Text(verbatim: u).font(.system(size: 18, weight: .bold, design: .rounded)) }
                }
                .foregroundStyle(ink).widgetAccentable()
                Spacer(minLength: 2)
                if let title = n.title {
                    Text(verbatim: title).font(.system(size: 14, weight: .bold, design: .rounded)).foregroundStyle(ink).lineLimit(2).minimumScaleFactor(0.85).privacySensitive()
                }
                Text(verbatim: n.when).font(.system(size: 12, weight: .semibold, design: .rounded)).foregroundStyle(ink.opacity(0.8)).lineLimit(1).minimumScaleFactor(0.75)
                if let s = shown.space { Text(verbatim: s).font(.system(size: 11, weight: .bold, design: .rounded)).foregroundStyle(tone).lineLimit(1).privacySensitive() }
            } else {
                Note(title: "Nothing planned yet", text: "Plan something in Heartmap.", ink: ink)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// A moment from this day in another year (or, failing that, another memory). `onPhoto`: the words lie over its photo.
struct MemoryFace: View {
    let shown: Shown
    var onPhoto = false
    var showSpace = true
    var body: some View {
        let ink = onPhoto ? Color.white : Color(hex: shown.theme.ink), tone = onPhoto ? Color.white : Color(hex: shown.theme.lavInk)
        VStack(alignment: .leading, spacing: 2) {
            Eyebrow(text: shown.memory?.eyebrow ?? "On this day", color: tone, heart: onPhoto ? .white : Color(hex: shown.theme.heart))
            Spacer(minLength: 4)
            if let t = trouble(shown) {
                Note(title: t.0, text: t.1, ink: ink)
            } else if let m = shown.memory {
                Text(verbatim: m.title ?? "You made a memory").font(.system(size: 16, weight: .bold, design: .rounded)).foregroundStyle(ink).lineLimit(3).minimumScaleFactor(0.8).privacySensitive()
                Text(verbatim: m.when).font(.system(size: 12, weight: .semibold, design: .rounded)).foregroundStyle(ink.opacity(onPhoto ? 0.95 : 0.8)).lineLimit(1).minimumScaleFactor(0.75)
                if showSpace, let s = shown.space { Text(verbatim: s).font(.system(size: 11, weight: .bold, design: .rounded)).foregroundStyle(tone).lineLimit(1).privacySensitive() }
            } else {
                Note(title: "Nothing on this day yet", text: "Moments you log come back here.", ink: ink)
            }
        }
        .shadow(color: onPhoto ? .black.opacity(0.45) : .clear, radius: 3, y: 1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The photo filling its space, darkened where words lie on it.
struct PhotoFill: View {
    let photo: Image
    var words = true
    var body: some View {
        Color.clear
            .overlay { photo.asPhoto() }
            .overlay { if words { LinearGradient(stops: [.init(color: .black.opacity(0.4), location: 0), .init(color: .black.opacity(0.1), location: 0.35), .init(color: .black.opacity(0.72), location: 1)], startPoint: .top, endPoint: .bottom) } }
            .clipped().privacySensitive().accessibilityHidden(true)
    }
}

// ---- the widgets, each a face and what is behind it ----

struct MemoryWide: View {
    let shown: Shown
    var body: some View {
        HStack(spacing: 14) {
            if let p = Image(jpeg: shown.photo) { PhotoFill(photo: p, words: false).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous)) }
            MemoryFace(shown: shown)
        }
    }
}
struct BothWide: View {
    let shown: Shown
    var body: some View {
        HStack(spacing: 12) {
            half(shown.next?.id) { CountdownFace(shown: shown) }
            half(shown.memory?.id) { memory }
        }
    }
    @ViewBuilder private var memory: some View {
        if shown.state == .ready {
            let p = Image(jpeg: shown.photo)
            MemoryFace(shown: shown, onPhoto: p != nil, showSpace: false).padding(11)
                .background { if let p = p { PhotoFill(photo: p) } else { Color(hex: shown.theme.lav) } }
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
    }
    @ViewBuilder private func half<V: View>(_ moment: String?, @ViewBuilder _ content: () -> V) -> some View {
        #if os(iOS)
        if let url = shown.link(moment) { Link(destination: url) { content() } } else { content() }
        #else
        content() // tools/widget-preview can't draw a Link
        #endif
    }
}
struct MemoryBack: View {
    let shown: Shown
    var body: some View { if let p = Image(jpeg: shown.photo) { PhotoFill(photo: p) } else { Color(hex: shown.theme.lav) } }
}
