//
//  InviteeManageBookingViewModel.swift
//  Pantopus
//
//  D4 Manage your booking (Stream I6). Token-authed surface reached from the
//  confirmation/reminder email link, the deeplink, or D3. Fetches the booking
//  via `GET /api/public/booking/:token` and computes can_reschedule / can_cancel
//  from the response `actions`. Reschedule opens the Foundation SlotPicker (local
//  sheet) → `POST …/reschedule`; Cancel opens a local confirm sheet →
//  `POST …/cancel`. When the change window is closed it routes to the I7
//  Policy-Blocked edge surface. A 404 renders the token-expired state.
//

import SwiftUI

@Observable
@MainActor
final class InviteeManageBookingViewModel {
    enum State: Equatable {
        case loading
        case loaded
        /// 404 — token invalid/expired (TokenAccept-style error halo).
        case expired
        case error(message: String)
    }

    enum Lifecycle { case confirmed, past, cancelled, pending }

    let token: String
    private let push: @MainActor (SchedulingRoute) -> Void
    let client: SchedulingClient

    private(set) var state: State = .loading
    private(set) var response: ManageBookingResponse?
    /// The chat with the business, once Message opens it.
    var chat: BookingChat?
    private(set) var chatError: String?
    private var isOpeningChat = false
    private(set) var actionInFlight = false
    private(set) var inlineBanner: String?
    /// Paying for one that was left unpaid (`InviteeManageBookingViewModel+Pay.swift`).
    var isPaying = false
    var payError: String?
    var paysAgain = false
    /// A quote's visit's Cancel job (`InviteeManageBookingViewModel+QuoteJob.swift`).
    var asksCancelJob = false
    var cancellingJob = false
    var quoteJobRefusal: QuoteJobRefusal?
    /// The card went through and the server hasn't heard yet: Pay is "Check again", which only asks.
    var checksAgain = false
    /// A time the business suggested (`InviteeManageBookingViewModel+NewTime.swift`).
    let newTime = LinkNewTime()

    // Local sheets
    var showCancelSheet = false
    var showReschedule = false

    private var didLoad = false
    private var readAt = Date()
    /// The newest read or answer wins: a read that was on its way when a new time was answered would bring the old one back.
    private var newest = 0

    init(
        token: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.token = token
        self.push = push
        self.client = client
    }

    // MARK: - Derived

    private var booking: PublicBookingDTO? {
        response?.booking
    }

    private var actions: ManageActions? {
        response?.actions
    }

    private var eventType: PublicEventTypeView? {
        response?.eventType
    }

    private var page: PublicPageView? {
        response?.page
    }

    var accent: Color {
        DiscoveryTheme.accent(forOwnerType: page?.ownerType)
    }

    var accentBg: Color {
        DiscoveryTheme.accentBg(forOwnerType: page?.ownerType)
    }

    var bookingTz: String {
        booking?.inviteeTimezone ?? page?.timezone ?? SchedulingTime.deviceTimeZoneIdentifier
    }

    var slug: String? {
        page?.slug
    }

    var lifecycle: Lifecycle {
        let status = (booking?.status ?? "").lowercased()
        if status == "cancelled" || status == "declined" { return .cancelled }
        if status == "pending" { return .pending }
        if status == "completed" { return .past }
        // One that has started isn't over yet.
        if let end = (booking?.endAt ?? booking?.startAt).flatMap(SchedulingTime.parseUTC), end < Date() { return .past }
        return .confirmed
    }

    var pillStatus: String {
        switch lifecycle {
        case .cancelled: "cancelled"
        case .past: "past"
        case .pending: "pending"
        case .confirmed: "confirmed"
        }
    }

    var canReschedule: Bool {
        (actions?.canReschedule ?? false) && showsActions
    }

    var canCancel: Bool {
        (actions?.canCancel ?? false) && showsActions
    }

    /// Drawn only where it works; a person's or a home's shows why it doesn't.
    var offersReschedule: Bool {
        canReschedule || (!isBusiness && lifecycle == .confirmed)
    }

    var offersCancel: Bool {
        canCancel || (!isBusiness && lifecycle == .confirmed)
    }

    /// Confirmed + still in the future but neither action allowed → window closed.
    var windowClosed: Bool {
        guard lifecycle == .confirmed else { return false }
        return !(actions?.canReschedule ?? false) && !(actions?.canCancel ?? false)
    }

    var showsActions: Bool {
        lifecycle == .confirmed || lifecycle == .pending
    }

    /// The business or the person has to say yes first. One that still waits to be paid for hasn't been asked for yet.
    var isRequest: Bool {
        lifecycle == .pending && response?.asksApproval == true && response?.money?.payNowText == nil
    }

    /// What a booking that isn't confirmed waits for; its Pay says it for one that isn't paid.
    var pendingLine: String? {
        guard response?.money?.payNow == nil else { return nil }
        // Left unpaid where this app takes no money for bookings: no Pay says so, and it waits for nobody's yes.
        if response?.money?.payNowText != nil { return "Not confirmed yet." }
        return response?.asksApproval == true ? "Waiting for \(page?.businessName ?? "the host") to confirm." : "Not confirmed yet."
    }

    var summary: BookingSummary {
        // The invitation's confirmed end can differ from today's service default.
        let endAtISO = booking?.endAt
        let tz = bookingTz
        let place = BookingPlace.line(
            whereText: response?.whereText,
            ownerType: page?.ownerType,
            mode: eventType?.locationMode ?? booking?.locationMode,
            detail: eventType?.locationDetail ?? booking?.locationDetail,
            usualSub: BookingPlace.isSignedIn ? nil : "Join link is in your email and calendar invite."
        )
        return BookingSummary(
            initials: ConfirmFormat.initials(from: page?.title),
            avatarColors: DiscoveryTheme.avatarColors(forOwnerType: page?.ownerType),
            accent: accent,
            eventName: eventType?.name ?? "Booking",
            hostName: page?.title,
            pillarTitle: ConfirmPillar.title(forOwnerType: page?.ownerType),
            dateLine: booking?.startAt.map { ConfirmFormat.dayAndTime(startUTC: $0, endUTC: endAtISO, tz: tz) },
            tzLabel: ConfirmFormat.tzChipLabel(tz: tz, at: booking?.startAt.flatMap(SchedulingTime.parseUTC) ?? Date()),
            locationTitle: place.title,
            locationSub: place.sub,
            locationIcon: place.icon,
            attendeePrimary: booking?.inviteeName.map { "\($0) (you)" }
        )
    }

    var eventRecap: String {
        let name = eventType?.name ?? "Your booking"
        guard let start = booking?.startAt else { return name }
        return "\(name) · \(ConfirmFormat.dayAndTime(startUTC: start, endUTC: booking?.endAt, tz: bookingTz))"
    }

    /// The note it was cancelled with.
    var cancelReason: String? {
        let reason = booking?.cancelReason?.trimmingCharacters(in: .whitespacesAndNewlines)
        return reason?.isEmpty == false ? reason : nil
    }

    /// Until when cancelling gives back all that was paid, at a business: the start time is all that limits a change. For
    /// anyone else, until when it can be changed.
    var policySentence: String? {
        if isBusiness { return BookingRefund.deadline(response, tz: bookingTz) }
        guard let window = eventType?.cancellationWindowMin, window > 0 else { return nil }
        return "You can reschedule or cancel up to \(max(1, window / 60)) hours before the start time."
    }

    /// Where neither change can be made here.
    var windowClosedNote: String {
        if let name = page?.businessName { return "Message \(name) to reschedule or cancel." }
        return "Too late to change online — contact your host to reschedule or cancel."
    }

    /// Window-closed-specific policy copy (design Frame 4): leads with the cutoff
    /// then reassures that the host can still help directly.
    var windowClosedPolicySentence: String? {
        guard !isBusiness else { return nil }
        let host = hostFirstName.isEmpty ? "Your host" : hostFirstName
        if let window = eventType?.cancellationWindowMin, window > 0 {
            return "Changes close \(max(1, window / 60)) hours before the start time. \(host) can still help directly."
        }
        return "Changes are closed online. \(host) can still help directly."
    }

    var hostFirstName: String {
        DiscoveryTheme.firstName(from: page?.title)
    }

    var isBusiness: Bool {
        page?.ownerType?.lowercased() == "business"
    }

    // MARK: - Message

    /// "Message Marlow & Co.", for the customer's own booking with a business.
    var messageLabel: String? {
        guard response?.business?.id?.isEmpty == false else { return nil }
        return "Message \(response?.business?.name ?? page?.title ?? "them")"
    }

    /// Opens the customer's own chat with the business, the one its quotes and bills come to.
    func messageBusiness() async {
        guard let id = response?.business?.id, !id.isEmpty, !isOpeningChat else { return }
        isOpeningChat = true
        chatError = nil
        defer { isOpeningChat = false }
        do {
            let room: CreateDirectChatResponse = try await APIClient.shared.request(ChatEndpoints.createDirectChat(otherUserId: id))
            chat = BookingChat(personId: id, name: response?.business?.name ?? page?.title ?? "", roomId: room.roomId)
        } catch {
            chatError = MoneyErrorBody.message(for: error, fallback: "Couldn't open the chat. Try again.")
        }
    }

    var calendarEvent: BookingCalendarEvent? {
        BookingCalendarEvent(response, manageToken: token, recap: eventRecap)
    }

    /// Display name for the host used in "Contact <host>" affordances.
    var hostContactName: String {
        let first = hostFirstName
        return first.isEmpty ? "host" : first
    }

    /// The public booking page the invitee is sent to for "Contact host" /
    /// "Request a new link" — mirrors the Policy-Blocked `messageHost` behavior.
    var bookingPageURL: URL? {
        guard let slug, !slug.isEmpty else { return nil }
        return URL(string: "https://pantopus.com/book/\(slug)")
    }

    // MARK: - Loading

    func load() async {
        guard !didLoad else {
            // Back from its bill or its chat.
            if state == .loaded { await fetch(quietly: true) }
            return
        }
        didLoad = true
        await fetch()
    }

    func refresh() async {
        await fetch()
    }

    /// Reads it again, keeping what is on screen meanwhile; false: it couldn't be read.
    @discardableResult
    func reread() async -> Bool {
        await fetch(quietly: true)
    }

    /// The booking as the answer to a suggested time says it stands, also when the page can't be read again.
    func show(_ now: LinkNewTimeResponse.Booking) {
        newest += 1
        response?.booking.take(now)
    }

    /// `quietly` keeps what is on screen while it reads, and when it can't.
    @discardableResult
    private func fetch(quietly: Bool = false) async -> Bool {
        newest += 1
        let mine = newest
        if !quietly { state = .loading }
        do {
            let response: ManageBookingResponse = try await client.request(
                SchedulingPublicEndpoints.manage(token: token, signedIn: BookingPlace.isSignedIn)
            )
            guard mine == newest || state != .loaded else { return true }
            self.response = response
            readAt = Date()
            forgetPayingIfPaid()
            state = .loaded
            return true
        } catch let error as SchedulingError {
            guard !quietly else { return false }
            switch error {
            case .notFound: state = .expired
            default: state = .error(message: error.userMessage ?? "We couldn't load your booking.")
            }
        } catch {
            guard !quietly else { return false }
            state = .error(message: "We couldn't load your booking.")
        }
        return false
    }

    // MARK: - Actions

    func tapReschedule() {
        if canReschedule { showReschedule = true } else { push(.inviteePolicyBlocked(token: token)) }
    }

    func tapCancel() async {
        // What it gives back is said before they cancel, so it is never an old answer.
        if BookingRefund.isOutOfDate(response, readAt: readAt) { await fetch() }
        guard state == .loaded else { return }
        if canCancel {
            showCancelSheet = true
        } else if !isBusiness {
            push(.inviteePolicyBlocked(token: token))
        }
    }

    /// "Contact host" / "Contact <host>" — opens the public booking page so the
    /// invitee can reach the host (mirrors Policy-Blocked's `messageHost`).
    func contactHost(_ openURL: OpenURLAction) {
        guard let url = bookingPageURL else { return }
        openURL(url)
    }

    func cancel(reason: String?) async {
        actionInFlight = true
        inlineBanner = nil
        defer { actionInFlight = false }
        let trimmed = reason?.trimmingCharacters(in: .whitespacesAndNewlines)
        let request = PublicCancelRequest(reason: (trimmed?.isEmpty ?? true) ? nil : trimmed)
        do {
            let _: PublicBookingResponse = try await client.request(
                SchedulingPublicEndpoints.cancel(token: token, request)
            )
            showCancelSheet = false
            await fetch()
        } catch let error as SchedulingError {
            await cancelFailed(error.userMessage ?? "We couldn't cancel your booking.")
        } catch {
            await cancelFailed("We couldn't cancel your booking.")
        }
    }

    /// The answer may have been lost on its way: the booking says whether it was cancelled.
    private func cancelFailed(_ message: String) async {
        showCancelSheet = false
        await fetch()
        inlineBanner = lifecycle == .cancelled ? nil : message
    }

    /// Called by the reschedule sub-flow after a successful reschedule.
    func didReschedule() {
        showReschedule = false
        Task { await fetch() }
    }

    var canBookAgain: Bool {
        slug?.isEmpty == false
    }

    /// A business's service: straight to its times. Anyone else's, or one that is paid for where this app takes no
    /// money, opens their booking page.
    func bookAgain() {
        guard let slug, !slug.isEmpty else { return }
        if isBusiness, let event = eventType, event.isBookableHere, let eventSlug = event.slug, !eventSlug.isEmpty {
            push(.inviteeSlotPicker(
                slug: slug,
                eventTypeSlug: eventSlug,
                tz: SchedulingTime.deviceTimeZoneIdentifier,
                oneOffToken: nil
            ))
        } else {
            push(.inviteeLanding(slug: slug))
        }
    }

    func makeRescheduleViewModel() -> InviteeRescheduleViewModel {
        InviteeRescheduleViewModel(
            token: token,
            tz: bookingTz,
            accent: accent,
            currentStart: booking?.startAt,
            client: client
        )
    }
}

#if DEBUG
extension InviteeManageBookingViewModel {
    static func previewConfirmed() -> InviteeManageBookingViewModel {
        make(status: "confirmed", canAct: true)
    }

    static func previewWindowClosed() -> InviteeManageBookingViewModel {
        make(status: "confirmed", canAct: false)
    }

    static func previewCancelled() -> InviteeManageBookingViewModel {
        make(status: "cancelled", canAct: false)
    }

    static func previewExpired() -> InviteeManageBookingViewModel {
        let viewModel = InviteeManageBookingViewModel(token: "tok", push: { _ in }, client: .shared)
        viewModel.state = .expired
        return viewModel
    }

    private static func make(status: String, canAct: Bool) -> InviteeManageBookingViewModel {
        let viewModel = InviteeManageBookingViewModel(token: "tok", push: { _ in }, client: .shared)
        // swiftlint:disable line_length
        let json = """
        {"booking":{"id":"b1","status":"\(
            status
        )","start_at":"2026-09-17T16:30:00Z","end_at":"2026-09-17T17:00:00Z","invitee_name":"Maya Chen","invitee_timezone":"America/Los_Angeles","location_mode":"video"},
        "actions":{"can_cancel":\(canAct),"can_reschedule":\(canAct)},
        "eventType":{"id":"et1","name":"Intro call","slug":"intro","default_duration":30,"location_mode":"video","cancellation_window_min":1440},
        "page":{"slug":"ada","title":"Maria Kessler","owner_type":"user","timezone":"America/Los_Angeles"}}
        """
        // swiftlint:enable line_length
        if let data = json.data(using: .utf8), let response = try? JSONDecoder().decode(ManageBookingResponse.self, from: data) {
            viewModel.response = response
            viewModel.state = .loaded
        }
        return viewModel
    }
}
#endif
