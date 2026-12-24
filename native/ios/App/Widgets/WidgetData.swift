import Foundation

/// What the app left for the widgets (public/js/widget.js writes it). Every text is ready to show; this only finds the
/// right space and day.
struct Snapshot: Decodable {
    struct Theme: Decodable { let pink, pinkInk, lav, lavInk, ink, heart: String }
    struct Next: Decodable { let id, eyebrow, big: String; let unit, title: String?; let when: String }
    struct Memory: Decodable { let id, eyebrow: String; let title: String?; let when: String; let photo: String? }
    struct Day: Decodable { let next: Next?; let memory: Memory? }
    struct Space: Decodable { let id: String; let name: String?; let label: String; let theme: Theme?; let days: [String: Day] }
    let current: String?
    let theme: Theme
    let spaces: [Space]
}

/// One widget on one day.
struct Shown {
    enum State { case ready, empty, stale, left }
    var state = State.empty
    var theme = Shown.blush
    var space: String?
    var spaceId: String?
    var next: Snapshot.Next?
    var memory: Snapshot.Memory?
    var photo: Data?

    static let blush = Snapshot.Theme(pink: "#FBE1E7", pinkInk: "#8A2F46", lav: "#E6E0FA", lavInk: "#5E4BC2", ink: "#3A2E39", heart: "#E0607E")

    /// For the widget gallery, before there is anything of your own.
    static let sample = Shown(state: .ready,
        next: .init(id: "", eyebrow: "Next together", big: "12", unit: "days", title: "Weekend at the lake", when: "Sat, Jun 20"),
        memory: .init(id: "", eyebrow: "On this day", title: "First dance in the kitchen", when: "2 years ago", photo: nil))

    /// `space` nil: the one last open in the app. One the person chose is never swapped for another.
    init(_ snapshot: Snapshot?, space id: String?, on date: Date, photo: (String) -> Data?) {
        guard let s = snapshot, !s.spaces.isEmpty else { return }
        theme = s.theme
        guard let sp = s.spaces.first(where: { $0.id == (id ?? s.current ?? s.spaces[0].id) }) else { state = .left; return }
        spaceId = sp.id
        theme = sp.theme ?? s.theme // each space can have its own; none before app 1.36
        space = s.spaces.count > 1 ? sp.name : nil
        guard let day = sp.days[Shown.key(date)] else { state = .stale; return }
        state = .ready
        next = day.next
        memory = day.memory
        self.photo = day.memory?.photo.flatMap(photo)
    }
    private init(state: State, next: Snapshot.Next, memory: Snapshot.Memory) { self.state = state; self.next = next; self.memory = memory }

    /// The day as the app writes it: YYYY-MM-DD where the phone is, whatever calendar it is set to.
    static func key(_ date: Date) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .current
        let c = cal.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }

    /// Tapping opens that moment, or the space's Home. native-entry.js takes it from there.
    func link(_ moment: String?) -> URL? {
        guard let spaceId = spaceId else { return nil }
        return URL(string: "heartmap://in/\(spaceId)/" + (moment.map { "moment/\($0)" } ?? "home"))
    }
}
