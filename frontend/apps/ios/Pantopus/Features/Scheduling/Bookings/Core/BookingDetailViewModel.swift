//
//  BookingDetailViewModel.swift
//  Pantopus
//
//  E2 Booking Detail (Stream I8). Owner-scoped `GET /bookings/:id` → booking +
//  attendees + minimal event type. Drives a status-contextual sticky dock and an
//  overflow menu: pending → review/decline (E3); confirmed → reschedule (E4) /
//  cancel (E5) / reassign (home/business) / mark no-show (after the event).
//  Loading / error / terminal states are first-class.
//

import SwiftUI

@Observable
@MainActor
final class BookingDetailViewModel {
    enum Phase: Equatable { case loading, ready, error(message: String) }

    let owner: SchedulingOwner
    let bookingId: String
    private let push: @MainActor (SchedulingRoute) -> Void
    private let actions: BookingActions
    private let actor: @MainActor () -> String?

    private(set) var phase: Phase = .loading
    private(set) var detail: BookingDetailResponse?
    var activeSheet: BookingActionSheet?
    var actionError: String?
    /// Try again on a cancelled booking's refund is going through.
    private(set) var retryingRefund = false
    /// "Mark as a no-show?"
    var asksNoShow = false
    private(set) var savingRsvp = false
    /// The conversation with whoever booked, once Message opens it.
    var chat: BookingChat?
    private(set) var isOpeningChat = false
    private var teamName: String?
    /// Whose name `teamName` is.
    private var teamNameHost: String?
    /// The team was asked for the name of whoever has this booking, whatever came back.
    private var teamWasRead = false
    private var mayWrite = false
    private var generation = 0
    private var quietReads = (asked: 0, shown: 0)
    private var didLoad = false
    private var loadedActor: String?

    init(
        owner: SchedulingOwner,
        bookingId: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        actions: BookingActions,
        actor: @escaping @MainActor () -> String? = {
            if case let .signedIn(user) = AuthManager.shared.state { return user.id }
            return nil
        }
    ) {
        self.owner = owner
        self.bookingId = bookingId
        self.push = push
        self.actions = actions
        self.actor = actor
    }

    // MARK: - Derived

    var accent: Color {
        owner.theme.accent
    }

    var booking: BookingDTO? {
        detail?.booking
    }

    var actorId: String? {
        actor()
    }

    var participant: BookingParticipantDTO? {
        detail?.participant
    }

    var attendees: [BookingAttendeeDTO] {
        detail?.attendees ?? []
    }

    var eventName: String? {
        detail?.eventType?.name
    }

    var locationMode: String? {
        detail?.eventType?.locationMode
    }

    var status: SchedulingPillStatus {
        booking.map { SchedulingPillStatus(backend: $0.status) } ?? .unknown
    }

    var headerTime: String {
        BookingsTime.headerWhen(startUTC: booking?.startAt, endUTC: booking?.endAt)
    }

    var eventEnded: Bool {
        guard let end = booking?.endAt, let date = SchedulingTime.parseUTC(end) else { return false }
        return date < Date()
    }

    var canReassign: Bool {
        BookingsPillar.supportsReassign(owner) && (booking?.hostUserId != nil)
    }

    /// Whether this booking overlaps another on the host's calendar. The booking
    /// payload carries no overlap flag yet, so this is `false` until the backend
    /// surfaces a conflict signal — the amber `ConflictBanner` (design frame 6)
    /// is wired and ready, gated on this. (deferredBackend: conflict detection.)
    var hasConflict: Bool {
        false
    }

    /// The cancelled banner line — actor + date + quoted reason when available
    /// ("Cancelled on Jun 11 · '<reason>'"), design frame 4 without who did it,
    /// which the payload doesn't say.
    var cancelledBannerText: String {
        var line = status == .declined ? "Declined" : "Cancelled"
        if let when = shortStamp(booking?.updatedAt) {
            line += " on \(when)"
        }
        if let reason = booking?.cancelReason?.trimmingCharacters(in: .whitespacesAndNewlines),
           !reason.isEmpty {
            line += " · \u{201C}\(reason)\u{201D}"
        }
        return line
    }

    /// The status-timeline steps derived from created_at / status / start_at.
    var timelineSteps: [BookingTimelineStep] {
        guard let booking else { return [] }
        var steps: [BookingTimelineStep] = [
            BookingTimelineStep(label: "Requested", time: shortStamp(booking.createdAt), done: true)
        ]
        switch SchedulingPillStatus(backend: booking.status) {
        case .pending:
            // One that still has to be paid for waits for nobody's yes.
            steps.append(BookingTimelineStep(
                label: may(\.approve) ? "Awaiting approval" : "Not confirmed yet",
                time: nil,
                done: false
            ))
        case .confirmed, .active, .completed, .past:
            steps.append(BookingTimelineStep(label: "Confirmed", time: shortStamp(booking.updatedAt), done: true))
            steps.append(BookingTimelineStep(
                label: businessId == nil ? (eventEnded ? "Met" : "Meeting") : (eventEnded ? "Done" : "Visit"),
                time: BookingsTime.shortWhen(startUTC: booking.startAt),
                done: eventEnded
            ))
        case .noShow:
            steps.append(BookingTimelineStep(label: "Confirmed", time: nil, done: true))
            steps.append(BookingTimelineStep(label: "No-show", time: shortStamp(booking.updatedAt), done: true))
        case .cancelled, .declined:
            steps.append(BookingTimelineStep(
                label: SchedulingPillStatus(backend: booking.status) == .declined ? "Declined" : "Cancelled",
                time: shortStamp(booking.updatedAt),
                done: true
            ))
        default:
            break
        }
        return steps
    }

    /// Overflow-menu actions, contextual to status.
    var overflowActions: [BookingRowAction] {
        guard participant == nil, let booking else { return [] }
        var items: [BookingRowAction] = []
        let status = SchedulingPillStatus(backend: booking.status)
        let isOn = status == .confirmed || status == .active
        // Several seats: who has one, how many are left, and who waits.
        if (detail?.eventType?.seatCap ?? 1) > 1 {
            items.append(BookingRowAction(title: "Seats and waitlist", icon: .users) { [weak self] in
                guard let self else { return }
                push(.groupRoster(owner: owner, bookingId: bookingId))
            })
        }
        // The server says for a business's booking, a request included; a home's while it is on.
        if canReassign, detail?.actions.map(\.reassign) ?? isOn {
            items.append(BookingRowAction(title: "Reassign", icon: .userRound) { [weak self] in
                self?.presentReassign()
            })
        }
        if canMarkNoShow(isOn: isOn) {
            items.append(BookingRowAction(title: "Mark no-show", icon: .ban, isDestructive: true) { [weak self] in
                self?.asksNoShow = true
            })
        }
        // Cancel moves to the overflow now that the confirmed dock surfaces
        // Message as its primary (design frame 1/8); keep it reachable here.
        if detail?.actions.map(\.cancel) ?? isOn {
            items.append(BookingRowAction(title: "Cancel booking", icon: .xCircle, isDestructive: true) { [weak self] in
                self?.presentCancel()
            })
        }
        return items
    }

    /// A place the app words itself: never an in-person one for a business's booking, where only the server's words
    /// (`where_text`) say where.
    var makesOwnPlace: Bool {
        detail?.booking.ownerType != "business" || ["phone", "video", "custom"].contains((locationMode ?? "").lowercased())
    }

    // MARK: - Loading

    func load() async {
        // Left while it was read (another tab, a page over it), it is read when they come back.
        guard !didLoad || phase == .loading || loadedActor != actorId else { return }
        (didLoad, loadedActor) = (true, actorId)
        await fetch()
    }

    func refresh() async {
        await fetch()
    }

    /// Reads it again quietly, back beside its list or once a bill was paid: what is on screen, and in an open sheet,
    /// stays as it is meanwhile, and when it can't be read.
    func reread() async {
        guard phase == .ready, loadedActor == actorId else { return await load() }
        let (requestGeneration, requestActor) = (generation, actorId)
        quietReads.asked += 1
        let read = quietReads.asked
        guard let response = try? await actions.detail(id: bookingId), !Task.isCancelled, read > quietReads.shown,
              generation == requestGeneration, actorId == requestActor else { return }
        quietReads.shown = read
        if response != detail { detail = response }
    }

    private func fetch() async {
        generation += 1
        let requestGeneration = generation
        let requestActor = actorId
        phase = .loading
        detail = nil
        activeSheet = nil
        actionError = nil
        savingRsvp = false
        guard requestActor != nil else {
            phase = .error(message: "Sign in to view this booking.")
            return
        }
        do {
            let response = try await actions.detail(id: bookingId)
            guard generation == requestGeneration, actorId == requestActor, !Task.isCancelled else { return }
            detail = response
            phase = .ready
        } catch let error as SchedulingError {
            guard generation == requestGeneration, actorId == requestActor, !Task.isCancelled else { return }
            if case .forbidden = error {
                phase = .error(message: "You don't have access to this booking.")
            } else {
                phase = .error(message: error.userMessage ?? "Couldn't load this booking.")
            }
        } catch {
            guard generation == requestGeneration, actorId == requestActor, !Task.isCancelled else { return }
            phase = .error(message: "Couldn't load this booking.")
        }
    }

    func respond(_ status: String) async {
        guard participant?.isRequired != nil, !savingRsvp,
              booking?.status == "pending" || booking?.status == "confirmed",
              let requestActor = actorId else { return }
        let requestGeneration = generation
        savingRsvp = true
        actionError = nil
        do {
            try await actions.rsvp(id: bookingId, status: status)
            guard generation == requestGeneration, actorId == requestActor, !Task.isCancelled else { return }
            await refresh()
        } catch {
            guard generation == requestGeneration, actorId == requestActor, !Task.isCancelled else { return }
            if case SchedulingError.forbidden = error {
                await refresh()
                return
            }
            savingRsvp = false
            actionError = "Couldn't save your response. Try again."
        }
    }

    // MARK: - Actions

    func presentReview() {
        guard participant == nil else { return }
        if let booking { activeSheet = .review(booking) }
    }

    func presentDecline() {
        guard participant == nil else { return }
        if let booking { activeSheet = .decline(booking) }
    }

    func presentReschedule() {
        guard participant == nil else { return }
        if let booking { activeSheet = .reschedule(booking) }
    }

    func presentReassign() {
        guard participant == nil, let booking else { return }
        activeSheet = businessId == nil ? .reschedule(booking) : .reassign(booking)
    }

    func presentCancel() {
        guard participant == nil else { return }
        if let booking { activeSheet = .cancel(booking) }
    }

    func switchToReschedule(_ booking: BookingDTO) {
        guard participant == nil else { return }
        activeSheet = .reschedule(booking)
    }

    func markNoShow() async {
        guard participant == nil else { return }
        actionError = nil
        do {
            _ = try await actions.markNoShow(id: bookingId)
            await refresh()
        } catch let scheduling as SchedulingError {
            if case let .conflict(code, message) = scheduling, code == "NOT_APPLICABLE_YET" {
                actionError = "You can mark a no-show once the meeting time has passed."
            } else {
                actionError = scheduling.userMessage ?? "Couldn't mark no-show."
            }
        } catch {
            actionError = "Couldn't mark no-show."
        }
    }

    func handleSheetCompleted() async {
        activeSheet = nil
        await refresh()
    }

    private func shortStamp(_ iso: String?) -> String? {
        guard let iso else { return nil }
        return SchedulingTime.localString(utcISO: iso, tz: BookingsTime.displayTimeZone, dateStyle: .medium, timeStyle: .short)
    }
}

extension BookingDetailViewModel {
    /// For a business's booking the server says what this person may do; for a person's or a home's, its status does.
    func may(_ action: KeyPath<BookingHostActionsDTO, Bool>) -> Bool {
        detail?.actions.map { $0[keyPath: action] } ?? true
    }

    /// The server says for a business's booking, done or not; for a person's or a home's, once it's over.
    private func canMarkNoShow(isOn: Bool) -> Bool {
        detail?.actions.map(\.noShow) ?? (isOn && eventEnded)
    }

    /// "Priya didn't come."
    var noShowQuestion: String {
        let first = booking?.inviteeName?.split(separator: " ").first.map(String.init) ?? "They"
        return "\(first) didn't come. You can still message them."
    }

    /// Whether the bar at the bottom has a button in it.
    var hasDock: Bool {
        guard participant == nil else { return false }
        return switch status {
        case .pending: may(\.approve) || may(\.decline)
        case .confirmed, .active: may(\.reschedule) || canMessage
        case .noShow: canMessage
        // Rebook and Follow up have nothing behind them yet, so they aren't drawn.
        default: false
        }
    }

    // MARK: - Message

    /// Whoever booked, when they have an account to write to.
    private var guestId: String? {
        guard participant == nil, let id = booking?.inviteeUserId, !id.isEmpty, id != actorId else { return nil }
        return id
    }

    /// At a business: for whoever may write as it, the rule its Inbox has.
    var canMessage: Bool {
        guestId != nil && (businessId == nil || mayWrite)
    }

    func readAccess() async {
        guard let businessId else { return }
        let access = await NavigationDrawerAccess.read(for: .business(id: businessId, title: "", subtitle: ""))
        // Not known: offered, and the server says no to whoever may not.
        mayWrite = access.map { NavigationDrawerDestination.businessInbox.isAllowed(by: $0) } ?? true
    }

    /// Opens the conversation with whoever booked: as the business for a business's booking, the one its quotes are
    /// sent in.
    func message() async {
        guard let guestId, !isOpeningChat else { return }
        let name = booking?.inviteeName ?? "Guest"
        guard let businessId else {
            chat = BookingChat(personId: guestId, name: name)
            return
        }
        isOpeningChat = true
        actionError = nil
        defer { isOpeningChat = false }
        do {
            let room: CreateDirectChatResponse = try await APIClient.shared.request(
                ChatEndpoints.createDirectChat(otherUserId: guestId, asBusinessUserId: businessId)
            )
            chat = BookingChat(personId: guestId, name: name, roomId: room.roomId, asBusinessId: businessId)
        } catch {
            actionError = MoneyErrorBody.message(for: error, fallback: "Couldn't open the chat. Try again.")
        }
    }

    /// Declining's "Pick another time instead", for someone who may move the booking.
    var rescheduler: ((BookingDTO) -> Void)? {
        guard may(\.reschedule) else { return nil }
        return { [weak self] in self?.switchToReschedule($0) }
    }

    // MARK: - The business

    /// A business's cancelled booking that took a payment: what came of it, in the server's words for the business
    /// (decision 10). Nil anywhere else.
    var refundWords: String? {
        guard participant == nil, let words = detail?.cancellationPayment?.businessMessage?
            .trimmingCharacters(in: .whitespacesAndNewlines), !words.isEmpty else { return nil }
        return words
    }

    /// What "Contact Pantopus support" in those words opens.
    var refundSupportUrl: URL? {
        RefundSupport.url(detail?.cancellationPayment?.supportUrl, bookingId: bookingId)
    }

    /// The money is still on its way back: asking again tries again.
    var canRetryRefund: Bool {
        refundWords != nil && detail?.cancellationPayment?.canRetry == true
    }

    /// Cancelling what is cancelled only tries its refund again; the booking is read again for how it stands.
    func retryRefund() async {
        guard !retryingRefund else { return }
        retryingRefund = true
        defer { retryingRefund = false }
        do {
            _ = try await actions.cancel(id: bookingId, reason: nil)
        } catch {
            actionError = "Couldn't try again. Check your connection and try again."
            return
        }
        await refresh()
    }

    /// The business this booking is with; nil for a person's or a home's.
    var businessId: String? {
        booking?.ownerType == "business" ? booking?.ownerId : nil
    }

    /// Who the booking is assigned to. At a business that is a name from its team: the server's (`assigned_member`)
    /// for someone who runs its bookings, else the team list's; nobody while the team is being read, and "Team member"
    /// when neither names them.
    var assignedName: String? {
        guard businessId != nil else { return "Team member" }
        if namesTeam { return detail?.assignedMember?.name ?? "Team member" }
        // Given to someone else since: the name read before isn't theirs.
        guard teamNameHost == booking?.hostUserId else { return nil }
        return teamName ?? (teamWasRead ? "Team member" : nil)
    }

    /// The server named who it is with and who could take it, for someone who runs the business's bookings.
    private var namesTeam: Bool {
        detail?.reassignCandidates != nil
    }

    func readAssigned() async {
        guard !namesTeam, let businessId, let host = booking?.hostUserId else { return }
        let team = await AssignmentLoader.members(businessId: businessId, client: .shared)
        guard booking?.hostUserId == host, !Task.isCancelled else { return }
        teamName = team.first { $0.id == host }?.name
        teamNameHost = host
        teamWasRead = true
    }
}

#if DEBUG
extension BookingDetailViewModel {
    static func preview(status: String = "confirmed", ownerType: String = "user", paid: Bool = false) -> BookingDetailViewModel {
        let vm = BookingDetailViewModel(
            owner: ownerType == "business" ? .business(id: "b") : (ownerType == "home" ? .home(homeId: "h") : .personal),
            bookingId: "bk_preview",
            push: { _ in },
            actions: BookingActions(owner: .personal)
        )
        vm.detail = .preview(status: status, ownerType: ownerType, paymentId: paid ? "pay_1" : nil)
        vm.phase = .ready
        vm.didLoad = true
        return vm
    }
}
#endif
