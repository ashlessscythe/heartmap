// Draws the Home Screen widgets to a picture on a Mac, without an iPhone: the widgets' own views, fed by sample.mjs.
// Run (the iPhone workflow does): main <folder with the JSON> <photo> <out.png>
import AppKit
import SwiftUI

let args = CommandLine.arguments
let photo = try Data(contentsOf: URL(fileURLWithPath: args[2]))
let small = CGSize(width: 158, height: 158), wide = CGSize(width: 338, height: 158) // the smallest most iPhones use

struct Tile<Face: View, Back: View>: View {
    let size: CGSize
    @ViewBuilder let face: Face
    @ViewBuilder let back: Back
    var body: some View {
        face.padding(16).frame(width: size.width, height: size.height).background { back }.clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }
}
struct Row: View {
    let name: String, s: Shown
    var body: some View {
        let pink = Color(hex: s.theme.pink), lav = Color(hex: s.theme.lav)
        VStack(alignment: .leading, spacing: 6) {
            Text(name).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white)
            HStack(spacing: 16) {
                Tile(size: small) { CountdownFace(shown: s) } back: { pink }
                Tile(size: small) { MemoryFace(shown: s, onPhoto: Image(jpeg: s.photo) != nil) } back: { MemoryBack(shown: s) }
                Tile(size: wide) { MemoryWide(shown: s) } back: { lav }
                Tile(size: wide) { BothWide(shown: s) } back: { pink }
            }
        }
    }
}

var rows: [Row] = []
for f in try FileManager.default.contentsOfDirectory(atPath: args[1]).sorted() where f.hasSuffix(".json") {
    let snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: URL(fileURLWithPath: args[1] + "/" + f)))
    let shown = Shown(snapshot, space: nil, on: Date(), photo: { _ in photo })
    guard shown.state == .ready else { fatalError("\(f): nothing for today") }
    rows.append(Row(name: String(f.dropLast(5)), s: shown))
    if rows.count == 1 {
        guard Shown(snapshot, space: "gone", on: Date(), photo: { _ in nil }).state == .left,
              Shown(snapshot, space: nil, on: Date().addingTimeInterval(200 * 86400), photo: { _ in nil }).state == .stale else { fatalError("left or stale space") }
    }
}
rows.append(Row(name: "gallery sample", s: .sample))
rows.append(Row(name: "not set up", s: Shown(nil, space: nil, on: Date(), photo: { _ in nil })))

let sheet = VStack(alignment: .leading, spacing: 18) { ForEach(0..<rows.count, id: \.self) { rows[$0] } }
    .padding(24).background(LinearGradient(colors: [Color(hex: "#5C6F91"), Color(hex: "#2C3550")], startPoint: .top, endPoint: .bottom))
MainActor.assumeIsolated {
    let r = ImageRenderer(content: sheet)
    r.scale = 2
    guard let cg = r.cgImage, let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]) else { fatalError("nothing drawn") }
    try! png.write(to: URL(fileURLWithPath: args[3]))
}
