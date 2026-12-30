//
//  DiscoverySlotPickerViewModel.swift
//  Pantopus
//
//  C6 Date + Time Slot Picker (Stream I5) — drives the Foundation `SlotPicker`.
//  Fetches public slots for the visible month (`GET …/:eventTypeSlug/slots` or
//  the one-off `…/book/o/:token`), always passing `tz` (IANA) and rendering the
//  returned `startLocal`. Month paging, timezone change (re-fetch), and
//  jump-to-next-available are all here. `status:'paused'` is a calm state.
//  Selecting a slot hands off to C6→D1 (`.inviteeIntakeForm`); this stream
//  stops at slot selection.
//

import SwiftUI

@Observable
@MainActor
final class DiscoverySlotPickerViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case paused
        case error(message: String)
    }

    let slug: String
    let eventTypeSlug: String
    let oneOffToken: String?
    private let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient

    private(set) var phase: Phase = .loading
    private(set) var eventType: PublicEventTypeView?
    private(set) var timezoneId: String
    private(set) var monthAnchor: Date
    private(set) var selectedDate: Date
    private(set) var selectedSlotStart: String?
    /// All slots fetched for the visible month range.
    private(set) var rangeSlots: [SlotDTO] = []
    /// Who can do it, when the customer can choose, and whom they picked; nil is anyone.
    private(set) var hosts: [BookingHostDTO] = []
    private(set) var host: BookingHostDTO?

    /// Set when a race condition takes a previously selected slot (Frame 6).
    /// The slot-picker toast "That time was just taken" is shown while this is non-nil.
    /// Cleared whenever the user selects a new slot or changes the date.
    private(set) var takenSlotStart: String?

    private var didLoad = false
    /// The first read says a customer's page opened (`asked`, `SchedulingPublicEndpoints.slots`).
    private var opened = false
    /// Bumped on every fetch; stale completions (overlapping nav taps) are dropped.
    private var fetchGeneration = 0
    private var openingMinutes: Int?

    /// Host name + pillar, fetched from the booking page (the slots route carries
    /// neither) — drives the "with {host}" summary line and the pillar accent.
    private(set) var hostName: String?
    private(set) var ownerType: String?

    /// The clock where a visit takes place: somebody booking from far away arrives by that one. A call goes by the
    /// person's own, so it has none.
    private var placeTimezoneId: String?

    /// The times stand in the place's clock, and it isn't the one here.
    var showsPlaceTimes: Bool {
        guard let place = placeTimezoneId, place == timezoneId, let zone = TimeZone(identifier: place) else { return false }
        return zone.secondsFromGMT(for: selectedDate) != TimeZone.current.secondsFromGMT(for: selectedDate)
    }

    /// The host pillar accent (sky / green / violet) for today/selected.
    var accent: Color {
        DiscoveryTheme.accent(forOwnerType: ownerType)
    }

    /// The lightest pillar tint for the summary icon tile.
    var accentBg: Color {
        DiscoveryTheme.accentBg(forOwnerType: ownerType)
    }

    init(
        slug: String,
        eventTypeSlug: String,
        tz: String,
        oneOffToken: String?,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.slug = slug
        self.eventTypeSlug = eventTypeSlug
        timezoneId = tz
        self.oneOffToken = oneOffToken
        self.push = push
        self.client = client
        let cal = DiscoveryCalendar.calendar(tz: tz)
        monthAnchor = cal.startOfDay(for: Date())
        selectedDate = cal.startOfDay(for: Date())
    }

    // MARK: - Derived

    var timezoneLabel: String {
        DiscoveryTimeZone.abbreviation(for: timezoneId)
    }

    var availableDays: Set<Date> {
        DiscoveryCalendar.availableDays(offeredSlots, tz: timezoneId)
    }

    var daySlots: [SlotDTO] {
        DiscoveryCalendar.slots(offeredSlots, on: selectedDate, tz: timezoneId)
    }

    /// The times of whoever is picked; everyone's for anyone.
    private var offeredSlots: [SlotDTO] {
        guard let host else { return rangeSlots }
        return rangeSlots.filter { $0.hostIds?.contains(host.id) == true }
    }

    var dstHint: String? {
        DiscoveryCalendar.dstHint(monthAnchor: monthAnchor, tz: timezoneId)
    }

    /// `true` while a slot-taken race condition is active (Frame 6 toast is visible).
    var slotJustTaken: Bool {
        takenSlotStart != nil
    }

    var slotPickerState: SlotPicker.LoadState {
        switch phase {
        case .loading:
            return .loading
        case .error, .paused:
            return .noAvailability
        case .ready:
            if availableDays.isEmpty { return .noAvailability }
            return daySlots.isEmpty ? .dayFull : .loaded
        }
    }

    var summaryDetail: String? {
        guard let eventType else { return nil }
        let duration = (openingMinutes ?? eventType.defaultDuration ?? eventType.durations?.first).map(EdgeFormat.duration)
        let trailing = hostName.map { "with \($0)" }
            ?? DiscoveryLocation.label(mode: eventType.locationMode, detail: eventType.locationDetail)
        return [duration, trailing].compactMap { $0 }.joined(separator: " · ")
    }

    // MARK: - Loading

    func load() async {
        guard !didLoad else { return }
        didLoad = true
        await loadHostInfo()
        if oneOffToken == nil, let asked = BookingSlotAsk.take(slug: slug, eventTypeSlug: eventTypeSlug),
           await open(at: asked.time, minutes: asked.minutes) { return }
        await fetchRange()
        // If the current month has nothing open, advance to the first month that
        // does — so an invitee (incl. the C8 "see open times" hand-off) lands on
        // real availability instead of an empty current month.
        if phase == .ready, availableDays.isEmpty {
            await jumpNextAvailable()
        }
    }

    /// Legacy slot links open the intake form. A waitlist opening highlights the exact time for the
    /// customer to choose, including when they want to filter it to one provider first.
    private func open(at asked: Date, minutes: Int?) async -> Bool {
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        guard asked > Date(), let furthest = cal.date(byAdding: .year, value: 1, to: Date()), asked < furthest else {
            guard let minutes else { return false }
            openingMinutes = minutes
            markSlotTaken(asked.formatted(.iso8601))
            await fetchRange()
            return true
        }
        let usual = (month: monthAnchor, day: selectedDate)
        monthAnchor = cal.startOfDay(for: asked)
        selectedDate = monthAnchor
        openingMinutes = minutes
        let generation = fetchGeneration &+ 1
        await fetchRange()
        guard generation == fetchGeneration, !Task.isCancelled else { return true }
        if phase == .ready, let slot = offeredSlots.first(where: { SchedulingTime.parseUTC($0.start) == asked }) {
            if minutes == nil { selectSlot(slot) } else { selectedSlotStart = slot.start }
            return true
        }
        if minutes != nil {
            if phase == .ready { markSlotTaken(asked.formatted(.iso8601)) }
            return true
        }
        monthAnchor = usual.month
        selectedDate = usual.day
        return false
    }

    /// Best-effort fetch of the booking page for the host name + pillar. Failures
    /// are silent — the picker still works, just without the host name/accent.
    private func loadHostInfo() async {
        guard hostName == nil, ownerType == nil, !slug.isEmpty, oneOffToken == nil else { return }
        let view: PublicBookView? = try? await client.request(SchedulingPublicEndpoints.bookPage(slug: slug))
        guard let view else { return }
        hostName = view.page.title
        ownerType = view.page.ownerType
        startAtPlace(view)
    }

    /// A visit starts with the times of its place, unless another clock was chosen on the way here.
    private func startAtPlace(_ view: PublicBookView) {
        guard view.eventTypes.first(where: { $0.slug == eventTypeSlug })?.locationMode == "in_person",
              let place = view.page.timezone, TimeZone(identifier: place) != nil else { return }
        placeTimezoneId = place
        guard timezoneId == TimeZone.current.identifier, timezoneId != place else { return }
        timezoneId = place
        let cal = DiscoveryCalendar.calendar(tz: place)
        monthAnchor = cal.startOfDay(for: Date())
        selectedDate = cal.startOfDay(for: Date())
    }

    func refresh() async {
        await fetchRange()
    }

    private func fetchRange() async {
        fetchGeneration &+= 1
        let generation = fetchGeneration
        phase = .loading
        let (from, to) = DiscoveryCalendar.monthRange(monthAnchor: monthAnchor, tz: timezoneId)
        do {
            if let oneOffToken {
                let view: OneOffBookView = try await client.request(
                    SchedulingPublicEndpoints.oneOffView(token: oneOffToken, tz: timezoneId, from: from, to: to)
                )
                guard generation == fetchGeneration else { return }
                eventType = view.eventType
                InviteeBookingDraftStore.shared.keep(view.eventType, slug: slug, eventTypeSlug: eventTypeSlug)
                rangeSlots = view.slots
                offer(view.hosts)
                phase = .ready
            } else {
                let asked = opened ? nil : "page"
                opened = true
                let response: PublicSlotsResponse = try await client.request(
                    SchedulingPublicEndpoints.slots(
                        slug: slug,
                        eventTypeSlug: eventTypeSlug,
                        from: from,
                        to: to,
                        tz: timezoneId,
                        asked: asked,
                        durationMin: openingMinutes
                    )
                )
                guard generation == fetchGeneration else { return }
                guard let slots = BookingSlotAsk.offered(
                    response,
                    minutes: openingMinutes,
                    slug: eventTypeSlug,
                    eventID: eventType?.id,
                    host: host
                )
                else {
                    phase = .error(message: "This opening changed. Go back to check the service again.")
                    return
                }
                eventType = response.eventType
                InviteeBookingDraftStore.shared.keep(response.eventType.questions, slug: slug, eventTypeSlug: eventTypeSlug)
                rangeSlots = slots
                offer(response.hosts)
                switch response.status {
                case .paused:
                    phase = .paused
                case .unavailable, .expired:
                    phase = .error(message: "This link isn't available")
                case .active, .secret, .unknown:
                    phase = .ready
                }
            }
            if phase == .ready { selectFirstAvailableDayIfNeeded() }
        } catch let error as SchedulingError {
            guard generation == fetchGeneration else { return }
            phase = .error(message: message(for: error))
        } catch {
            guard generation == fetchGeneration else { return }
            phase = .error(message: "Something went wrong. Try again.")
        }
    }
}

extension DiscoverySlotPickerViewModel {
    // MARK: - Interaction

    /// Picks who does it; nil is anyone. A day they aren't free moves to their first one.
    func pickHost(_ picked: BookingHostDTO?) {
        host = picked
        selectedSlotStart = nil
        takenSlotStart = nil
        selectFirstAvailableDayIfNeeded()
    }

    /// Someone picked before who isn't offered any more makes way for anyone.
    private func offer(_ answer: [BookingHostDTO]?) {
        hosts = answer ?? []
        if let host, !hosts.contains(host) { self.host = hosts.first { $0.id == host.id } }
    }

    func selectDate(_ date: Date) {
        let repeated = date == selectedDate
        selectedDate = date
        selectedSlotStart = nil
        takenSlotStart = nil
        if phase == .ready, daySlots.isEmpty, !repeated { askFor(date) }
    }

    /// A day with no time was tapped: the business learns which days people want, never who asked. Only a count, so
    /// nothing here waits for it or fails with it.
    private func askFor(_ date: Date) {
        guard oneOffToken == nil else { return }
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        let day = cal.dateComponents([.year, .month, .day], from: date)
        guard let from = cal.date(byAdding: .day, value: -1, to: date),
              let to = cal.date(byAdding: .day, value: 2, to: date) else { return }
        let endpoint = SchedulingPublicEndpoints.slots(
            slug: slug,
            eventTypeSlug: eventTypeSlug,
            from: from.formatted(.iso8601),
            to: to.formatted(.iso8601),
            tz: timezoneId,
            asked: String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0),
            durationMin: openingMinutes
        )
        Task { [client] in _ = try? await client.request(endpoint) as PublicSlotsResponse }
    }

    func selectSlot(_ slot: SlotDTO) {
        guard phase == .ready, let eventType, daySlots.contains(slot) else { return }
        if openingMinutes != nil, (SchedulingTime.parseUTC(slot.start) ?? .distantPast) <= Date() {
            markSlotTaken(slot.start)
            return
        }
        selectedSlotStart = slot.start
        takenSlotStart = nil
        InviteeBookingDraftStore.shared.pick(
            .init(eventID: eventType.id, host: host, minutes: openingMinutes),
            slug: slug,
            eventTypeSlug: eventTypeSlug,
            start: slot.start
        )
        push(.inviteeIntakeForm(
            slug: slug,
            eventTypeSlug: eventTypeSlug,
            start: slot.start,
            tz: timezoneId
        ))
    }

    /// Called when the confirm flow returns a 409 conflict (the slot was booked
    /// by someone else between pick and confirm). Marks the slot as just-taken
    /// so the picker shows the Frame 6 WARN toast and the taken row treatment.
    /// The booker stays on the picker to pick another time.
    func markSlotTaken(_ slotStart: String) {
        takenSlotStart = slotStart
        selectedSlotStart = nil
    }

    /// Consume a pending D2 "Pick another time" hand-off for this flow (the
    /// `SlotTakenRelay` seam) when the picker re-appears after the unwind.
    func consumeSlotTakenSignal() {
        guard let start = SlotTakenRelay.shared.consume(slug: slug, eventTypeSlug: eventTypeSlug) else { return }
        markSlotTaken(start)
    }

    func changeMonth(_ delta: Int) async {
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        guard let newAnchor = cal.date(byAdding: .month, value: delta, to: monthAnchor) else { return }
        // Never page before the current month — past days are all unbookable and
        // would hand the backend an inverted (from > to) range.
        let currentMonthStart = cal.dateInterval(of: .month, for: Date())?.start ?? cal.startOfDay(for: Date())
        guard let newMonthStart = cal.dateInterval(of: .month, for: newAnchor)?.start,
              newMonthStart >= currentMonthStart else { return }
        monthAnchor = newAnchor
        if let interval = cal.dateInterval(of: .month, for: newAnchor) {
            selectedDate = max(interval.start, cal.startOfDay(for: Date()))
        }
        selectedSlotStart = nil
        await fetchRange()
    }

    func changeTimezone(_ identifier: String) async {
        guard identifier != timezoneId else { return }
        timezoneId = identifier
        // Re-normalize anchors to the new zone so the visible month / selected day
        // don't drift by a day at zone/DST boundaries.
        let cal = DiscoveryCalendar.calendar(tz: identifier)
        monthAnchor = cal.startOfDay(for: monthAnchor)
        selectedDate = cal.startOfDay(for: selectedDate)
        await fetchRange()
    }

    /// Move to the next day with availability — within the loaded range first,
    /// then scanning forward up to six months. Honors the "next-horizon paging"
    /// contract so the booker is never dead-ended.
    func jumpNextAvailable() async {
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        let afterStart = cal.startOfDay(for: selectedDate)
        if let next = availableDays.filter({ $0 > afterStart }).min() {
            selectDate(next)
            return
        }
        let savedAnchor = monthAnchor
        let savedSelected = selectedDate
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
        // Nothing open in the scanned horizon — restore the starting month rather
        // than stranding the booker in a far-future empty month.
        monthAnchor = savedAnchor
        selectedDate = savedSelected
        selectedSlotStart = nil
        await fetchRange()
    }

    // MARK: - Helpers

    private func selectFirstAvailableDayIfNeeded() {
        guard openingMinutes == nil, daySlots.isEmpty else { return }
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        let todayStart = cal.startOfDay(for: Date())
        if let first = availableDays.filter({ $0 >= todayStart }).min() {
            selectedDate = first
        }
    }

    private func message(for error: SchedulingError) -> String {
        switch error {
        case .notFound:
            "This link isn't available"
        default:
            error.userMessage ?? "Something went wrong. Try again."
        }
    }
}

#if DEBUG
extension DiscoverySlotPickerViewModel {
    /// Fixture-seeded slot-just-taken state for Frame 6 `#Preview`.
    static func previewSlotTaken() -> DiscoverySlotPickerViewModel {
        let vm = previewLoaded()
        // Simulate the race condition: the first slot (9 AM) was just snatched.
        if let takenStart = vm.rangeSlots.first?.start {
            vm.takenSlotStart = takenStart
        }
        return vm
    }

    /// Fixture-seeded loaded state (today populated) for `#Preview` / screenshots.
    static func previewLoaded() -> DiscoverySlotPickerViewModel {
        let tz = "America/Los_Angeles"
        let viewModel = DiscoverySlotPickerViewModel(
            slug: "ada", eventTypeSlug: "intro", tz: tz, oneOffToken: nil, push: { _ in }, client: .shared
        )
        let etJSON = #"{"id":"et1","name":"Intro call","slug":"intro","durations":[30],"default_duration":30,"location_mode":"video"}"#
        if let data = etJSON.data(using: .utf8) {
            viewModel.eventType = try? JSONDecoder().decode(PublicEventTypeView.self, from: data)
        }
        let cal = DiscoveryCalendar.calendar(tz: tz)
        let formatter = ISO8601DateFormatter()
        let today = cal.startOfDay(for: Date())
        let selectedDay = cal.date(byAdding: .day, value: 3, to: today) ?? today
        func slot(_ day: Date, hour: Int) -> SlotDTO? {
            guard let start = cal.date(bySettingHour: hour, minute: 0, second: 0, of: day),
                  let end = cal.date(byAdding: .minute, value: 30, to: start) else { return nil }
            return SlotDTO(start: formatter.string(from: start), end: formatter.string(from: end))
        }
        var slots: [SlotDTO] = []
        for hour in [9, 10, 11, 14, 15] {
            if let entry = slot(selectedDay, hour: hour) { slots.append(entry) }
        }
        for offset in [2, 4, 5, 6] {
            if let day = cal.date(byAdding: .day, value: offset, to: today), let entry = slot(day, hour: 10) {
                slots.append(entry)
            }
        }
        viewModel.rangeSlots = slots
        viewModel.selectedDate = selectedDay
        viewModel.phase = .ready
        viewModel.hostName = "Maria Kessler"
        viewModel.ownerType = "user"
        viewModel.didLoad = true
        return viewModel
    }
}
#endif
