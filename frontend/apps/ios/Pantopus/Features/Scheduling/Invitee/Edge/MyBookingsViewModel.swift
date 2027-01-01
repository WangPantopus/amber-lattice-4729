//
//  MyBookingsViewModel.swift
//  Pantopus
//
//  D11 My Bookings — customer (Stream I7). Reads `GET /api/scheduling/my-bookings`
//  (the signed-in user's bookings across all owners), dedupes by booking id,
//  splits into Upcoming / Past around now, and groups each segment into the
//  design's time buckets. The endpoint returns lean booking rows (no joined
//  event-type / host names or manage token), so rows render the owner pillar,
//  the local time, and the status honestly. Tokens only.
//

import SwiftUI

/// A titled group of bookings under one overline.
struct BookingGroup: Identifiable, Equatable {
    let id: String
    let title: String
    var attention: Bool = false
    let bookings: [BookingDTO]
}

@Observable
@MainActor
final class MyBookingsViewModel {
    enum Segment: Equatable { case upcoming, waiting, past }

    enum State: Equatable {
        case loading
        case loaded
        case empty
        case error(message: String)
    }

    private let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient
    let paymentScreen = BookingPaymentScreen()

    private(set) var state: State = .loading
    /// It or its bill waits to be paid: above both lists, wherever the visit is.
    private(set) var toPay: [BookingDTO] = []
    private var paymentSession: Int?
    /// A business suggested another time: answered before anything else is looked at.
    private(set) var newTimes: [BookingDTO] = []
    /// The one that was tapped in "Needs you": first, before the others.
    @ObservationIgnored private var newTimeFirst: String?
    /// The answer on its way: the booking, and whether it is a yes.
    private(set) var answeringNewTime: (id: String, accept: Bool)?
    /// When a suggestion was answered: a second tap must not answer the next one.
    @ObservationIgnored private var answeredAt = Date.distantPast
    private(set) var upcomingGroups: [BookingGroup] = []
    private(set) var pastGroups: [BookingGroup] = []
    let waitlist: CustomerWaitlist
    var segment: Segment = .upcoming {
        didSet {
            // The other list closes the booking open beside it, unless it has it too. One cancelled or moved while it is
            // open stays.
            if let shown = opened, !isListed(shown.id) { opened = nil }
        }
    }

    var toastMessage: String?
    /// Sessions bought ahead and not used up, over every package; 0 until read, and where they can't be.
    private(set) var sessionsLeft = 0
    /// The row being opened.
    private(set) var openingId: String?
    private var didLoad = false
    /// The last answer, as the server sent it.
    private var listed: [BookingDTO] = []
    /// Counts the reads: only the latest is shown.
    private var reads = 0

    init(
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.push = push
        self.client = client
        waitlist = CustomerWaitlist(client: client)
    }

    func load() async {
        guard !didLoad else {
            await reread()
            return
        }
        didLoad = true
        await fetch()
        // Its page was put away while it read: the next one reads, with no error there wasn't.
        if Task.isCancelled, case .error = state { (didLoad, state) = (false, .loading) }
    }

    /// Back from a booking that may have been made, moved, cancelled or paid for.
    func reread() async {
        if segment == .waiting, let account = CustomerWaitlist.current {
            await waitlist.load(for: account)
        }
        guard didLoad, state != .loading else { return }
        await fetch(quietly: true)
    }

    func refresh() async {
        await fetch()
    }

    /// `GET /api/scheduling/my-packages`, for the hub's "Session packages" row.
    func loadPackages() async {
        guard SchedulingFeatureFlags.paidEnabled,
              let answer: MyPackagesResponse = try? await client.request(SchedulingEndpoints.getMyPackages()) else { return }
        sessionsLeft = answer.credits.filter { $0.usable != false }.reduce(0) { $0 + max($1.remainingSessions ?? 0, 0) }
    }

    /// "Book again" opens the booking page. The row only carries its slug
    /// while the page is live, and the view hides the button without one.
    func bookAgain(_ booking: BookingDTO) {
        guard let slug = booking.pageSlug, !slug.isEmpty else { return }
        push(.inviteeLanding(slug: slug))
    }

    /// The booking open beside the list on a big screen (`ListBesideDetail`).
    struct OpenedBooking: Hashable {
        let id: String
        /// Its manage token, asked for when its row was tapped.
        let token: String
        /// Goes up when something done from its row changed it, so the open booking is read again.
        var changes = 0
    }

    /// Nil while none is open beside the list.
    var opened: OpenedBooking?
    /// Set by the screen while a booking opens beside the list (a big screen) instead of being pushed.
    @ObservationIgnored var opensBeside = false

    /// Opens the booking in the manage screen. The list has no manage token,
    /// so it is asked for when a row is tapped, one row at a time.
    func rowTapped(_ booking: BookingDTO) async {
        guard openingId == nil else { return }
        let session = AuthManager.shared.requestSessionGeneration
        openingId = booking.id
        defer { openingId = nil }
        do {
            let answer: MyBookingManageResponse = try await client.request(ServiceBookingEndpoints.manageMine(bookingId: booking.id))
            guard session == AuthManager.shared.requestSessionGeneration, segment != .waiting else { return }
            if !opensBeside {
                push(.inviteeManageBooking(token: answer.manageToken))
            } else if isListed(booking.id) {
                // Not beside the other list, picked meanwhile.
                opened = OpenedBooking(id: booking.id, token: answer.manageToken)
            }
        } catch let error as SchedulingError {
            toastMessage = error.userMessage ?? "Couldn't open this booking. Try again."
        } catch {
            toastMessage = "Couldn't open this booking. Try again."
        }
    }

    /// Pushes `route` onto the tab's stack: what the booking open beside the list opens goes over both.
    func open(_ route: SchedulingRoute) {
        push(route)
    }

    /// Pays for a booking that was left unpaid, and keeps its time. One at a time.
    func payNow(_ booking: BookingDTO) async {
        guard openingId == nil, let visit = paymentScreen.visit,
              let session = paymentSession, booking.money?.payNow != nil else { return }
        let current: @MainActor @Sendable () -> Bool = { [weak self] in
            guard let self else { return false }
            return !Task.isCancelled && paymentScreen.visit == visit && session == AuthManager.shared.requestSessionGeneration &&
                paymentSession == session && openingId == booking.id && toPay.contains(booking)
        }
        openingId = booking.id
        defer {
            openingId = nil
            // Its card was accepted: it leaves To pay at once, also when the list can't be read again.
            if AcceptedBookingPayments.shared.contains(booking.id), paymentSession == session { apply(listed) }
        }
        do {
            guard current() else { return }
            let mine: MyBookingManageResponse = try await client.request(
                ServiceBookingEndpoints.manageMine(bookingId: booking.id) {
                    guard current() else { throw CancellationError() }
                }
            )
            guard current() else { return }
            let payment = BookingPayment(manageToken: mine.manageToken, client: client, bookingId: booking.id, stillShown: current)
            let outcome = await payment.finish()
            guard payment.current else { return }
            showPayment(outcome, bookingId: booking.id, token: mine.manageToken)
            if opened?.id == booking.id { opened?.changes += 1 }
            await reread()
        } catch {
            guard current() else { return }
            toastMessage = (error as? SchedulingError)?.userMessage ?? "Couldn't start your payment. Try again."
        }
    }

    private func showPayment(_ outcome: BookingPayment.Outcome, bookingId: String, token: String) {
        switch outcome {
        case .paid, .accepted:
            push(.inviteeConfirmed(manageToken: token))
        case .left:
            toastMessage = "This booking is still unpaid."
        case let .closed(message):
            toPay.removeAll { $0.id == bookingId }
            toastMessage = message
        case let .declined(message), let .refused(message), let .tryAgain(message):
            toastMessage = message
        case .settling:
            toastMessage = BookingPayment.settlingWords
        }
    }

    /// "Take Monday" or "Keep Thursday", for the time that is on the screen.
    func answerNewTime(_ booking: BookingDTO, accept: Bool) async {
        guard answeringNewTime == nil, Date().timeIntervalSince(answeredAt) > 0.5, let time = booking.newTime else { return }
        answeringNewTime = (booking.id, accept)
        let answer = BookingNewTimeAnswer(bookingId: booking.id, startAt: time.startAt, accept: accept, line: time.line)
        let outcome = await answer.send()
        toastMessage = outcome.words
        // Answered: its buttons go, also when the list can't be read again.
        if outcome.isDone { newTimes.removeAll { $0.id == booking.id } }
        if opened?.id == booking.id { opened?.changes += 1 }
        await fetch(quietly: true)
        answeringNewTime = nil
        answeredAt = Date()
        // Needs you had it too.
        NotificationCenter.default.post(name: .moneyCardsChanged, object: nil)
    }

    /// Whether the currently-selected segment has any rows.
    var hasContentForSegment: Bool {
        switch segment {
        case .upcoming: !upcomingGroups.isEmpty
        case .waiting: waitlist.hasRequests
        case .past: !pastGroups.isEmpty
        }
    }

    /// False before the first read, once the list has none, or when it couldn't be read: nothing beside it then asks to
    /// pick one.
    var mayHaveRows: Bool {
        if segment == .waiting { return true }
        return switch state {
        case .loading: !(toPay.isEmpty && upcomingGroups.isEmpty && pastGroups.isEmpty)
        case .loaded: hasContentForSegment || !toPay.isEmpty
        case .empty, .error: false
        }
    }

    /// No list and nothing to switch between: before the first booking, or when they couldn't be read.
    var hasOnlyWords: Bool {
        switch state {
        case .empty, .error: true
        case .loading, .loaded: false
        }
    }

    /// The soonest booking that is on; none that waits for a yes, to be paid, or was called off.
    var nextUp: BookingDTO? {
        upcomingGroups.flatMap(\.bookings)
            .filter { [.confirmed, .active].contains(SchedulingPillStatus(backend: $0.status)) }
            .min { (startDate($0) ?? .distantFuture) < (startDate($1) ?? .distantFuture) }
    }

    /// Whether the list on screen has this booking: To pay, then Upcoming's or Past's.
    private func isListed(_ bookingId: String) -> Bool {
        guard segment != .waiting else { return false }
        let groups = segment == .upcoming ? upcomingGroups : pastGroups
        return (toPay + groups.flatMap(\.bookings)).contains { $0.id == bookingId }
    }

    /// `quietly` keeps what is on screen while it reads, and when it can't.
    private func fetch(quietly: Bool = false) async {
        reads += 1
        let read = reads
        let session = AuthManager.shared.requestSessionGeneration
        if !quietly { state = .loading }
        do {
            let response: BookingsResponse = try await client.request(SchedulingEndpoints.getMyBookings())
            guard read == reads, session == AuthManager.shared.requestSessionGeneration else { return }
            paymentSession = session
            apply(response.bookings)
        } catch {
            guard read == reads, !quietly else { return }
            show(error)
        }
    }

    private func show(_ error: any Error) {
        if let error = error as? SchedulingError {
            state = .error(message: error.userMessage ?? "We couldn't load your bookings.")
        } else {
            state = .error(message: "We couldn't load your bookings.")
        }
    }

    private func apply(_ bookings: [BookingDTO]) {
        listed = bookings
        // Dedupe by id (the backend dedupes too; this is defense in depth).
        var seen = Set<String>()
        let unique = bookings.filter { seen.insert($0.id).inserted }

        newTimeFirst = BookingNewTimeWanted.take() ?? newTimeFirst
        newTimes = unique
            .filter { $0.newTime != nil }
            .sorted { one, two in
                let isOneFirst = one.id.lowercased() == newTimeFirst
                if isOneFirst != (two.id.lowercased() == newTimeFirst) { return isOneFirst }
                return (startDate(one) ?? .distantFuture) < (startDate(two) ?? .distantFuture)
            }
        toPay = unique.filter { waitsToBePaid($0) }
        let rest = unique.filter { !waitsToBePaid($0) }
        let now = Date()
        let isPast = { [self] (booking: BookingDTO) in isOver(booking) || startDate(booking).map { $0 < now } ?? false }
        let upcoming = rest
            .filter { !isPast($0) }
            .sorted { (startDate($0) ?? .distantFuture) < (startDate($1) ?? .distantFuture) }
        let past = rest
            .filter(isPast)
            .sorted { (startDate($0) ?? .distantPast) > (startDate($1) ?? .distantPast) }

        upcomingGroups = groupUpcoming(upcoming, now: now)
        pastGroups = groupPast(past, now: now)
        state = (toPay.isEmpty && upcomingGroups.isEmpty && pastGroups.isEmpty) ? .empty : .loaded
    }

    /// One whose card was accepted isn't among them while the server hasn't heard: its own page asks.
    private func waitsToBePaid(_ booking: BookingDTO) -> Bool {
        guard let money = booking.money, money.waitsToBePaid else { return false }
        return money.payNow == nil || !AcceptedBookingPayments.shared.contains(booking.id)
    }
}

#if DEBUG
extension MyBookingsViewModel {
    static func previewLoaded() -> MyBookingsViewModel {
        let viewModel = MyBookingsViewModel(push: { _ in }, client: .shared)
        let json = #"""
        {"bookings":[
          {"id":"b1","owner_type":"user","status":"confirmed",
           "start_at":"2026-06-18T21:00:00Z","invitee_name":"Maya Chen",
           "invitee_timezone":"America/Los_Angeles"},
          {"id":"b2","owner_type":"business","status":"pending",
           "start_at":"2026-06-19T17:00:00Z","invitee_name":"Maya Chen",
           "invitee_timezone":"America/Los_Angeles"},
          {"id":"b3","owner_type":"home","status":"completed",
           "start_at":"2026-06-01T16:00:00Z","invitee_name":"Maya Chen",
           "invitee_timezone":"America/Los_Angeles"}
        ]}
        """#
        if let data = json.data(using: .utf8), let response = try? JSONDecoder().decode(BookingsResponse.self, from: data) {
            viewModel.apply(response.bookings)
        }
        viewModel.didLoad = true
        return viewModel
    }

    static func previewEmpty() -> MyBookingsViewModel {
        let viewModel = MyBookingsViewModel(push: { _ in }, client: .shared)
        viewModel.state = .empty
        viewModel.didLoad = true
        return viewModel
    }
}
#endif

/// Personal waitlist requests have no appointment or manage token. Only a fresh
/// read for this login offers Leave, and a lost reply calls for another read.
@MainActor
@Observable
final class CustomerWaitlist {
    typealias Entry = MyWaitlistResponse.Entry

    struct Account: Hashable {
        let id: String
        let session: Int

        @MainActor func check() throws {
            guard self == CustomerWaitlist.current, NetworkMonitor.shared.isOnline else { throw CancellationError() }
        }
    }

    enum State {
        case loading
        case ready([Entry])
        case check(String)
    }

    static var current: Account? {
        guard LaunchFeatures.publicScheduling, case let .signedIn(user) = AuthManager.shared.state,
              !user.id.isEmpty else { return nil }
        return Account(id: user.id, session: AuthManager.shared.requestSessionGeneration)
    }

    private let client: SchedulingClient
    private(set) var account: Account?
    private(set) var state = State.loading
    private(set) var leaving: String?
    private(set) var left = false
    private var revision = 0

    init(client: SchedulingClient) {
        self.client = client
    }

    var hasRequests: Bool {
        guard account == Self.current, case let .ready(rows) = state else { return false }
        return !rows.isEmpty
    }

    func load(for viewer: Account) async {
        guard viewer == Self.current else { return }
        if account != viewer {
            account = viewer
            leaving = nil
        }
        // A join or refresh during Leave needs one fresh read once the write settles.
        revision += 1
        guard leaving == nil else { return }
        let request = revision
        left = false
        state = .loading
        guard NetworkMonitor.shared.isOnline else { return }
        do {
            let endpoint = SchedulingEndpoints.myWaitlist { try viewer.check() }
            let response: MyWaitlistResponse = try await client.request(endpoint)
            guard request == revision, viewer == Self.current else { return }
            var seen = Set<String>()
            state = .ready(response.waitlist.filter { !$0.id.isEmpty && seen.insert($0.id).inserted })
        } catch {
            guard request == revision, viewer == Self.current else { return }
            state = .check("We couldn’t load your waitlists. Check again when you’re online.")
        }
    }

    func leave(_ entry: Entry, for viewer: Account) async {
        guard viewer == Self.current, account == viewer, NetworkMonitor.shared.isOnline,
              leaving == nil, case let .ready(rows) = state, rows.contains(entry) else { return }
        left = false
        if let end = entry.desiredTo, let deadline = SchedulingTime.parseUTC(end), deadline <= Date() {
            state = .check("That time window ended. Check your waitlists again.")
            return
        }
        leaving = entry.id
        let request = revision
        let result: Result<WaitlistLeaveResponse, Error>
        do {
            let endpoint = SchedulingEndpoints.leaveMyWaitlist(id: entry.id) { try viewer.check() }
            let response: WaitlistLeaveResponse = try await client.request(endpoint)
            result = .success(response)
        } catch {
            result = .failure(error)
        }
        guard viewer == account else { return }
        leaving = nil
        guard viewer == Self.current else { return }
        guard request == revision else { return await load(for: viewer) }
        let uncertain = State.check("We couldn’t confirm whether you left. Check your waitlists again.")
        switch result {
        case let .success(response) where response.waitlist.id == entry.id && response.waitlist.status == "cancelled":
            state = .ready(rows.filter { $0.id != entry.id })
            left = true
        case let .failure(error as SchedulingError):
            switch error {
            case .conflict("WAITLIST_CHANGED", _):
                state = .check("An opening notice may already be on its way. Check your waitlists again.")
            case .notFound:
                state = .check("We couldn’t find that request. Check your waitlists again.")
            default:
                state = uncertain
            }
        default:
            state = uncertain
        }
    }
}
