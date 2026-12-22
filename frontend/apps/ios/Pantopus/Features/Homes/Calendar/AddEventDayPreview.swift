//
//  AddEventDayPreview.swift
//  Pantopus
//
//  Beside Add / Edit event's fields on a big screen (`FormShell.livePreview`): the month with the event's day picked, and
//  what else is on the Home's calendar that day with this event in its place, so the person sees what it lands between
//  while choosing its time. A day tapped on the month moves the event there. It is the Home calendar's own month and
//  rows; phones and narrow windows never make it, so nothing is read for it there.
//

import Observation
import SwiftUI

/// The Home's calendar for the event being written. The form keeps it, so turning to a narrow screen and back doesn't
/// read the calendar again.
@Observable
@MainActor
final class AddEventDayModel {
    enum Phase { case loading, loaded, failed }

    private(set) var phase = Phase.loading
    @ObservationIgnored private(set) lazy var calendar = HomeCalendarViewModel(homeId: homeId, api: api)
    @ObservationIgnored private var isLoading = false
    private let homeId: String
    private let api: APIClient

    init(homeId: String, api: APIClient) {
        self.homeId = homeId
        self.api = api
    }

    func load() async {
        guard phase != .loaded, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        phase = .loading
        await calendar.load()
        // The preview went away while it was read: the next time it shows, it is read again.
        if Task.isCancelled { return }
        if case .error = calendar.state { phase = .failed } else { phase = .loaded }
    }
}

struct AddEventDayPreview: View {
    let viewModel: AddEventFormViewModel
    let day: AddEventDayModel

    var body: some View {
        let draft = viewModel.draftEvent
        VStack(alignment: .leading, spacing: Spacing.s5) {
            HomeFormPreview(title: "Your home's calendar", identifier: "addEventMonth") {
                monthCard
            }
            HomeFormPreview(title: dayTitle, caption: caption, identifier: "addEventDay") {
                rows(draftId: draft.id)
            }
        }
        .task { await day.load() }
        .task(id: draft) {
            // Words follow once the typing pauses, so a key press doesn't sort the calendar again; a day or a time at once.
            if let shown = day.calendar.draft, shown.isRetyped(as: draft) {
                try? await Task.sleep(for: .milliseconds(250))
                guard !Task.isCancelled else { return }
            }
            day.calendar.show(draft: draft, on: viewModel.startDay)
        }
    }

    @ViewBuilder private var monthCard: some View {
        if let month = day.calendar.month {
            let startDay = viewModel.startDay
            HomeCalendarMonthGrid(
                month: month,
                // On today there is no other day to come back from.
                selectedDay: startDay == month.todayIsoDate ? nil : startDay,
                isReady: true,
                onSelectDay: { viewModel.move(toDay: $0) },
                onShift: { day.calendar.shiftMonth($0) },
                onToday: {
                    viewModel.move(toDay: month.todayIsoDate)
                    // An event that was today's already doesn't move: the month comes back to it.
                    day.calendar.jumpToToday()
                    day.calendar.show(draft: viewModel.draftEvent, on: viewModel.startDay)
                }
            )
            .homeFormPreviewCard()
        }
    }

    private func rows(draftId: String) -> some View {
        VStack(spacing: Spacing.s2) {
            ForEach(items) { item in
                HomeAgendaRowCard(item: item) {}
                    .overlay {
                        if item.id == draftId {
                            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                                .strokeBorder(Theme.Color.home, lineWidth: 2)
                        }
                    }
                    // The day as it will read, not a way out of the form: a row opens nothing.
                    .allowsHitTesting(false)
                    .focusable(false)
                    .accessibilityRemoveTraits(.isButton)
                    .accessibilityHint(item.id == draftId ? "This event" : "")
            }
            switch day.phase {
            case .loading:
                HomeAgendaSkeletonRow()
            case .failed:
                HStack(spacing: Spacing.s3) {
                    Text("Couldn't load what else is that day.")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: Spacing.s0)
                    Button { Task { await day.load() } } label: {
                        Text("Try again")
                            .pantopusTextStyle(.small)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.homeDark)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("addEventDay_retry")
                }
                .homeFormPreviewCard()
            case .loaded:
                EmptyView()
            }
        }
    }

    private var items: [HomeAgendaItem] {
        day.calendar.agendaSections.first?.items ?? []
    }

    /// "Tomorrow · Thu Dec 24", as the calendar heads the day.
    private var dayTitle: String {
        HomeAgendaBuilder.header(forIso: viewModel.startDay, now: Date(), calendar: HomeCalendarViewModel.localCalendar)
    }

    private var caption: String {
        day.phase == .loaded && items.count == 1
            ? "Nothing else is on the calendar that day."
            : "The one outlined in green is this event."
    }
}

private extension CalendarEventDTO {
    /// The same event at the same time, with other words.
    func isRetyped(as other: CalendarEventDTO) -> Bool {
        (title != other.title || locationNotes != other.locationNotes)
            && startAt == other.startAt && endAt == other.endAt && eventType == other.eventType
            && assignedTo == other.assignedTo
    }
}

extension AddEventFormViewModel {
    /// The event as the calendar would hold it now, for the day beside the form.
    var draftEvent: CalendarEventDTO {
        func text(_ field: AddEventField) -> String {
            (fields[field]?.value ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let title = text(.title)
        return CalendarEventDTO(
            id: editingEventId ?? "draft",
            homeId: homeId,
            eventType: category.rawValue,
            title: title.isEmpty ? "New event" : title,
            // An all-day event is its day, wherever it is read.
            startAt: allDay ? startDay : Self.iso8601(from: startDate, allDay: false),
            endAt: allDay ? nil : endDate.map { Self.iso8601(from: $0, allDay: false) },
            locationNotes: text(.location),
            assignedTo: attendees.map(\.id).filter(selectedAttendeeIds.contains)
        )
    }

    /// The day it starts on, ISO yyyy-MM-dd.
    var startDay: String {
        HomeCalendarViewModel.isoDay(startDate, calendar: HomeCalendarViewModel.localCalendar)
    }

    /// A day picked on the month: the event moves there, at its time of day and as long as it was.
    func move(toDay isoDate: String) {
        let calendar = HomeCalendarViewModel.localCalendar
        guard let day = HomeCalendarViewModel.parseIso(isoDate, calendar: calendar),
              let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: startDate), to: day).day, days != 0,
              let start = calendar.date(byAdding: .day, value: days, to: startDate) else { return }
        let end = endDate.flatMap { calendar.date(byAdding: .day, value: days, to: $0) }
        startDate = start
        endDate = end
    }
}
