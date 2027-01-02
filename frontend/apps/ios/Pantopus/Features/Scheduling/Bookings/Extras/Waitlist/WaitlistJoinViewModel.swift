//  WaitlistJoinViewModel.swift
//  Pantopus

import Foundation
import Observation

/// Edit wall-clock numbers independently of the device's clock. A skipped or repeated
/// local time must be changed by the customer, never rounded to a different opening.
struct WaitlistWindow {
    static let clock: Calendar = {
        var clock = Calendar(identifier: .gregorian)
        clock.timeZone = .gmt
        return clock
    }()

    let zone: TimeZone
    let minimumMinutes: Int
    var day: Date
    var start: Date
    var finish: Date

    init(date: Date, zone: TimeZone, minimumMinutes: Int) {
        self.zone = zone
        self.minimumMinutes = minimumMinutes
        let local = date.addingTimeInterval(TimeInterval(zone.secondsFromGMT(for: date)))
        let midnight = Self.clock.startOfDay(for: local)
        day = midnight
        start = midnight
        finish = midnight.addingTimeInterval(18 * 3600)
    }

    struct Bounds {
        let from: Date
        let to: Date

        func label(zone: TimeZone) -> String {
            let formatter = DateFormatter()
            formatter.timeZone = zone
            formatter.setLocalizedDateFormatFromTemplate("EEE MMM d y jm z")
            let first = formatter.string(from: from)
            formatter.setLocalizedDateFormatFromTemplate("jm z")
            return "\(first), done by \(formatter.string(from: to))"
        }
    }

    enum Check {
        case invalid(String)
        case valid(Bounds)
    }

    func check(at now: Date) -> Check {
        guard let from = instant(start), let to = instant(finish) else {
            return .invalid("A time is missing or happens twice when clocks change. Choose a different time.")
        }
        guard to > now else { return .invalid("Choose a day and finish time in the future.") }
        guard minimumMinutes > 0, to.timeIntervalSince(max(now, from)) >= TimeInterval(minimumMinutes) * 60 else {
            return .invalid("Allow at least \(EventTypeFormat.duration(minimumMinutes)) for the whole visit.")
        }
        return .valid(Bounds(from: from, to: to))
    }

    private func instant(_ time: Date) -> Date? {
        let clock = Self.clock
        let minutes = clock.component(.hour, from: time) * 60 + clock.component(.minute, from: time)
        let local = clock.startOfDay(for: day).addingTimeInterval(TimeInterval(minutes * 60))
        let matches = Set([-86400.0, 86400.0].compactMap { delta -> Date? in
            let offset = zone.secondsFromGMT(for: local.addingTimeInterval(delta))
            let instant = local.addingTimeInterval(-TimeInterval(offset))
            return zone.secondsFromGMT(for: instant) == offset ? instant : nil
        })
        return matches.count == 1 ? matches.first : nil
    }
}

/// Keep a receipt for each chosen day while its picker is open. The same login
/// can revisit it after Done or a lost reply, without retaining contact details.
@Observable
@MainActor
final class WaitlistRequests {
    struct Day: Hashable {
        let session: Int
        let accountID: String?
        let serviceID: String?
        let providerID: String?
        let minutes: Int
        let zone: TimeZone
        let date: Date
    }

    enum Result {
        case received(String)
        case uncertain
    }

    var results: [Day: Result] = [:]
}

@Observable
@MainActor
final class WaitlistJoinViewModel: Identifiable {
    let slug: String
    let eventTypeSlug: String
    private let expectedEventTypeID: String?
    private let termsRevision: String?
    /// What the service says of itself. The server still decides for each person when they join.
    private let takesProvider: Bool
    let provider: BookingHostDTO?
    let service: String
    let business: String
    let price: String
    let initialEmail: String
    private let client: SchedulingClient
    private let auth: AuthManager
    private let session: Int
    private let accountID: String?

    var window: WaitlistWindow {
        didSet { edited() }
    }

    var name = "" {
        didSet { edited() }
    }

    var email: String {
        didSet { edited() }
    }

    // Keep only the random key for this consent. Editing the request requires fresh consent.
    private var requestID: UUID?
    var acceptsNotice = false {
        didSet { if !acceptsNotice { requestID = nil } }
    }

    private(set) var isJoining = false
    private let requests: WaitlistRequests
    private(set) var alreadyJoined = false
    private(set) var accountChanged = false
    private(set) var requestChanged = false
    private(set) var serviceChanged = false
    private(set) var errorMessage: String?

    init(
        slug: String,
        eventTypeSlug: String,
        expectedEventTypeID: String? = nil,
        termsRevision: String? = nil,
        takesProvider: Bool = false,
        provider: BookingHostDTO? = nil,
        requests: WaitlistRequests = WaitlistRequests(),
        service: String,
        business: String,
        price: String,
        window: WaitlistWindow,
        client: SchedulingClient,
        auth: AuthManager = .shared
    ) {
        self.slug = slug
        self.eventTypeSlug = eventTypeSlug
        self.expectedEventTypeID = expectedEventTypeID
        self.termsRevision = termsRevision
        self.takesProvider = takesProvider
        self.provider = provider
        self.requests = requests
        self.service = service
        self.business = business
        self.price = price
        self.window = window
        self.client = client
        self.auth = auth
        session = auth.requestSessionGeneration
        if case let .signedIn(user) = auth.state {
            accountID = user.id
            initialEmail = user.email.trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            accountID = nil
            initialEmail = ""
        }
        email = initialEmail
    }

    private func edited() {
        acceptsNotice = false
        errorMessage = nil
    }

    var usesAccount: Bool {
        accountID != nil
    }

    var showsResult: Bool {
        requests.results[day] != nil || alreadyJoined || accountChanged || requestChanged || serviceChanged
    }

    var currentSession: Bool {
        guard session == auth.requestSessionGeneration else { return false }
        switch auth.state {
        case let .signedIn(user):
            return accountID == user.id && !user.id.isEmpty && auth.accessToken?.isEmpty == false
                && user.email.trimmingCharacters(in: .whitespacesAndNewlines) == initialEmail
        case .signedOut:
            return !usesAccount && auth.accessToken == nil
        case .unknown, .resumable:
            return false
        }
    }

    private var day: WaitlistRequests.Day {
        .init(
            session: session,
            accountID: accountID,
            serviceID: expectedEventTypeID,
            providerID: provider?.id,
            minutes: window.minimumMinutes,
            zone: window.zone,
            date: WaitlistWindow.clock.startOfDay(for: window.day)
        )
    }

    var joinedWindow: String? {
        guard case let .received(label) = requests.results[day] else { return nil }
        return label
    }

    var didJoin: Bool {
        joinedWindow != nil
    }

    private var address: String {
        email.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var validEmail: Bool {
        guard address.utf8.count <= 320, !address.contains(".."),
              address.prefix(while: { $0 != "@" }).utf8.count <= 64 else { return false }
        let pattern = #"^[\p{L}\p{N}!#$%&'*+/=?^_{}|~-](?:[\p{L}\p{N}!#$%&'*+/=?^_{}|~.-]*[\p{L}\p{N}!#$%&'*+/=?^_{}|~-])?@"#
            + #"(?:[\p{L}0-9](?:[\p{L}0-9-]{0,61}[\p{L}0-9])?\.)+[\p{L}]{2,63}$"#
        return address.range(of: pattern, options: .regularExpression) != nil
    }

    var joinTitle: String {
        provider.map { "Join the waitlist with \($0.name)" } ?? "Join the waitlist"
    }

    var visit: String {
        guard let provider else { return service }
        return "\(service) · Only \(provider.name) · \(window.minimumMinutes) min"
    }

    var consent: String {
        guard let provider else { return "Share my details with \(business) for an opening notice in Pantopus or by email." }
        return "Notify me in Pantopus only for a full-price \(window.minimumMinutes)-minute visit with \(provider.name). "
            + "I’ll decide whether to book."
    }

    var canJoin: Bool {
        guard currentSession, !isJoining, !showsResult, acceptsNotice,
              case .valid = window.check(at: Date()) else { return false }
        if provider != nil { return usesAccount && takesProvider }
        guard !usesAccount || address == initialEmail, name.count <= 200, validEmail else { return false }
        return true
    }

    func join() async {
        guard LaunchFeatures.publicScheduling, canJoin, case let .valid(bounds) = window.check(at: Date()) else { return }
        let chosenDay = day
        isJoining = true
        defer {
            isJoining = false
            // A booking link can open above Waiting. The request may have been saved even if its reply was lost.
            if usesAccount, currentSession {
                NotificationCenter.default.post(name: .bookingsChanged, object: nil)
            }
        }
        errorMessage = nil
        let attempt = requestID ?? UUID()
        requestID = attempt
        do {
            let endpoint = try endpoint(for: bounds, attempt: attempt)
            let reply: WaitlistJoinResponse = try await client.request(endpoint)
            guard currentSession else { return }
            guard requestID == attempt, reply.waitlist.status == "waiting",
                  !reply.waitlist.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                requests.results[chosenDay] = .uncertain
                return
            }
            requests.results[chosenDay] = .received(bounds.label(zone: window.zone))
        } catch {
            guard currentSession else { return }
            guard requestID == attempt else {
                requests.results[chosenDay] = .uncertain
                return
            }
            handleFailure(error as? SchedulingError, for: chosenDay)
        }
    }

    private func endpoint(for bounds: WaitlistWindow.Bounds, attempt: UUID) throws -> Endpoint {
        let check: @MainActor @Sendable () throws -> Void = { [weak self] in
            guard let self, currentSession, LaunchFeatures.publicScheduling, isJoining,
                  acceptsNotice, requestID == attempt,
                  !Task.isCancelled else { throw CancellationError() }
        }
        if let provider {
            guard takesProvider, let accountID, let expectedEventTypeID, let termsRevision else { throw CancellationError() }
            let request = ProviderWaitlistRequest(
                actorID: accountID,
                serviceID: expectedEventTypeID,
                providerID: provider.id,
                minutes: window.minimumMinutes,
                revision: termsRevision,
                from: bounds.from.formatted(.iso8601),
                to: bounds.to.formatted(.iso8601),
                requestID: attempt.uuidString.lowercased()
            )
            return SchedulingPublicEndpoints.joinProviderWaitlist(
                slug: slug, eventTypeSlug: eventTypeSlug, request, dispatchGuard: check
            )
        }
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        var request = WaitlistJoinRequest(
            email: address,
            name: trimmedName.isEmpty ? nil : trimmedName,
            desiredFrom: bounds.from.formatted(.iso8601),
            desiredTo: bounds.to.formatted(.iso8601)
        )
        request.clientRequestID = attempt.uuidString.lowercased()
        request.expectedEventTypeID = expectedEventTypeID
        request.termsRevision = termsRevision
        return SchedulingPublicEndpoints.joinWaitlist(
            slug: slug, eventTypeSlug: eventTypeSlug, request, signedIn: usesAccount, dispatchGuard: check
        )
    }

    private func handleFailure(_ error: SchedulingError?, for chosenDay: WaitlistRequests.Day) {
        switch error {
        case .conflict("ALREADY_ON_WAITLIST", _):
            alreadyJoined = true
        case .conflict("WAITLIST_SERVICE_CHANGED", _):
            serviceChanged = true
        case .conflict("WAITLIST_REQUEST_CHANGED", _):
            requestChanged = true
        case .conflict("WAITLIST_ACCOUNT_CHANGED", _):
            accountChanged = true
        case .server(503, "AUTH_UNAVAILABLE", _):
            // This exact refusal occurs before insertion. Only a new tap may retry.
            errorMessage = "We couldn’t check your sign-in. Your request wasn’t saved. Please try again in a moment."
        case let .unknown("PER_BOOKER_CAP_REACHED", message):
            // They already have every booking this service allows them: nothing was saved, and no other time helps.
            errorMessage = message ?? "You already have as many bookings as this service allows at a time. See them in My bookings."
        case let .unknown("UNABLE_TO_BOOK", message):
            // Refused before anything is saved, in the server's own words.
            errorMessage = message ?? "You can't book with this business."
        case .validation, .notFound, .forbidden, .unknown("INVALID_WAITLIST_WINDOW", _), .unknown("PAGE_PAUSED", _):
            errorMessage = error?.userMessage ?? "Couldn’t join this waitlist. Check your details."
        default:
            requests.results[chosenDay] = .uncertain
        }
    }
}

extension PublicEventTypeView {
    /// A pay-at-visit service reports zero due now. Only its full price belongs on a waitlist request.
    var waitlistPrice: String? {
        if let priceText, !priceText.isEmpty { return priceText }
        guard let cents = priceCents, cents >= 0, cents > 0 || payText == nil, let currency, !currency.isEmpty else { return nil }
        return EventTypeFormat.price(cents: cents, currency: currency)
    }

    func waitlistMinutes(provider: BookingHostDTO?, roster: [BookingHostDTO]) -> Int? {
        guard let provider else {
            return (durations ?? [defaultDuration].compactMap { $0 }).filter { $0 > 0 }.min()
        }
        guard waitlistWithProvider == true, UUID(uuidString: provider.id) != nil,
              roster.filter({ $0.id == provider.id }).count == 1,
              !provider.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              priceText?.isEmpty == false, termsRevision?.isEmpty == false,
              let minutes = defaultDuration ?? durations?.first, (5...1440).contains(minutes),
              offers(minutes: minutes) else { return nil }
        return minutes
    }
}
