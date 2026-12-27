//
//  BookingCalendar.swift
//  Pantopus
//
//  "Add to calendar" on the customer's booking (business Wave C): the iPhone's
//  own new-event screen, already filled in, or Google's or Outlook's in the
//  browser. Their links carry what and when, never where: that can be the
//  customer's own address.
//

import EventKit
import EventKitUI
import SwiftUI

struct BookingCalendarEvent {
    let manageToken: String
    let recap: String
    let title: String
    let start: Date
    let end: Date
    let place: String?

    init?(_ response: ManageBookingResponse?, manageToken: String, recap: String) {
        guard let response, let start = response.booking.startAt.flatMap(SchedulingTime.parseUTC) else { return nil }
        self.manageToken = manageToken
        self.recap = recap
        title = [response.eventType?.name ?? "Booking", response.page?.title].compactMap { $0 }.joined(separator: " · ")
        self.start = start
        let minutes = response.eventType?.defaultDuration ?? 30
        end = response.booking.endAt.flatMap(SchedulingTime.parseUTC) ?? start.addingTimeInterval(TimeInterval(minutes * 60))
        place = response.whereText.map { $0.hasPrefix("At ") ? String($0.dropFirst(3)) : $0 }
    }

    var google: URL? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        var link = URLComponents(string: "https://calendar.google.com/calendar/render")
        link?.queryItems = [
            URLQueryItem(name: "action", value: "TEMPLATE"),
            URLQueryItem(name: "text", value: title),
            URLQueryItem(name: "dates", value: "\(formatter.string(from: start))/\(formatter.string(from: end))")
        ]
        return link?.url
    }

    var outlook: URL? {
        let formatter = ISO8601DateFormatter()
        var link = URLComponents(string: "https://outlook.live.com/calendar/0/deeplink/compose")
        link?.queryItems = [
            URLQueryItem(name: "path", value: "/calendar/action/compose"),
            URLQueryItem(name: "rru", value: "addevent"),
            URLQueryItem(name: "subject", value: title),
            URLQueryItem(name: "startdt", value: formatter.string(from: start)),
            URLQueryItem(name: "enddt", value: formatter.string(from: end))
        ]
        return link?.url
    }
}

extension View {
    /// The choice of calendars, and what each of them does.
    func bookingCalendar(isPresented: Binding<Bool>, event: BookingCalendarEvent?) -> some View {
        modifier(BookingCalendarSheets(isPresented: isPresented, event: event))
    }
}

private struct BookingCalendarSheets: ViewModifier {
    @Binding var isPresented: Bool
    let event: BookingCalendarEvent?

    /// What opens once the choice has closed.
    @State private var next: (@MainActor () -> Void)?
    @State private var showsEditor = false
    @State private var shared: ICSShareItem?
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $isPresented, onDismiss: openNext) { choice }
            .sheet(isPresented: $showsEditor) { editor }
            // Its button closed with the choice: on an iPad Apple's small list in the middle of the page, elsewhere the sheet.
            .systemShareSheet(item: $shared) { $0.activityItems }
    }

    @ViewBuilder private var choice: some View {
        if let event {
            AddToCalendarSheet(
                viewModel: AddToCalendarViewModel(manageToken: event.manageToken, client: APIClient.shared),
                eventRecap: event.recap,
                onAppleCalendar: { close { showsEditor = true } },
                onGoogle: { close { open(event.google) } },
                onOutlook: { close { open(event.outlook) } },
                onICSReady: { data in close { shared = ICSShareItem(data: data) } },
                onDone: { isPresented = false }
            )
            .presentationDetentsFittingContentOnIPad([.fraction(0.65), .large], dragIndicator: .visible)
        }
    }

    @ViewBuilder private var editor: some View {
        if let event {
            CalendarEventEditor(title: event.title, start: event.start, end: event.end, place: event.place) { showsEditor = false }
                .ignoresSafeArea()
        }
    }

    private func close(_ then: @escaping @MainActor () -> Void) {
        next = then
        isPresented = false
    }

    private func openNext() {
        let open = next
        next = nil
        open?()
    }

    private func open(_ url: URL?) {
        if let url { openURL(url) }
    }
}

/// The iPhone's own new-event screen, filled in. It asks for no access to the person's calendars.
struct CalendarEventEditor: UIViewControllerRepresentable {
    let title: String
    let start: Date
    let end: Date
    var place: String?
    let onDone: @MainActor () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = start
        event.endDate = end
        event.location = place
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.event = event
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_: EKEventEditViewController, context _: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onDone: onDone)
    }

    @MainActor
    final class Coordinator: NSObject, @preconcurrency EKEventEditViewDelegate {
        let onDone: @MainActor () -> Void

        init(onDone: @escaping @MainActor () -> Void) {
            self.onDone = onDone
        }

        func eventEditViewController(_: EKEventEditViewController, didCompleteWith _: EKEventEditViewAction) {
            onDone()
        }
    }
}
