//
//  DiscoverySlotPickerViewModel.swift
//  Pantopus
//
//  C6 Date + Time Slot Picker (Stream I5) — drives the Foundation `SlotPicker`.
//  Public or one-off times hand off to the intake form after selection.
//

import SwiftUI

@Observable
@MainActor
final class DiscoverySlotPickerViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case paused
        case otherWays(OtherWays)
        case expiredOpening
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
    /// Invitations may list times outside the requested month.
    private(set) var rangeSlots: [SlotDTO] = []
    /// Who can do it, when the customer can choose, and whom they picked; nil is anyone.
    private(set) var hosts: [BookingHostDTO] = []
    private(set) var host: BookingHostDTO?

    /// Set when a race condition takes a previously selected slot (Frame 6).
    /// Cleared whenever the user selects a new slot or changes the date.
    private(set) var takenSlotStart: String?

    private var attempt: InviteeBookingAttempt?
    @ObservationIgnored private var recovery: InviteeIntakeRecovery?
    private var didLoad = false
    /// The first read says a customer's page opened (`asked`, `SchedulingPublicEndpoints.slots`).
    private var opened = false
    /// Bumped on every fetch; stale completions (overlapping nav taps) are dropped.
    private var fetchGeneration = 0
    private(set) var linkedOpening: BookingSlotAsk.Selection?
    private(set) var openingMinutes: Int?
    private(set) var openingChanged = false
    private var preferredDate: Date?

    private(set) var hostName: String?
    private(set) var ownerType: String?
    private var listedService: PublicEventTypeView?
    private var activeService = false

    private(set) var placeTimezoneId: String?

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

    // MARK: - Loading

    func load() async {
        guard !didLoad else {
            if let reason = attempt?.returning {
                let store = InviteeBookingDraftStore.shared
                recovery = store.recover(attempt, slug: slug, eventTypeSlug: eventTypeSlug, start: selectedSlotStart)
                (attempt, selectedSlotStart, rangeSlots, phase) = (nil, nil, [], .loading)
                if case let .taken(start) = reason { markSlotTaken(start) }
                // Back from an unpaid checkout: its time is free again before the times are read.
                await BookingCoupon.shared.letGo(BookingCoupon.shared.coupon(pageSlug: slug, eventTypeSlug: eventTypeSlug))
                await fetchRange(preserveDay: true)
            }
            return
        }
        didLoad = true
        // Claim the link before the host read. Even a month change during that read needs its length.
        let asked = oneOffToken == nil ? BookingSlotAsk.take(slug: slug, eventTypeSlug: eventTypeSlug) : nil
        if asked?.expired == true {
            phase = .expiredOpening
            return
        }
        linkedOpening = asked
        openingMinutes = asked?.minutes
        let day = oneOffToken == nil && asked == nil ? BookingSlotAsk.takeDay(slug: slug, eventTypeSlug: eventTypeSlug) : nil
        await loadHostInfo(day: day)
        guard fetchGeneration == 0 else { return }
        if let asked, await open(at: asked.time) { return }
        let generation = fetchGeneration &+ 1
        await fetchRange(preserveDay: preferredDate != nil)
        guard generation == fetchGeneration, !Task.isCancelled, phase == .ready, preferredDate == nil else { return }
        if oneOffToken != nil, let first = availableDays.min() { selectDate(first) }
        if availableDays.isEmpty {
            await jumpNextAvailable()
        }
    }

    /// Legacy slot links open the intake form. A waitlist opening highlights the exact time for the
    /// customer to choose, including when they want to filter it to one provider first.
    private func open(at asked: Date) async -> Bool {
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        guard asked > Date(), let furthest = cal.date(byAdding: .year, value: 1, to: Date()), asked < furthest else {
            guard openingMinutes != nil else { return false }
            markSlotTaken(asked.formatted(.iso8601))
            await fetchRange()
            return true
        }
        let usual = (month: monthAnchor, day: selectedDate)
        monthAnchor = cal.startOfDay(for: asked)
        selectedDate = monthAnchor
        let generation = fetchGeneration &+ 1
        await fetchRange()
        guard generation == fetchGeneration, !Task.isCancelled else { return true }
        if phase == .ready, let slot = offeredSlots.first(where: { SchedulingTime.parseUTC($0.start) == asked }) {
            if openingMinutes == nil { selectSlot(slot) } else { selectedSlotStart = slot.start }
            return true
        }
        if openingMinutes != nil {
            if phase == .ready { markSlotTaken(asked.formatted(.iso8601)) }
            return true
        }
        monthAnchor = usual.month
        selectedDate = usual.day
        return false
    }

    /// Best-effort fetch of the booking page for the host name + pillar. Failures
    /// are silent — the picker still works, just without the host name/accent.
    private func loadHostInfo(day: String?) async {
        guard hostName == nil, ownerType == nil, !slug.isEmpty, oneOffToken == nil else { return }
        let view: PublicBookView? = try? await client.request(SchedulingPublicEndpoints.bookPage(slug: slug))
        guard let view else { return }
        hostName = view.page.title
        ownerType = view.page.ownerType
        if view.status == .active, ownerType == "business" {
            listedService = view.eventTypes.first { $0.slug == eventTypeSlug }
        }
        if fetchGeneration == 0 { startAtPlace(view, day: day) }
    }

    /// A linked business day uses the provider's clock, even at a customer's home.
    private func startAtPlace(_ view: PublicBookView, day: String?) {
        guard let event = view.eventTypes.first(where: { $0.slug == eventTypeSlug }),
              let place = view.page.timezone, TimeZone(identifier: place) != nil else { return }
        let date = ownerType == "business" ? BookingSlotAsk.businessDay(day, zone: place) : nil
        guard date != nil || event.locationMode == "in_person" else { return }
        placeTimezoneId = place
        guard date != nil || (timezoneId == TimeZone.current.identifier && timezoneId != place) else { return }
        preferredDate = date
        timezoneId = place
        monthAnchor = date ?? DiscoveryCalendar.calendar(tz: place).startOfDay(for: Date())
        selectedDate = monthAnchor
    }

    /// A notice for one person opens the ordinary page when it no longer fits, never someone else's time as theirs.
    private func openingRefused() async {
        guard linkedOpening?.hostID != nil else {
            phase = .error(message: "This opening changed. Go back to check the service again.")
            return
        }
        (linkedOpening, openingMinutes, selectedSlotStart, openingChanged) = (nil, nil, nil, true)
        await fetchRange()
    }

    func refresh() async {
        await fetchRange(preserveDay: selectedDate == preferredDate && timezoneId == placeTimezoneId)
    }

    private func fetchRange(preserveDay: Bool = false) async {
        guard phase != .expiredOpening else { return }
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
                rangeSlots = view.slots.filter { OneOffBooking.selectedService(view.eventType, for: $0) != nil }
                guard view.slots.isEmpty || !rangeSlots.isEmpty else {
                    phase = .error(message: "These times no longer match the service. Check the invitation with the provider.")
                    return
                }
                offer(view.hosts)
                phase = .ready
            } else {
                let asked = opened ? nil : "page"
                opened = true
                let answer = try await client.link(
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
                switch answer {
                // Nobody was counted: the next read asks as the page opening again.
                case let .otherWays(other): (phase, opened) = (.otherWays(other), false)
                case let .times(response): guard await take(response) else { return }
                }
            }
            if phase == .ready, !preserveDay { selectFirstAvailableDayIfNeeded() }
        } catch {
            guard generation == fetchGeneration else { return }
            let words = (error as? SchedulingError).map { Self.message(for: $0) }
            phase = .error(message: words ?? "Something went wrong. Try again.")
        }
    }

    /// The times a booking link answered; false when the linked opening no longer fits.
    private func take(_ response: PublicSlotsResponse) async -> Bool {
        // Use the linked provider until the first successful read. Later reads respect an explicit switch to Anyone.
        let chosen = eventType == nil ? linkedOpening?.hostID : host?.id
        let listed = matchesListing(response)
        guard linkedOpening?.hostID == nil || listed, let choice = BookingSlotAsk.offered(
            response,
            minutes: openingMinutes,
            slug: eventTypeSlug,
            eventID: eventType?.id,
            hostID: chosen
        )
        else {
            await openingRefused()
            return false
        }
        eventType = response.eventType
        activeService = listed
        host = choice.host ?? host
        InviteeBookingDraftStore.shared.keep(response.eventType.questions, slug: slug, eventTypeSlug: eventTypeSlug)
        rangeSlots = choice.slots
        offer(response.hosts)
        switch response.status {
        case .paused: phase = .paused
        case .unavailable, .expired: phase = .error(message: "This link isn't available")
        case .active, .secret, .unknown: phase = .ready
        }
        return true
    }
}

extension DiscoverySlotPickerViewModel {
    // MARK: - Interaction

    /// Picks who does it; nil is anyone. A day they aren't free moves to their first one.
    func pickHost(_ picked: BookingHostDTO?) {
        let keepDay = host != nil && picked == nil && activeService
        host = picked
        selectedSlotStart = nil
        takenSlotStart = nil
        if !keepDay { selectFirstAvailableDayIfNeeded() }
    }

    private func offer(_ answer: [BookingHostDTO]?) {
        hosts = answer ?? []
        if let host, let updated = hosts.first(where: { $0.id == host.id }) { self.host = updated }
    }

    func selectDate(_ date: Date) {
        let repeated = date == selectedDate
        if oneOffToken != nil { monthAnchor = date }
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
        let invitation = oneOffToken == nil ? nil : OneOffBooking.selectedService(eventType, for: slot)
        if let oneOffToken, slug != OneOffBooking.slug || oneOffToken != eventTypeSlug || invitation == nil { return }
        let minutes = invitation?.selectedDuration ?? openingMinutes
        if minutes != nil, (SchedulingTime.parseUTC(slot.start) ?? .distantPast) <= Date() {
            markSlotTaken(slot.start)
            return
        }
        selectedSlotStart = slot.start
        takenSlotStart = nil
        attempt = InviteeBookingDraftStore.shared.pick(
            .init(eventID: eventType.id, host: host, minutes: minutes, invitation: invitation),
            slug: slug,
            eventTypeSlug: eventTypeSlug,
            start: slot.start
        )
        attempt?.recovery = recovery
        push(.inviteeIntakeForm(
            slug: slug,
            eventTypeSlug: eventTypeSlug,
            start: slot.start,
            tz: timezoneId
        ))
    }

    func markSlotTaken(_ slotStart: String) {
        takenSlotStart = slotStart
        selectedSlotStart = nil
    }

    func changeMonth(_ delta: Int) async {
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        guard let newAnchor = cal.date(byAdding: .month, value: delta, to: monthAnchor) else { return }
        let currentMonthStart = cal.dateInterval(of: .month, for: Date())?.start ?? cal.startOfDay(for: Date())
        guard let newMonthStart = cal.dateInterval(of: .month, for: newAnchor)?.start,
              newMonthStart >= currentMonthStart else { return }
        monthAnchor = newAnchor
        selectedDate = max(newMonthStart, cal.startOfDay(for: Date()))
        selectedSlotStart = nil
        await fetchRange()
    }

    func changeTimezone(_ identifier: String) async {
        guard identifier != timezoneId else { return }
        let cal = DiscoveryCalendar.calendar(tz: identifier)
        if oneOffToken != nil {
            // Follow the actual invitation instant. On an empty day keep the browsed calendar date.
            let start = (selectedSlotStart ?? daySlots.first?.start).flatMap(SchedulingTime.parseUTC)
            let day = DiscoveryCalendar.calendar(tz: timezoneId).dateComponents([.year, .month, .day], from: selectedDate)
            guard let date = start ?? cal.date(from: day) else { return }
            selectedDate = cal.startOfDay(for: date)
            monthAnchor = selectedDate
        } else {
            monthAnchor = cal.startOfDay(for: monthAnchor)
            selectedDate = cal.startOfDay(for: selectedDate)
        }
        timezoneId = identifier
        await fetchRange(preserveDay: oneOffToken != nil)
    }

    /// Use loaded days first, then search up to six months ahead.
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
            let generation = fetchGeneration &+ 1
            await fetchRange()
            guard generation == fetchGeneration, !Task.isCancelled else { return }
            guard phase == .ready else { break }
            if let next = availableDays.filter({ $0 > afterStart }).min() {
                selectDate(next)
                return
            }
            if oneOffToken != nil, !availableDays.isEmpty { break }
        }
        monthAnchor = savedAnchor
        selectedDate = savedSelected
        selectedSlotStart = nil
        await fetchRange(preserveDay: oneOffToken != nil)
    }
}

extension DiscoverySlotPickerViewModel {
    /// Only the service reviewed on the public page can open its waitlist.
    /// The page omits questions, but the revision covers them and the price due at the visit.
    private func matchesListing(_ response: PublicSlotsResponse) -> Bool {
        guard response.status == .active, response.timezone == timezoneId, let listedService,
              let revision = listedService.termsRevision, !revision.isEmpty else { return false }
        let current = response.eventType
        return !current.id.isEmpty && current.id == listedService.id && current.slug == eventTypeSlug &&
            current.termsRevision == revision
    }

    /// A linked time is a booking option, never an invitation to join another list.
    var waitlistAvailable: Bool {
        LaunchFeatures.publicScheduling && oneOffToken == nil && openingMinutes == nil &&
            phase == .ready && activeService && eventType?.isBookableHere == true &&
            daySlots.allSatisfy { $0.start == takenSlotStart }
    }

    func makeWaitlist(requests: WaitlistRequests) -> WaitlistJoinViewModel? {
        guard waitlistAvailable, let eventType, let hostName, !hostName.isEmpty,
              let zone = TimeZone(identifier: timezoneId), let price = eventType.waitlistPrice else { return nil }
        guard let minutes = eventType.waitlistMinutes(provider: host, roster: hosts) else { return nil }
        return WaitlistJoinViewModel(
            slug: slug,
            eventTypeSlug: eventTypeSlug,
            expectedEventTypeID: eventType.id,
            termsRevision: eventType.termsRevision,
            takesProvider: eventType.waitlistWithProvider == true,
            provider: host,
            requests: requests,
            service: eventType.name,
            business: hostName,
            price: price,
            window: WaitlistWindow(date: selectedDate, zone: zone, minimumMinutes: minutes),
            client: client
        )
    }

    private func selectFirstAvailableDayIfNeeded() {
        guard openingMinutes == nil, daySlots.isEmpty else { return }
        let cal = DiscoveryCalendar.calendar(tz: timezoneId)
        let todayStart = cal.startOfDay(for: Date())
        let days = availableDays.filter {
            $0 >= todayStart && (oneOffToken == nil || cal.isDate($0, equalTo: monthAnchor, toGranularity: .month))
        }
        if let first = days.min() { selectedDate = first }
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
