import AppIntents
import SwiftUI
import WidgetKit

/// Heartmap on the Home Screen: a countdown, On this day, and one with both. They only show what the app left for them
/// (WidgetStore): they never go online and hold no sign-in, so they catch up when the app is opened.

// ---- which space ----

struct SpaceChoice: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Space"
    static var defaultQuery = SpaceQuery()
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}
struct SpaceQuery: EntityQuery {
    /// A space the person has left still comes back, as that: dropping it would make the widget show another one.
    func entities(for ids: [String]) async throws -> [SpaceChoice] {
        let known = load()?.spaces ?? []
        return ids.map { id in SpaceChoice(id: id, name: known.first { $0.id == id }?.label ?? "A space you left") }
    }
    func suggestedEntities() async throws -> [SpaceChoice] { (load()?.spaces ?? []).map { SpaceChoice(id: $0.id, name: $0.label) } }
}
struct ChooseSpace: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Choose a space"
    static var description = IntentDescription("Which of your spaces this widget shows.")
    @Parameter(title: "Space (or the last one you opened)") var space: SpaceChoice?
}

private func load() -> Snapshot? { WidgetStore.days().flatMap { try? JSONDecoder().decode(Snapshot.self, from: $0) } }

// ---- one entry per day ----

struct DayEntry: TimelineEntry {
    let date: Date
    let shown: Shown
}
struct Days: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> DayEntry { DayEntry(date: .now, shown: .sample) }
    func snapshot(for choice: ChooseSpace, in context: Context) async -> DayEntry {
        let now = Date.now, shown = Shown(load(), space: choice.space?.id, on: now, photo: WidgetStore.photo)
        return DayEntry(date: now, shown: context.isPreview && shown.state != .ready ? .sample : shown)
    }
    func timeline(for choice: ChooseSpace, in context: Context) async -> Timeline<DayEntry> {
        let snapshot = load(), now = Date.now, midnight = Calendar.current.startOfDay(for: now)
        // Nothing there may only mean the iPhone hasn't been unlocked since it restarted: look again soon.
        guard snapshot != nil else { return Timeline(entries: [DayEntry(date: now, shown: Shown(nil, space: nil, on: now, photo: { _ in nil }))], policy: .after(now.addingTimeInterval(1800))) }
        let entries = (0..<5).compactMap { i -> DayEntry? in
            guard let day = Calendar.current.date(byAdding: .day, value: i, to: midnight) else { return nil }
            return DayEntry(date: max(day, now), shown: Shown(snapshot, space: choice.space?.id, on: day, photo: WidgetStore.photo))
        }
        return Timeline(entries: entries, policy: .atEnd)
    }
}

// ---- the widgets ----

struct CountdownWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "countdown", intent: ChooseSpace.self, provider: Days()) { e in
            CountdownFace(shown: e.shown).widgetURL(e.shown.link(e.shown.next?.id)).containerBackground(for: .widget) { Color(hex: e.shown.theme.pink) }
        }
        .configurationDisplayName("Countdown").description("Days until your next plan or anniversary.").supportedFamilies([.systemSmall])
    }
}
struct OnThisDayWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "on-this-day", intent: ChooseSpace.self, provider: Days()) { e in
            OnThisDayView(shown: e.shown).widgetURL(e.shown.link(e.shown.memory?.id))
        }
        .configurationDisplayName("On this day").description("What you did on this day in other years.").supportedFamilies([.systemSmall, .systemMedium])
    }
}
private struct OnThisDayView: View {
    @Environment(\.widgetFamily) private var family
    let shown: Shown
    var body: some View {
        if family == .systemSmall {
            MemoryFace(shown: shown, onPhoto: Image(jpeg: shown.photo) != nil).containerBackground(for: .widget) { MemoryBack(shown: shown) }
        } else {
            MemoryWide(shown: shown).containerBackground(for: .widget) { Color(hex: shown.theme.lav) }
        }
    }
}
struct BothWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "both", intent: ChooseSpace.self, provider: Days()) { e in
            BothWide(shown: e.shown).containerBackground(for: .widget) { Color(hex: e.shown.theme.pink) }
        }
        .configurationDisplayName("Countdown and memory").description("What's next, and a moment from this day in other years.").supportedFamilies([.systemMedium])
    }
}

@main
struct HeartmapWidgets: WidgetBundle {
    var body: some Widget {
        CountdownWidget()
        OnThisDayWidget()
        BothWidget()
    }
}
