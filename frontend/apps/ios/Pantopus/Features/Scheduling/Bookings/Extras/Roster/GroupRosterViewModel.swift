//
//  GroupRosterViewModel.swift
//  Pantopus
//
//  Stream I9 — E8 Group Event Roster & Seats. There is no dedicated roster
//  endpoint, so the roster is composed client-side: each person is a booking
//  of their own at the same start (`GET /bookings?event_type_id&from&to`), as
//  Android counts them; capacity from the event type's `seat_cap`
//  (`GET /event-types/:id`, adjustable via `PUT`), and the waitlist from
//  `GET /event-types/:id/waitlist`. Check the opening before sending a notice.
//

import Observation
import SwiftUI

/// A seated attendee or a waitlisted person, flattened for the row view.
struct RosterPerson: Identifiable, Hashable {
    let id: String
    let name: String
    var meta: String?
    let statusRaw: String?
    /// A read-only queue has no recipient. It cannot start a notice.
    var request: WaitlistEntryDTO?
    var canMatch: Bool {
        request != nil
    }

    var initials: String {
        BookingsExtrasFormatting.initials(from: name)
    }
}

/// One occurrence, even when several dates share an event type.
struct RosterSession: Equatable {
    let bookingId: String
    let eventTypeId: String
    let hostId: String?
    let status: String
    let start: Date
    let end: Date

    init?(_ booking: BookingDTO) {
        guard let event = booking.eventTypeId, ["confirmed", "pending"].contains(booking.status),
              let start = booking.startAt.flatMap(SchedulingTime.parseUTC),
              let end = booking.endAt.flatMap(SchedulingTime.parseUTC), end > start else { return nil }
        bookingId = booking.id
        eventTypeId = event
        hostId = booking.hostUserId
        status = booking.status
        self.start = start
        self.end = end
    }

    var interval: (start: String, end: String) {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return (formatter.string(from: start), formatter.string(from: end))
    }

    func fits(_ entry: WaitlistEntryDTO) -> Bool {
        guard entry.eventTypeId == eventTypeId else { return false }
        if let from = entry.desiredFrom {
            guard let earliest = SchedulingTime.parseUTC(from), start >= earliest else { return false }
        }
        if let to = entry.desiredTo {
            guard let latest = SchedulingTime.parseUTC(to), end <= latest else { return false }
        }
        return true
    }
}

@Observable
@MainActor
final class GroupRosterViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case empty
        case error(message: String)
    }

    let owner: SchedulingOwner
    let bookingId: String
    let push: @MainActor (SchedulingRoute) -> Void

    private(set) var phase: Phase = .loading
    private(set) var eventTypeId: String?
    private(set) var seatTotal = 0
    private(set) var seated: [RosterPerson] = []
    private(set) var waitlist: [RosterPerson] = []
    private(set) var confirmedCount = 0
    private(set) var pendingCount = 0
    var actionError: String?
    /// Everybody's own booking of this class, cancelled ones included.
    private var classBookings: [BookingDTO] = []
    private var startUTC: String?
    private var occurrence: RosterSession?
    private var readID = UUID()
    private let session = AuthManager.shared.requestSessionGeneration
    var notice: WaitlistNotice?
    let matches = WaitlistMatches()

    private let client: SchedulingClient

    init(
        owner: SchedulingOwner,
        bookingId: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.owner = owner
        self.bookingId = bookingId
        self.push = push
        self.client = client
    }

    var filled: Int {
        seated.count
    }

    var waitingCount: Int {
        waitlist.count
    }

    var isFull: Bool {
        seatTotal > 0 && filled >= seatTotal
    }

    var canReviewOpening: Bool {
        guard phase == .ready, !isFull, let occurrence else { return false }
        return session == AuthManager.shared.requestSessionGeneration && occurrence.start > Date()
    }

    var canAdjustCapacity: Bool {
        eventTypeId != nil
    }

    var nudgeCounts: NudgeAudienceCounts {
        NudgeAudienceCounts(
            all: nudgeRecipients[.all]?.count ?? 0,
            confirmed: nudgeRecipients[.confirmed]?.count ?? 0,
            noShows: nudgeRecipients[.noShows]?.count ?? 0
        )
    }

    /// A message to everybody in the class, or to some of them.
    func nudge() -> SendNudgeViewModel {
        SendNudgeViewModel(
            owner: owner,
            bookingId: bookingId,
            eventTitle: "Attendees",
            eventSubtitle: "\(filled) attendee\(filled == 1 ? "" : "s")",
            counts: nudgeCounts,
            recipients: nudgeRecipients,
            client: client
        )
    }

    /// Whose bookings a message goes to, by audience: one each.
    var nudgeRecipients: [NudgeAudience: [String]] {
        func ids(_ statuses: Set<String>) -> [String] {
            classBookings.filter { statuses.contains($0.status) }.map(\.id)
        }
        return [.all: ids(["confirmed", "pending"]), .confirmed: ids(["confirmed"]), .noShows: ids(["no_show"])]
    }

    /// Those who had a seat, once the class has started.
    var noShowTargets: [NoShowTarget] {
        guard let start = startUTC.flatMap(SchedulingTime.parseUTC), start <= Date() else { return [] }
        return classBookings.filter { $0.status == "confirmed" }.map { NoShowTarget(bookingId: $0.id, name: Self.name(of: $0)) }
    }

    func load() async {
        if phase != .ready { phase = .loading }
        await fetch(showLoading: phase != .ready)
    }

    func refresh() async {
        await fetch(showLoading: false)
    }

    private func fetch(showLoading: Bool) async {
        matches.stop()
        let read = UUID()
        readID = read
        occurrence = nil
        if showLoading { phase = .loading }
        do {
            guard isCurrent(read) else { return }
            let detail: BookingDetailResponse = try await client.request(
                SchedulingEndpoints.getBooking(owner: owner, id: bookingId, fresh: true)
            )
            guard isCurrent(read) else { return }
            guard detail.booking.id == bookingId else { throw URLError(.badServerResponse) }
            let selected = RosterSession(detail.booking)

            var total = 1
            var bookings = [detail.booking]
            var entries: [WaitlistEntryDTO] = []
            if let id = detail.booking.eventTypeId {
                (total, entries) = try await seatsAndRequests(eventId: id, selected: selected, read: read)
                if let start = detail.booking.startAt {
                    let sameClass: BookingsResponse = try await client.request(
                        SchedulingEndpoints.getBookings(owner: owner, eventTypeId: id, from: start, to: start)
                    )
                    bookings = sameClass.bookings
                }
            }

            guard isCurrent(read) else { return }
            eventTypeId = detail.booking.eventTypeId
            startUTC = detail.booking.startAt
            occurrence = selected
            classBookings = bookings
            seated = Self.buildSeated(bookings)
            confirmedCount = seated.filter { $0.statusRaw == "confirmed" }.count
            pendingCount = seated.filter { $0.statusRaw == "pending" }.count
            waitlist = Self.buildWaitlist(entries)
            seatTotal = max(total, filled)

            phase = (seated.isEmpty && waitlist.isEmpty) ? .empty : .ready
        } catch let error as SchedulingError {
            guard isCurrent(read) else { return }
            phase = .error(message: error.userMessage ?? "Couldn't load the roster")
        } catch {
            guard isCurrent(read) else { return }
            phase = .error(message: "Couldn't load the roster")
        }
    }

    private func isCurrent(_ read: UUID) -> Bool {
        read == readID && session == AuthManager.shared.requestSessionGeneration && !Task.isCancelled
    }

    private func seatsAndRequests(eventId: String, selected: RosterSession?, read: UUID) async throws -> (Int, [WaitlistEntryDTO]) {
        let event: EventTypeDetailResponse = try await client.request(
            SchedulingEndpoints.getEventType(owner: owner, id: eventId)
        )
        guard isCurrent(read), event.eventType.id == eventId else { throw URLError(.badServerResponse) }
        let result: WaitlistResponse = try await client.request(
            SchedulingEndpoints.getWaitlist(owner: owner, eventTypeId: eventId)
        )
        guard isCurrent(read) else { throw CancellationError() }
        let entries = result.waitlist.filter { entry in
            entry.status == "waiting" && entry.eventTypeId == eventId && (selected?.fits(entry) ?? true)
        }
        return (event.eventType.seatCap ?? 1, entries)
    }

    private static func name(of booking: BookingDTO) -> String {
        booking.inviteeName ?? booking.inviteeEmail ?? "Guest"
    }

    /// Who holds a seat, in the order they booked.
    private static func buildSeated(_ bookings: [BookingDTO]) -> [RosterPerson] {
        let tz = SchedulingTime.deviceTimeZoneIdentifier
        return bookings
            .filter { $0.status == "confirmed" || $0.status == "pending" }
            .sorted { ($0.createdAt ?? "") < ($1.createdAt ?? "") }
            .map { booking in
                RosterPerson(
                    id: booking.id,
                    name: name(of: booking),
                    meta: BookingsExtrasFormatting.shortDay(utcISO: booking.createdAt, tz: tz).map { "joined \($0)" },
                    statusRaw: booking.status
                )
            }
    }

    private static func buildWaitlist(_ entries: [WaitlistEntryDTO]) -> [RosterPerson] {
        let tz = SchedulingTime.deviceTimeZoneIdentifier
        return entries.enumerated().map { index, entry in
            var meta = "#\(index + 1)"
            if let joined = BookingsExtrasFormatting.shortDay(utcISO: entry.createdAt, tz: tz) {
                meta += " · joined \(joined)"
            }
            return RosterPerson(
                id: entry.id,
                name: entry.inviteeName ?? entry.inviteeEmail ?? "Guest",
                meta: meta,
                statusRaw: "waitlisted",
                request: entry.hasRecipient ? entry : nil
            )
        }
    }

    func findMatch() async {
        guard canReviewOpening, let occurrence, notice == nil else { return }
        let read = readID
        let result = await matches.find(
            waitlist,
            owner: owner,
            eventID: occurrence.eventTypeId,
            occurrence: occurrence,
            client: client
        ) {
            self.readID == read && self.canReviewOpening && self.notice == nil && self.occurrence == occurrence
        }
        if let result, readID == read { reviewOpening(for: result.person, preview: result.review) }
    }

    func reviewOpening(for person: RosterPerson, preview: WaitlistNotice.Review? = nil) {
        guard notice == nil, !matches.finding, canReviewOpening, let occurrence, waitlist.contains(person),
              let request = person.request else { return }
        matches.stop()
        let read = readID
        notice = WaitlistNotice(
            owner: owner,
            eventTypeId: occurrence.eventTypeId,
            request: request,
            recipient: person.name,
            client: client,
            occurrence: occurrence,
            preview: preview,
            isSelected: { [weak self] notice in
                guard let self else { return false }
                return self.notice === notice && readID == read && self.occurrence == occurrence && !isFull
            },
            refresh: { [weak self] in await self?.refresh() }
        )
    }

    func adjustCapacity(by delta: Int) async {
        guard let eventTypeId else { return }
        let newCap = max(filled, max(1, seatTotal + delta))
        guard newCap != seatTotal else { return }
        matches.stop()
        let previous = seatTotal
        seatTotal = newCap // optimistic
        actionError = nil
        do {
            let _: EventTypeResponse = try await client.request(
                SchedulingEndpoints.updateEventType(owner: owner, id: eventTypeId, UpdateEventTypeRequest(seatCap: newCap))
            )
        } catch {
            seatTotal = previous // revert
            actionError = "Couldn't update capacity — try again"
        }
    }

    func openShareLink() {
        push(.bookingPageManagement(owner: owner))
    }

    func openAddAttendee() {
        push(.manualBooking(owner: owner))
    }
}
