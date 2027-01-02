//
//  RescheduleReassignViewModel.swift
//  Pantopus
//
//  E4 Reschedule / Reassign (Stream I8) — the slot-picker view-model. Fetches
//  host reschedule slots (`GET /bookings/:id/available-slots`, always passing
//  `tz`), moves the booking, recovers 409 SLOT_CONFLICT via the
//  SlotTakenSheet, and surfaces PAST_DEADLINE / INVALID_HOST inline. The sheet
//  view lives in `RescheduleReassignSheet.swift`.
//

import SwiftUI

/// One teammate offered in the E4 "Assign to" avatar rail
/// (reschedule-frames FrameMemberPicker). Ids only — the named roster awaits a
/// cross-stream source, so the rail shows id-initials (mirroring Android's
/// `MemberOption`).
struct ReassignCandidate: Identifiable, Hashable {
    let id: String
    let initials: String
    let label: String
}

/// One chip in the E4 horizontal weekday strip (reschedule-frames DayStrip).
struct DayStripEntry: Identifiable, Hashable {
    let date: Date
    let weekday: String
    let dayNumber: String
    let isSelected: Bool
    var id: Date {
        date
    }
}

@Observable
@MainActor
final class RescheduleReassignViewModel {
    enum Phase: Equatable { case loading, ready, error(message: String) }

    let owner: SchedulingOwner
    let booking: BookingDTO
    let actions: BookingActions

    private(set) var phase: Phase = .loading
    private(set) var rangeSlots: [SlotDTO] = []
    private(set) var timezoneId: String
    private(set) var monthAnchor: Date
    private(set) var selectedDate: Date
    private(set) var selectedSlot: SlotDTO?

    /// The teammate id the host picked from the "Assign to" avatar rail
    /// (FrameMemberPicker). `nil` = keep the original host (the "All" affordance).
    /// Ids only — the named roster awaits a cross-stream source, so the rail
    /// renders id-initials, mirroring Android's `MemberOption`.
    var selectedReassignHostId: String?

    private(set) var submitting = false
    private(set) var succeeded = false
    /// For the booking's own page, as the sheet closes: someone else changed it first, or it moved but not to the person picked.
    private(set) var said: String?
    /// Who else is in the class this booking is one of (`ClassStaysNote`).
    var classmates = 0
    /// The business's team by name, for "Assign to".
    private var team: [AssignmentMember] = []
    var error: String?

    private(set) var conflictAlternatives: [SchedulingSlotAlternative] = []
    var showSlotTaken = false

    private var didLoad = false
    private var fetchGeneration = 0

    var accent: Color {
        owner.theme.accent
    }

    var canReassign: Bool {
        BookingsPillar.supportsReassign(owner)
    }

    init(
        owner: SchedulingOwner,
        booking: BookingDTO,
        actions: BookingActions,
        tz: String
    ) {
        self.owner = owner
        self.booking = booking
        self.actions = actions
        timezoneId = tz
        let cal = BookingsCalendar.calendar(tz: tz)
        monthAnchor = cal.startOfDay(for: Date())
        selectedDate = cal.startOfDay(for: Date())
    }

    // MARK: - Derived

    var availableDays: Set<Date> {
        BookingsCalendar.availableDays(rangeSlots, tz: timezoneId)
    }

    var daySlots: [SlotDTO] {
        BookingsCalendar.slots(rangeSlots, on: selectedDate, tz: timezoneId)
    }

    /// "December 2026"
    var monthLabel: String {
        let formatter = DateFormatter()
        formatter.calendar = BookingsCalendar.calendar(tz: timezoneId)
        formatter.timeZone = formatter.calendar.timeZone
        formatter.locale = .current
        formatter.setLocalizedDateFormatFromTemplate("MMMMyyyy")
        return formatter.string(from: monthAnchor)
    }

    var canGoBackAMonth: Bool {
        !BookingsCalendar.calendar(tz: timezoneId).isDate(monthAnchor, equalTo: Date(), toGranularity: .month)
    }

    /// The horizontal weekday strip (JSX DayStrip): every day with at least one
    /// open slot in the visible range, soonest-first, with the selected flag.
    var dayStripEntries: [DayStripEntry] {
        let cal = BookingsCalendar.calendar(tz: timezoneId)
        let selectedDay = cal.startOfDay(for: selectedDate)
        let weekdayFmt = DateFormatter()
        weekdayFmt.calendar = cal
        weekdayFmt.timeZone = cal.timeZone
        weekdayFmt.locale = .current
        weekdayFmt.dateFormat = "EEE"
        let dayFmt = DateFormatter()
        dayFmt.calendar = cal
        dayFmt.timeZone = cal.timeZone
        dayFmt.dateFormat = "d"
        return daysOfMonth.map { day in
            DayStripEntry(
                date: day,
                weekday: weekdayFmt.string(from: day),
                dayNumber: dayFmt.string(from: day),
                isSelected: cal.isDate(day, inSameDayAs: selectedDay)
            )
        }
    }

    /// JSX SlotRow label — the full "Tue, Oct 21 · 2:00–2:30 PM · PT" line.
    func slotRowLabel(_ slot: SlotDTO) -> String {
        BookingsTime.headerWhen(startUTC: slot.start, endUTC: slot.end, tz: timezoneId)
    }

    var timezoneLabel: String {
        TimeZone(identifier: timezoneId)?.localizedName(for: .generic, locale: .current) ?? timezoneId
    }

    var slotPickerState: SlotPicker.LoadState {
        switch phase {
        case .loading: return .loading
        case .error: return .noAvailability
        case .ready:
            if availableDays.isEmpty { return .noAvailability }
            return daySlots.isEmpty ? .dayFull : .loaded
        }
    }

    var currentTimeLabel: String {
        BookingsTime.relativeWhen(startUTC: booking.startAt, tz: timezoneId)
    }

    var newTimeLabel: String? {
        selectedSlot.map { BookingsTime.headerWhen(startUTC: $0.start, endUTC: $0.end, tz: timezoneId) }
    }

    /// Teammates free at the chosen slot (drives the reassign subtitle).
    var eligibleHostCount: Int {
        let hosts = selectedSlot?.eligibleHosts ?? []
        return hosts.filter { $0 != booking.hostUserId }.count
    }

    /// The "Assign to" avatar rail (reschedule-frames FrameMemberPicker). The
    /// host id ("keep" — the design's `+`/`All` trailing avatar) plus each
    /// teammate free at the selected slot. Ids only; initials are the first two
    /// id characters until a named roster source lands (the same data-gap form
    /// Android's `MemberOption` uses).
    var reassignCandidates: [ReassignCandidate] {
        let hosts = (selectedSlot?.eligibleHosts ?? []).filter { $0 != booking.hostUserId }
        return hosts.map { id in
            guard let name = team.first(where: { $0.id == id })?.name else {
                return ReassignCandidate(id: id, initials: BookingsAvatar.initials(fromId: id), label: "Member")
            }
            let first = name.split(separator: " ").first.map(String.init) ?? name
            return ReassignCandidate(id: id, initials: BookingsAvatar.initials(from: name), label: first)
        }
    }

    /// The team's names, when this person can read them.
    func readTeam() async {
        guard let businessId = owner.businessIdValue, team.isEmpty else { return }
        team = await AssignmentLoader.members(businessId: businessId, client: .shared)
    }

    /// CTA copy. After a failed submit the design's error frame swaps the
    /// primary to "Try again" / `rotate-cw` (reschedule-frames.jsx FrameError);
    /// otherwise it moves the booking.
    var ctaTitle: String {
        error == nil || selectedSlot == nil ? "Reschedule" : "Try again"
    }

    var ctaIcon: PantopusIcon {
        error == nil || selectedSlot == nil ? .calendarCheck : .rotateCw
    }

    var canSubmit: Bool {
        selectedSlot != nil && !submitting
    }

    // MARK: - Loading

    func load() async {
        guard !didLoad else { return }
        didLoad = true
        await fetchRange()
        if phase == .ready, availableDays.isEmpty { await jumpNextAvailable() }
    }

    func refresh() async {
        await fetchRange()
    }

    private func fetchRange() async {
        fetchGeneration &+= 1
        let generation = fetchGeneration
        phase = .loading
        let (from, to) = BookingsCalendar.monthRange(monthAnchor: monthAnchor, tz: timezoneId)
        do {
            let slots = try await actions.availableSlots(id: booking.id, from: from, to: to, tz: timezoneId)
            guard generation == fetchGeneration else { return }
            rangeSlots = slots
            phase = .ready
            selectFirstAvailableDayIfNeeded()
        } catch let error as SchedulingError {
            guard generation == fetchGeneration else { return }
            phase = .error(message: error.userMessage ?? "Couldn't load open times.")
        } catch {
            guard generation == fetchGeneration else { return }
            phase = .error(message: "Couldn't load open times.")
        }
    }

    // MARK: - Interaction

    func selectDate(_ date: Date) {
        selectedDate = date
        selectedSlot = nil
        error = nil
    }

    func selectSlot(_ slot: SlotDTO) {
        selectedSlot = slot
        error = nil
        // The teammate picked for the previous slot may not be free here.
        if let picked = selectedReassignHostId, !(slot.eligibleHosts ?? []).contains(picked) {
            selectedReassignHostId = nil
        }
    }

    /// Pick (or clear, when re-tapped / "All") the reassign teammate from the rail.
    func selectReassignHost(_ id: String?) {
        guard canReassign else { return }
        selectedReassignHostId = selectedReassignHostId == id ? nil : id
    }

    func changeMonth(_ delta: Int) async {
        let cal = BookingsCalendar.calendar(tz: timezoneId)
        guard let newAnchor = cal.date(byAdding: .month, value: delta, to: monthAnchor) else { return }
        let currentMonthStart = cal.dateInterval(of: .month, for: Date())?.start ?? cal.startOfDay(for: Date())
        guard let newMonthStart = cal.dateInterval(of: .month, for: newAnchor)?.start,
              newMonthStart >= currentMonthStart else { return }
        monthAnchor = newAnchor
        if let interval = cal.dateInterval(of: .month, for: newAnchor) {
            selectedDate = max(interval.start, cal.startOfDay(for: Date()))
        }
        selectedSlot = nil
        await fetchRange()
    }

    func changeTimezone(_ identifier: String) async {
        guard identifier != timezoneId else { return }
        timezoneId = identifier
        let cal = BookingsCalendar.calendar(tz: identifier)
        monthAnchor = cal.startOfDay(for: monthAnchor)
        selectedDate = cal.startOfDay(for: selectedDate)
        await fetchRange()
    }

    func jumpNextAvailable() async {
        let cal = BookingsCalendar.calendar(tz: timezoneId)
        let afterStart = cal.startOfDay(for: selectedDate)
        if let next = availableDays.filter({ $0 > afterStart }).min() {
            selectDate(next)
            return
        }
        let savedAnchor = monthAnchor
        for _ in 0..<6 {
            guard let nextAnchor = cal.date(byAdding: .month, value: 1, to: monthAnchor) else { break }
            monthAnchor = nextAnchor
            await fetchRange()
            guard phase == .ready else { break }
            if let first = availableDays.min() {
                selectDate(first)
                return
            }
        }
        monthAnchor = savedAnchor
        selectedSlot = nil
        await fetchRange()
    }

    private func selectFirstAvailableDayIfNeeded() {
        guard daySlots.isEmpty else { return }
        let cal = BookingsCalendar.calendar(tz: timezoneId)
        let todayStart = cal.startOfDay(for: Date())
        if let first = daysOfMonth.first(where: { $0 >= todayStart }) { selectedDate = first }
    }

    /// The open days of the month on screen. The server's answer can start a day early.
    private var daysOfMonth: [Date] {
        let cal = BookingsCalendar.calendar(tz: timezoneId)
        let days = availableDays.sorted()
        let inMonth = days.filter { cal.isDate($0, equalTo: monthAnchor, toGranularity: .month) }
        return inMonth.isEmpty ? days : inMonth
    }

    // MARK: - Submit

    /// Returns whether the booking was moved (so the view can chain `onCompleted`).
    @discardableResult
    func submit() async -> Bool {
        guard !submitting, let slot = selectedSlot else { return false }
        submitting = true
        error = nil
        do {
            let picked = selectedReassignHostId
            let moved = try await actions.reschedule(
                id: booking.id, startAt: slot.start, hostUserId: hostUserId, reviewed: ReviewedBooking(booking)
            )
            if let picked, picked != moved.hostUserId { said = await handOver(moved, to: picked) }
            succeeded = true
        } catch let SchedulingError.slotConflict(_, _, alternatives) where alternatives.isEmpty {
            await timeIsGone()
        } catch let scheduling as SchedulingError {
            said = scheduling.bookingChanged
            if said == nil { handle(scheduling) }
        } catch {
            self.error = "Couldn't save the new time — try again."
        }
        submitting = false
        return succeeded
    }

    /// Recovery from the SlotTakenSheet: take an alternative and submit it. Returns whether the booking was moved, as
    /// `submit()` does.
    @discardableResult
    func chooseAlternative(_ alt: SchedulingSlotAlternative) async -> Bool {
        // Only the first one tapped: the others can still be tapped while the sheet slides away.
        guard !submitting, !succeeded else { return false }
        showSlotTaken = false
        let slot = SlotDTO(start: alt.start, end: alt.end, startLocal: alt.startLocal)
        selectedSlot = slot
        if let date = SchedulingTime.parseUTC(alt.start) {
            selectedDate = BookingsCalendar.calendar(tz: timezoneId).startOfDay(for: date)
        }
        return await submit()
    }

    func dismissSlotTaken() {
        showSlotTaken = false
    }

    /// The picked time went to someone else: the times are read again, to pick another.
    private func timeIsGone() async {
        selectedSlot = nil
        await fetchRange()
        error = "That time was just taken. Pick another."
    }

    /// Whoever was picked, or whoever has it: with nobody named, the server gives it to whoever is next.
    private var hostUserId: String? {
        canReassign ? selectedReassignHostId ?? booking.hostUserId : nil
    }

    /// Whoever has the booking is free at the picked time.
    var keepsHost: Bool {
        guard let host = booking.hostUserId, let free = selectedSlot?.eligibleHosts else { return true }
        return free.contains(host)
    }

    private func handle(_ scheduling: SchedulingError) {
        switch scheduling {
        case let .slotConflict(_, _, alternatives):
            conflictAlternatives = alternatives
            showSlotTaken = true
        case let .conflict(code, message):
            switch code {
            case "PAST_DEADLINE": error = message ?? "It's past the reschedule cutoff for this booking."
            case "INVALID_HOST": error = message ?? "That teammate can't take this booking."
            case "INVALID_TIME": error = message ?? "That time isn't open anymore — pick another."
            default: error = message ?? "Couldn't save the new time — try again."
            }
        default:
            error = scheduling.userMessage ?? "Couldn't save the new time — try again."
        }
    }
}

private extension RescheduleReassignViewModel {
    /// A move takes the person picked only where the team shares the service. Elsewhere it stays with whoever had it, so the
    /// one picked is asked for by name, from the booking as it is now. Answers what to say when that failed: it has moved.
    func handOver(_ moved: BookingDTO, to picked: String) async -> String? {
        let name = team.first { $0.id == picked }?.name ?? "them"
        let end = name.hasSuffix(".") ? "" : "."
        do {
            _ = try await actions.reassign(id: booking.id, hostUserId: picked, reviewed: ReviewedBooking(moved))
            return nil
        } catch SchedulingError.transport, SchedulingError.server {
            // No answer, or a fault on the way: it may have gone through.
            return "Moved, but we couldn't check that it went to \(name)\(end)"
        } catch {
            let why = (error as? SchedulingError)?.userMessage
            return ["Moved, but it couldn't go to \(name)\(end)", why].compactMap { $0 }.joined(separator: " ")
        }
    }
}
