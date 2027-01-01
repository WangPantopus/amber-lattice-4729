//
//  MagazineCalendar.swift
//  Pantopus
//
//  "+ Cal" on a coming event and "Add to Calendar" on a story's action
//  (Around you Magazine): the event goes straight into the person's default
//  calendar. The first time, iOS asks to let Pantopus add events (write-only
//  access: Pantopus never reads the calendar). Where that was turned down,
//  the person can allow it in Settings or add the event with the system's
//  own event editor, which needs no access.
//

import EventKit
import EventKitUI
import SwiftUI

/// An event to add, from a story's action or a coming event.
struct MagazineCalendarEvent: Identifiable, Hashable {
    let id: String
    let title: String
    let startsAt: Date
    let endsAt: Date?
    let allDay: Bool
    let timezone: TimeZone?
    let location: String?
    let notes: String?
    let url: URL?
    /// The calendar alerts as it starts (a reminder the person asked for).
    var alertsAtStart = false

    @MainActor
    init?(id: String, upcoming: AroundYouUpcomingDTO) {
        guard let start = MagazineTime.date(upcoming.startsAt) else { return nil }
        self.id = id
        title = upcoming.title
        startsAt = start
        endsAt = MagazineTime.date(upcoming.endsAt)
        allDay = upcoming.allDay
        timezone = upcoming.timezone.flatMap(TimeZone.init(identifier:))
        // The whole location where the server gives it, else the short venue.
        location = upcoming.location ?? upcoming.placeLabel
        notes = upcoming.sourceName.map { "From \($0), via Pantopus Around you." }
        url = ExternalLink.webURL(upcoming.url)
    }

    @MainActor
    init?(id: String, action: AroundYouActionItemDTO, storyURL: String?) {
        guard let start = MagazineTime.date(action.startsAt) else { return nil }
        self.id = id
        title = action.title
        startsAt = start
        endsAt = MagazineTime.date(action.endsAt)
        allDay = action.allDay
        timezone = action.timezone.flatMap(TimeZone.init(identifier:))
        location = action.placeLabel
        notes = action.detail
        url = ExternalLink.webURL(action.url ?? storyURL)
    }

    @MainActor
    func event(in store: EKEventStore) -> EKEvent {
        let event = EKEvent(eventStore: store)
        event.title = title
        event.isAllDay = allDay
        event.timeZone = allDay ? nil : timezone
        event.startDate = startsAt
        // No end time: an hour, or the day for an all-day event.
        event.endDate = endsAt.flatMap { $0 > startsAt ? $0 : nil } ?? startsAt.addingTimeInterval(allDay ? 86400 - 1 : 3600)
        event.location = location
        event.notes = notes
        event.url = url
        if alertsAtStart { event.addAlarm(EKAlarm(relativeOffset: 0)) }
        return event
    }
}

@MainActor
enum MagazineCalendar {
    enum Outcome {
        case added
        /// Calendar access is off for Pantopus: Settings or the system editor.
        case denied
        case failed
    }

    /// Adds the event to the default calendar, asking for write-only access the first time.
    static func add(_ item: MagazineCalendarEvent) async -> Outcome {
        let store = EKEventStore()
        var status = EKEventStore.authorizationStatus(for: .event)
        if status == .notDetermined {
            let granted = await (try? store.requestWriteOnlyAccessToEvents()) ?? false
            status = granted ? .writeOnly : .denied
        }
        guard status == .writeOnly || status == .fullAccess else { return .denied }
        let event = item.event(in: store)
        guard let calendar = store.defaultCalendarForNewEvents else { return .failed }
        event.calendar = calendar
        do {
            try store.save(event, span: .thisEvent, commit: true)
            return .added
        } catch {
            return .failed
        }
    }
}

/// What the calendar buttons need: the outcome's toast, the access alert, and the system editor.
struct MagazineCalendarFlow: ViewModifier {
    /// The event waiting on the person's answer: calendar access is off.
    @Binding var deniedEvent: MagazineCalendarEvent?
    @State private var editing: MagazineCalendarEvent?
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        content
            .alert(
                "Add events from Pantopus",
                isPresented: Binding(get: { deniedEvent != nil }, set: { if !$0 { deniedEvent = nil } }),
                presenting: deniedEvent
            ) { event in
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                Button("Use the Calendar editor") { editing = event }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("Calendar access is off for Pantopus. Allow it in Settings, or add this event with the Calendar editor.")
            }
            .sheet(item: $editing) { event in
                MagazineEventEditor(event: event) { editing = nil }
                    .ignoresSafeArea()
            }
    }
}

/// The system's event editor (needs no calendar access): the person saves the event themselves.
private struct MagazineEventEditor: UIViewControllerRepresentable {
    let event: MagazineCalendarEvent
    let onDone: () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.event = event.event(in: store)
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_: EKEventEditViewController, context _: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onDone: onDone)
    }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let onDone: () -> Void

        init(onDone: @escaping () -> Void) {
            self.onDone = onDone
        }

        func eventEditViewController(_: EKEventEditViewController, didCompleteWith _: EKEventEditViewAction) {
            onDone()
        }
    }
}
