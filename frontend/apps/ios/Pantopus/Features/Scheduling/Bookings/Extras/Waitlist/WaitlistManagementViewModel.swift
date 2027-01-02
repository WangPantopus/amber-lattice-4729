//
//  WaitlistManagementViewModel.swift
//  Pantopus
//
//  Stream I9 — E13 Waitlist (host management surface). Lists the event type's
//  waitlist (`GET /event-types/:id/waitlist`) over a capacity header (seats from
//  the event type's `seat_cap`) and lets the host review an opening before notifying someone
//  (`POST /waitlist/:id/promote` — which notifies the invitee a spot opened).
//

import Observation
import SwiftUI

@Observable
@MainActor
final class WaitlistManagementViewModel {
    enum Phase: Equatable {
        case loading
        case ready
        case empty
        case error(message: String)
    }

    let owner: SchedulingOwner
    let eventTypeId: String
    let push: @MainActor (SchedulingRoute) -> Void

    private(set) var phase: Phase = .loading
    private(set) var seatTotal = 0
    private(set) var entries: [RosterPerson] = []
    var notice: WaitlistNotice?
    let matches = WaitlistMatches()
    private var readID = UUID()
    private var reading = false
    private let session = AuthManager.shared.requestSessionGeneration

    private let client: SchedulingClient

    init(
        owner: SchedulingOwner,
        eventTypeId: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.owner = owner
        self.eventTypeId = eventTypeId
        self.push = push
        self.client = client
    }

    var waitingCount: Int {
        entries.count
    }

    func load() async {
        if phase != .ready { phase = .loading }
        await fetch(showLoading: phase != .ready)
    }

    func refresh() async {
        await fetch(showLoading: false)
    }

    var canReview: Bool {
        phase == .ready && !reading && session == AuthManager.shared.requestSessionGeneration
    }

    private func fetch(showLoading: Bool) async {
        matches.stop()
        let read = UUID()
        readID = read
        reading = true
        defer { if readID == read { reading = false } }
        if showLoading { phase = .loading }
        func current() -> Bool {
            read == readID && session == AuthManager.shared.requestSessionGeneration && !Task.isCancelled
        }
        do {
            guard current() else { return }
            let eventType: EventTypeDetailResponse = try await client.request(
                SchedulingEndpoints.getEventType(owner: owner, id: eventTypeId)
            )
            guard current() else { return }
            guard eventType.eventType.id == eventTypeId else { throw URLError(.badServerResponse) }
            let waitlistResponse: WaitlistResponse = try await client.request(
                SchedulingEndpoints.getWaitlist(owner: owner, eventTypeId: eventTypeId)
            )

            guard current() else { return }
            seatTotal = max(eventType.eventType.seatCap ?? 1, 1)
            let waiting = waitlistResponse.waitlist.filter { ($0.status ?? "waiting") == "waiting" }
            entries = Self.build(waiting, eventID: eventTypeId)
            phase = entries.isEmpty ? .empty : .ready
        } catch let error as SchedulingError {
            guard current() else { return }
            phase = .error(message: error.userMessage ?? "Couldn't load the waitlist")
        } catch {
            guard current() else { return }
            phase = .error(message: "Couldn't load the waitlist")
        }
    }

    private static func build(_ entries: [WaitlistEntryDTO], eventID: String) -> [RosterPerson] {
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
                statusRaw: nil,
                request: entry.eventTypeId == eventID && entry.hasRecipient ? entry : nil
            )
        }
    }

    func findMatch() async {
        guard canReview, notice == nil else { return }
        let read = readID
        let result = await matches.find(entries, owner: owner, eventID: eventTypeId, client: client) {
            self.readID == read && self.canReview && self.notice == nil
        }
        if let result, readID == read { reviewOpening(for: result.person, preview: result.review) }
    }

    func reviewOpening(for person: RosterPerson, preview: WaitlistNotice.Review? = nil) {
        guard canReview, !matches.finding, notice == nil, entries.contains(person), let request = person.request else { return }
        let read = readID
        matches.stop()
        notice = WaitlistNotice(
            owner: owner,
            eventTypeId: eventTypeId,
            request: request,
            recipient: person.name,
            client: client,
            preview: preview,
            isSelected: { [weak self] notice in
                guard let self else { return false }
                return self.notice === notice && readID == read && canReview
            },
            refresh: { [weak self] in await self?.refresh() }
        )
    }
}

extension WaitlistEntryDTO {
    /// A viewer without permission receives a redacted queue.
    var hasRecipient: Bool {
        status == "waiting" && [inviteeUserId, inviteeEmail].contains { value in
            value?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
        }
    }
}

/// The server orders by join time and then ID. A match only opens a review, never a send.
@MainActor
@Observable
final class WaitlistMatches {
    typealias Match = (person: RosterPerson, review: WaitlistNotice.Review)
    private var attempt = UUID()
    private(set) var finding = false
    private(set) var checked = 0
    private(set) var exhausted = false
    private(set) var failure: String?

    func stop() {
        attempt = UUID()
        finding = false
        checked = 0
        exhausted = false
        failure = nil
    }

    func find(
        _ entries: [RosterPerson],
        owner: SchedulingOwner,
        eventID: String,
        occurrence: RosterSession? = nil,
        client: SchedulingClient,
        current: @escaping @MainActor @Sendable () -> Bool
    ) async -> Match? {
        guard !finding, current(), !Task.isCancelled else { return nil }
        let candidates = entries.filter(\.canMatch)
        let start = checked < candidates.count ? checked : 0
        stop()
        let run = attempt
        finding = true
        defer { if run == attempt { finding = false } }
        let valid: @MainActor @Sendable () -> Bool = { self.attempt == run && current() && !Task.isCancelled }
        do {
            if let occurrence {
                let detail: BookingDetailResponse = try await client.request(
                    SchedulingEndpoints.getBooking(owner: owner, id: occurrence.bookingId, fresh: true)
                )
                guard valid() else { return nil }
                guard RosterSession(detail.booking) == occurrence else {
                    failure = "This class changed. Refresh the roster. No notice was sent."
                    return nil
                }
            }
            let batch = candidates.dropFirst(start).prefix(5)
            for person in batch {
                guard valid(), let entryID = person.request?.id else { return nil }
                do {
                    let review = try await WaitlistNotice.lookup(
                        owner: owner,
                        eventID: eventID,
                        entryID: entryID,
                        occurrence: occurrence,
                        client: client,
                        valid: valid
                    )
                    return (person, review)
                } catch SchedulingError.conflict("NO_OPENING", _), SchedulingError.conflict("WAITLIST_UNAVAILABLE", _) {
                    continue
                }
            }
            guard valid() else { return nil }
            checked = start + batch.count
            exhausted = checked == candidates.count
        } catch {
            if valid() { failure = "Couldn’t check this opening. No notice was sent." }
        }
        return nil
    }
}

/// One person's notice, shared by the service waitlist and the class roster.
@Observable
@MainActor
final class WaitlistNotice: Identifiable {
    struct Review {
        let response: WaitlistOpeningResponse
        let when: String
        let duration: String
        let start: Date

        init?(_ response: WaitlistOpeningResponse, eventTypeId: String, occurrence: RosterSession? = nil) {
            let opening = response.opening
            if opening.requestedHostId != nil || response.requestedHostName != nil {
                guard opening.assignmentMode == "round_robin",
                      let choice = opening.requestedHostId, UUID(uuidString: choice) != nil,
                      let name = response.requestedHostName, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                else { return nil }
            }
            guard opening.eventTypeId == eventTypeId, opening.currency == "USD", opening.priceCents >= 0,
                  !opening.serviceName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let zone = TimeZone(identifier: opening.timezone),
                  let start = SchedulingTime.parseUTC(opening.startAt), start > Date(),
                  let end = SchedulingTime.parseUTC(opening.endAt), end > start,
                  let minutes = Int(exactly: end.timeIntervalSince(start) / 60)
            else { return nil }
            if let occurrence {
                guard opening.assignmentMode == nil || opening.assignmentMode == "group",
                      occurrence.eventTypeId == eventTypeId, start == occurrence.start, end == occurrence.end
                else { return nil }
            }
            let interval = DateIntervalFormatter()
            interval.timeZone = zone
            interval.dateStyle = .medium
            interval.timeStyle = .short
            when = interval.string(from: start, to: end)
            duration = EventTypeFormat.duration(minutes)
            self.start = start
            self.response = response
        }
    }

    let owner: SchedulingOwner
    let recipient: String
    private let eventTypeId: String
    private let request: WaitlistEntryDTO
    private let client: SchedulingClient
    private let refresh: @MainActor () async -> Void
    private let occurrence: RosterSession?
    private let isSelected: @MainActor (WaitlistNotice) -> Bool
    private var dismissed = false
    private let session = AuthManager.shared.requestSessionGeneration
    private var checking = false
    private(set) var review: Review?
    private(set) var canRecheck = false
    private(set) var sending = false
    private(set) var sent = false
    private(set) var failure: String?

    init(
        owner: SchedulingOwner,
        eventTypeId: String,
        request: WaitlistEntryDTO,
        recipient: String,
        client: SchedulingClient,
        occurrence: RosterSession? = nil,
        preview: Review? = nil,
        isSelected: @escaping @MainActor (WaitlistNotice) -> Bool = { _ in true },
        refresh: @escaping @MainActor () async -> Void
    ) {
        self.owner = owner
        self.eventTypeId = eventTypeId
        self.request = request
        self.recipient = recipient
        self.client = client
        self.refresh = refresh
        self.occurrence = occurrence
        review = preview
        self.isSelected = isSelected
    }

    var current: Bool {
        !dismissed && session == AuthManager.shared.requestSessionGeneration &&
            (sent || (failure != nil && !canRecheck) || isSelected(self))
    }

    func dismissReview() {
        dismissed = true
    }

    static func lookup(
        owner: SchedulingOwner,
        eventID: String,
        entryID: String,
        occurrence: RosterSession? = nil,
        client: SchedulingClient,
        valid: @escaping @MainActor @Sendable () -> Bool
    ) async throws -> Review {
        let response: WaitlistOpeningResponse = try await client.request(
            SchedulingEndpoints.waitlistOpening(owner: owner, entryId: entryID, interval: occurrence?.interval) {
                guard valid() else { throw CancellationError() }
            }
        )
        guard valid() else { throw CancellationError() }
        guard let review = Review(response, eventTypeId: eventID, occurrence: occurrence) else { throw URLError(.badServerResponse) }
        return review
    }

    func check() async {
        guard current, !checking, review == nil, failure == nil || canRecheck, !Task.isCancelled else { return }
        checking = true
        defer { checking = false }
        canRecheck = false
        failure = nil
        do {
            let found = try await Self.lookup(
                owner: owner,
                eventID: eventTypeId,
                entryID: request.id,
                occurrence: occurrence,
                client: client
            ) { [weak self] in self?.current == true && !Task.isCancelled }
            guard current, !Task.isCancelled else { return }
            review = found
        } catch {
            guard current, !Task.isCancelled else { return }
            let reason = Self.reason(for: error)
            canRecheck = reason == nil
            failure = reason ?? "Couldn’t check for an opening. Nothing was sent."
        }
    }

    func send() async {
        guard let review, current, !sending, !sent, failure == nil, !Task.isCancelled else { return }
        guard review.start > Date() else {
            failure = "This time has passed. Check for another opening."
            return
        }
        sending = true
        defer { sending = false }
        // A withdrawn request, a different recipient or a changed time window needs a new review.
        let latest: WaitlistResponse? = try? await client.request(
            SchedulingEndpoints.getWaitlist(owner: owner, eventTypeId: eventTypeId)
        )
        guard current, !Task.isCancelled else { return }
        guard latest?.waitlist.filter({ $0.id == request.id }) == [request], review.start > Date() else {
            failure = "We couldn’t verify this request. Check the waitlist again. Nothing was sent."
            await refresh()
            return
        }
        if let occurrence {
            // The operator opened the roster from one booking. It may since have moved to another class.
            let detail: BookingDetailResponse? = try? await client.request(
                SchedulingEndpoints.getBooking(owner: owner, id: occurrence.bookingId, fresh: true)
            )
            guard current, !Task.isCancelled else { return }
            guard let detail, RosterSession(detail.booking) == occurrence, review.start > Date() else {
                failure = "We couldn’t verify this class. Check the roster again. Nothing was sent."
                await refresh()
                return
            }
        }
        let unknown = "We couldn’t confirm the notice. Check the waitlist before trying again."
        do {
            let receipt: SchedulingOkResponse = try await client.request(
                SchedulingEndpoints.promoteWaitlist(owner: owner, entryId: request.id, reviewed: review.response) { [weak self] in
                    guard let self, current, sending, !Task.isCancelled, review.start > Date() else { throw CancellationError() }
                }
            )
            guard current else { return }
            sent = receipt.ok
            if !sent { failure = unknown }
        } catch {
            guard current else { return }
            failure = Self.reason(for: error) ?? unknown
        }
        await refresh()
    }

    private static func reason(for error: any Error) -> String? {
        guard let error = error as? SchedulingError else { return nil }
        switch error {
        case .unauthorized, .forbidden:
            return "You can’t send a notice from this waitlist."
        case .notFound:
            return "This waitlist request is unavailable."
        default:
            switch error.code {
            case "NO_OPENING": return "No opening fits this request right now. Nothing was sent."
            case "WAITLIST_UNAVAILABLE", "BAD_OPENING": return "The request or opening changed. Check the waitlist again."
            default: return nil
            }
        }
    }
}
