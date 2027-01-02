//
//  MoveDayTimeSheet.swift
//  Pantopus
//
//  "Pick a new time" for one visit of a day that can't happen: the free times of the visit's own service and person, month
//  by month. A tap on one takes it; nobody is asked yet.
//

import Observation
import SwiftUI

struct MoveDayTimeSheet: View {
    @State private var model: MoveDayTimes
    @State private var showsZones = false
    private let visit: DayVisitDTO
    private let accent: Color
    private let onPick: (SlotDTO) -> Void
    private let onClose: () -> Void

    init(
        visit: DayVisitDTO,
        shown: String?,
        owner: SchedulingOwner,
        onPick: @escaping (SlotDTO) -> Void,
        onClose: @escaping () -> Void
    ) {
        _model = State(initialValue: MoveDayTimes(visit: visit, shown: shown, actions: BookingActions(owner: owner)))
        self.visit = visit
        accent = owner.theme.accent
        self.onPick = onPick
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Pick a new time")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Cancel", action: onClose).foregroundStyle(Theme.Color.appTextStrong)
                    }
                }
                .closesOnEscape("Cancel", perform: onClose)
                .task { await model.load() }
                .sheet(isPresented: $showsZones) {
                    TimezoneSelectorSheet(
                        selectedIdentifier: model.tz,
                        accent: accent,
                        onSelect: { zone in Task { await model.changeZone(zone) } },
                        onDone: { showsZones = false }
                    )
                    // A steady card on iPad: the search's results would otherwise grow and shrink it.
                    .frame(idealHeight: 560)
                    .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
                }
        }
        .accessibilityIdentifier("scheduling.moveDay.pick")
    }

    @ViewBuilder private var content: some View {
        if let problem = model.problem {
            EmptyState(
                icon: .calendar,
                headline: "Couldn\u{2019}t load open times",
                subcopy: problem,
                cta: .init(title: "Try again") { await model.read() }
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                WideColumns {
                    Text("\(visit.customer), now \(MoveDayTime.dayTime(visit.startAt))")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .schedulingSection(.leading, order: 0)
                    SlotPicker(
                        firstOrder: 1,
                        state: model.state,
                        slots: model.daySlots,
                        timeZoneIdentifier: model.tz,
                        timeZoneLabel: TimeZone(identifier: model.tz)?.localizedName(for: .generic, locale: .current) ?? model.tz,
                        accent: accent,
                        monthAnchor: model.month,
                        selectedDate: model.day,
                        availableDays: model.freeDays,
                        selectedSlotStart: model.shown,
                        onSelectDate: { model.day = $0 },
                        onSelectSlot: onPick,
                        onChangeMonth: { delta in Task { await model.changeMonth(delta) } },
                        onTapTimeZone: { showsZones = true },
                        onJumpNextAvailable: { Task { await model.changeMonth(1) } }
                    )
                }
                .wideColumnsMargins()
                .padding(.vertical, Spacing.s4)
            }
        }
    }
}

/// The free times of one visit, a month at a time.
@Observable
@MainActor
final class MoveDayTimes {
    private(set) var tz = BookingsTime.displayTimeZone
    private(set) var month: Date
    var day: Date
    /// The new time it has now.
    let shown: String?
    private(set) var problem: String?
    private var slots: [SlotDTO] = []
    private var isLoading = true
    private let visitId: String
    private let actions: BookingActions
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var didLoad = false

    init(visit: DayVisitDTO, shown: String?, actions: BookingActions) {
        visitId = visit.id
        self.shown = shown
        self.actions = actions
        let start = SchedulingTime.parseUTC(shown ?? visit.startAt) ?? Date()
        let first = BookingsCalendar.calendar(tz: BookingsTime.displayTimeZone).startOfDay(for: max(start, Date()))
        month = first
        day = first
    }

    var freeDays: Set<Date> {
        BookingsCalendar.availableDays(slots, tz: tz)
    }

    var daySlots: [SlotDTO] {
        BookingsCalendar.slots(slots, on: day, tz: tz)
    }

    var state: SlotPicker.LoadState {
        if isLoading { return .loading }
        if slots.isEmpty { return .noAvailability }
        return daySlots.isEmpty ? .dayFull : .loaded
    }

    func load() async {
        guard !didLoad else { return }
        didLoad = true
        await read()
    }

    func read() async {
        generation += 1
        let mine = generation
        isLoading = true
        problem = nil
        let range = BookingsCalendar.monthRange(monthAnchor: month, tz: tz)
        do {
            let found = try await actions.availableSlots(id: visitId, from: range.from, to: range.to, tz: tz)
            guard mine == generation else { return }
            slots = found
            if daySlots.isEmpty, let first = freeDays.min() { day = first }
        } catch {
            guard mine == generation else { return }
            slots = []
            problem = (error as? SchedulingError)?.userMessage ?? "Check your connection and try again."
        }
        isLoading = false
    }

    func changeMonth(_ delta: Int) async {
        let calendar = BookingsCalendar.calendar(tz: tz)
        guard let next = calendar.date(byAdding: .month, value: delta, to: month),
              let start = calendar.dateInterval(of: .month, for: next)?.start,
              let now = calendar.dateInterval(of: .month, for: Date())?.start, start >= now else { return }
        month = start
        day = max(start, calendar.startOfDay(for: Date()))
        await read()
    }

    func changeZone(_ zone: String) async {
        guard zone != tz else { return }
        tz = zone
        let calendar = BookingsCalendar.calendar(tz: zone)
        month = calendar.startOfDay(for: month)
        day = calendar.startOfDay(for: day)
        await read()
    }
}
