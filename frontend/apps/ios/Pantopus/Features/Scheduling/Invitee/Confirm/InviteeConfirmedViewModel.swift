//
//  InviteeConfirmedViewModel.swift
//  Pantopus
//
//  D3 Booking Confirmed / Thank-You (Stream I6). Reached after a successful
//  commit on D2 carrying the one-time `manageToken`. Re-fetches the booking via
//  `GET /api/public/booking/:token` to render the success (or pending-approval)
//  hero, the summary card, an optional receipt capsule (paid), and the add-to-
//  calendar cluster. Links to D4 (Manage) carrying the same token.
//

import SwiftUI

@Observable
@MainActor
final class InviteeConfirmedViewModel {
    enum State: Equatable {
        case loading
        case loaded
        case error(message: String)
    }

    let manageToken: String
    private let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient
    let paymentScreen = BookingPaymentScreen()
    /// The checks found nothing yet: the founder's words, and Check again.
    private(set) var settles = false
    private var wasUnpaid = false
    private(set) var isChecking = false

    private(set) var state: State = .loading
    private(set) var response: ManageBookingResponse? {
        didSet { if celebrates { wasBooked = true } }
    }

    /// It was booked, or asked for, while this screen showed it.
    private var wasBooked = false

    private var didLoad = false
    private var paymentSession: Int?
    private var releaseNotice: String?
    @ObservationIgnored private var isReading = false

    init(
        manageToken: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.manageToken = manageToken
        self.push = push
        self.client = client
    }

    // MARK: - Derived

    private var booking: PublicBookingDTO? {
        response?.booking
    }

    private var eventType: PublicEventTypeView? {
        response?.eventType
    }

    private var page: PublicPageView? {
        response?.page
    }

    private var payment: ManagePayment? {
        response?.payment
    }

    var accent: Color {
        DiscoveryTheme.accent(forOwnerType: page?.ownerType)
    }

    /// Pending host approval → info hero + timeline; else success hero.
    /// Only what the server says now: a booking that asked for approval and has it isn't pending.
    var isPending: Bool {
        booking?.status.lowercased() == "pending"
    }

    /// Let go, cancelled or turned down while this screen was on its way.
    var isOff: Bool {
        releaseNotice != nil || ["cancelled", "declined"].contains(booking?.status.lowercased() ?? "")
    }

    /// How the booking stands, only as the server says it: never booked before it does.
    enum Stage: Equatable {
        case booked
        /// The host has to say yes.
        case requested
        /// Nobody has to do anything: a payment is on its way.
        case paying
        case off
    }

    var stage: Stage {
        if isOff { return .off }
        guard isPending else { return .booked }
        // One the host says yes to is asked for only once its card is held: while the server still offers to pay it,
        // nobody has been asked.
        if response?.money?.payNowText != nil { return .paying }
        return response?.asksApproval != true && response?.money != nil ? .paying : .requested
    }

    /// The card was accepted, and Stripe has no payment after all. Not once another card was accepted since.
    var paymentFailed: Bool {
        guard wasUnpaid, stage == .paying, let booking else { return false }
        return !AcceptedBookingPayments.shared.contains(booking.id)
    }

    var heroTitle: String {
        switch stage {
        case .booked: "You're booked"
        case .requested: "Request sent"
        case .paying: paymentFailed ? "Not paid yet" : "Almost there"
        case .off: wasBooked ? "Booking cancelled" : "This isn't booked"
        }
    }

    /// The money in the server's one line. While a payment is on its way that line is a step behind, so it waits.
    var money: BookingMoneyDTO? {
        stage == .paying || releaseNotice != nil ? nil : response?.money
    }

    var celebrates: Bool {
        stage == .booked || stage == .requested
    }

    /// A business's customers write to it in its chat, not on its booking page.
    var canMessageHost: Bool {
        stage == .requested && page?.ownerType?.lowercased() != "business"
    }

    /// Someone signed in is told in the app; a booking's emails go only to guests with no account.
    var isEmailed: Bool {
        !BookingPlace.isSignedIn
    }

    /// The success-hero variant, derived from the payment shape. Each carries its
    /// own body copy mirroring the design's per-frame thank-you lines.
    enum ConfirmedVariant: Equatable { case free, paid, deposit, sending }

    /// Pending → request; deposit booking → deposit-paid; email still in flight →
    /// sending; any settled charge → paid; otherwise the free path.
    var variant: ConfirmedVariant {
        guard showsReceipt else { return .free }
        if receiptProcessing { return .sending }
        if isDeposit { return .deposit }
        return .paid
    }

    var heroBody: String {
        switch stage {
        case .off:
            if let message = releaseNotice ?? response?.cancellation?.message { return message }
            return wasBooked
                ? "Pick a time again if you still want one."
                : "The time was let go. Pick a time again if you still want one."
        case .paying:
            if paymentFailed { return "Your payment didn't go through. This time can expire, so pay again to keep it." }
            return settles ? BookingPayment.settlingWords
                : "We're waiting to hear that your payment went through. This can take a moment."
        case .requested:
            return "\(page?.businessName ?? "The host") confirms each booking. "
                + (isEmailed ? "We'll email you the moment it's set." : "We'll let you know the moment it's set.")
        case .booked:
            if variant == .deposit { return "Your deposit is in. The rest is due when you arrive." }
            return isEmailed ? emailedBody : "It's in Orders, bookings & rewards, under Bookings."
        }
    }

    private var emailedBody: String {
        switch variant {
        case .paid: "We've sent the details and receipt to your email."
        case .sending: "We're sending the details to your email."
        case .deposit, .free: "We've sent the details to your email."
        }
    }

    /// Opens the host's public booking page so the invitee can reach out — the
    /// same affordance the Policy-Blocked surface uses for "Message host".
    var messageHostURL: URL? {
        page?.slug.flatMap { URL(string: "https://pantopus.com/book/\($0)") }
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
            usualSub: isEmailed ? "Join link is in your email and calendar invite." : nil
        )
        return BookingSummary(
            initials: ConfirmFormat.initials(from: page?.title),
            avatarColors: DiscoveryTheme.avatarColors(forOwnerType: page?.ownerType),
            accent: accent,
            eventName: eventType?.name ?? "Booking",
            hostName: page?.title,
            pillarTitle: nil,
            dateLine: booking?.startAt.map { ConfirmFormat.dayAndTime(startUTC: $0, endUTC: endAtISO, tz: tz) },
            tzLabel: ConfirmFormat.tzChipLabel(tz: tz, at: booking?.startAt.flatMap(SchedulingTime.parseUTC) ?? Date()),
            locationTitle: place.title,
            locationSub: isPending && place.sub != nil ? "Join link is sent once the host confirms." : place.sub,
            locationIcon: place.icon
        )
    }

    var bookingTz: String {
        booking?.inviteeTimezone ?? page?.timezone ?? SchedulingTime.deviceTimeZoneIdentifier
    }

    var eventRecap: String {
        let name = eventType?.name ?? "Your booking"
        guard let start = booking?.startAt else { return name }
        return "\(name) · \(ConfirmFormat.dayAndTime(startUTC: start, endUTC: booking?.endAt, tz: bookingTz))"
    }

    var calendarEvent: BookingCalendarEvent? {
        BookingCalendarEvent(response, manageToken: manageToken, recap: eventRecap)
    }

    /// Receipt capsule shown only for paid bookings when the flag is on. Where the server words the money itself
    /// (`money`), that line is drawn instead; one that isn't booked has no receipt.
    var showsReceipt: Bool {
        SchedulingFeatureFlags.paidEnabled && (payment?.amountTotal ?? 0) > 0 && response?.money == nil && !isOff
    }

    var receiptAmount: String? {
        guard let cents = receiptChargeCents else { return nil }
        return ConfirmFormat.money(cents: cents, currency: payment?.currency)
    }

    var receiptProcessing: Bool {
        let status = (payment?.paymentStatus ?? "").lowercased()
        return status == "processing" || status == "pending" || payment?.paidAt == nil
    }

    /// A booking is a deposit when the event type defines a deposit that is
    /// strictly smaller than the total charged — i.e. a balance remains.
    var isDeposit: Bool {
        guard let deposit = eventType?.depositCents, deposit > 0,
              let total = payment?.amountTotal, deposit < total else { return false }
        return true
    }

    /// The amount the invitee actually paid now — the deposit for a deposit
    /// booking, otherwise the full total.
    private var receiptChargeCents: Int? {
        if isDeposit { return eventType?.depositCents }
        return payment?.amountTotal
    }

    /// "Deposit received" for a partial deposit, else "Payment received".
    var receiptTitle: String {
        if receiptProcessing { return "Payment processing" }
        return isDeposit ? "Deposit received" : "Payment received"
    }

    /// e.g. "$40.00 due at your visit" — the remaining balance after a deposit.
    var depositBalanceLabel: String? {
        guard isDeposit, let total = payment?.amountTotal,
              let deposit = eventType?.depositCents else { return nil }
        let balance = total - deposit
        guard balance > 0 else { return nil }
        return "\(ConfirmFormat.money(cents: balance, currency: payment?.currency)) due at your visit"
    }

    // swiftlint:disable:next large_tuple
    var timelineSteps: [(label: String, sub: String?, state: TimelineStepState)] {
        [
            ("Submitted", "Just now", .done),
            ("Awaiting host", nil, .current),
            ("Confirmed", nil, .pending)
        ]
    }

    enum TimelineStepState { case done, current, pending }

    // MARK: - Loading

    func load() async {
        guard !didLoad else { return }
        didLoad = true
        await fetch()
    }

    func refresh() async {
        await fetch()
    }

    /// Reads the booking again, keeping what is on screen; one that can't be read changes nothing.
    func readAgain() async {
        guard state == .loaded, !isReading else { return }
        isReading = true
        defer { isReading = false }
        let now: ManageBookingResponse? = try? await client.request(
            SchedulingPublicEndpoints.manage(token: manageToken, signedIn: BookingPlace.isSignedIn)
        )
        if let now, now.booking.id == response?.booking.id, paymentSession == AuthManager.shared.requestSessionGeneration {
            response = now
            if ["cancelled", "declined"].contains(now.booking.status.lowercased()) { releaseNotice = nil }
        }
    }

    private var pendingPayment: BookingPayment? {
        guard state == .loaded, let visit = paymentScreen.visit, let booking, stage == .paying, let session = paymentSession,
              session == AuthManager.shared.requestSessionGeneration else { return nil }
        return BookingPayment(manageToken: manageToken, client: client, bookingId: booking.id) { [weak self] in
            guard let self else { return false }
            return paymentScreen.visit == visit && paymentSession == session && state == .loaded &&
                self.booking == booking && stage == .paying
        }
    }

    /// While a payment is on its way: asks the server 2, 5 and 10 seconds later. After that it says so, and Check again
    /// only asks again: the card sheet never opens, so nothing is paid twice.
    func waitForPayment() async {
        guard let session = paymentSession, let id = booking?.id else { return }
        // A fresh read can change the booking without changing the stage that started this task.
        for pause in [2, 3, 5] {
            guard pendingPayment != nil else { return }
            try? await Task.sleep(for: .seconds(pause))
            guard let payment = pendingPayment, payment.current, payment.bookingId == id, session == paymentSession else { return }
            await checkPayment(payment)
            if paymentFailed { break }
        }
        if !Task.isCancelled, session == paymentSession, booking?.id == id { settles = pendingPayment != nil }
    }

    /// Check again: asks the server, then reads the booking.
    func checkAgain() async {
        guard !isChecking, let payment = pendingPayment, let session = paymentSession else { return }
        isChecking = true
        defer { isChecking = false }
        await checkPayment(payment)
        if !Task.isCancelled, session == paymentSession, booking?.id == payment.bookingId { settles = pendingPayment != nil }
    }

    private func checkPayment(_ payment: BookingPayment) async {
        let answer = await payment.askAgain()
        guard payment.current else { return }
        if answer == .unpaid { wasUnpaid = true }
        await readAgain()
        // A failed or stale reread cannot make a released booking look like a payment in progress.
        if case let .closed(message) = answer, payment.current { releaseNotice = message }
    }

    private func fetch() async {
        let session = AuthManager.shared.requestSessionGeneration
        state = .loading
        do {
            let response: ManageBookingResponse = try await client.request(
                SchedulingPublicEndpoints.manage(token: manageToken, signedIn: BookingPlace.isSignedIn)
            )
            guard session == AuthManager.shared.requestSessionGeneration else { return }
            paymentSession = session
            self.response = response
            state = .loaded
        } catch let error as SchedulingError {
            state = .error(message: error.userMessage ?? "We couldn't load your booking.")
        } catch {
            state = .error(message: "We couldn't load your booking.")
        }
    }

    // MARK: - Navigation

    func openManage() {
        push(.inviteeManageBooking(token: manageToken))
    }
}

#if DEBUG
extension InviteeConfirmedViewModel {
    static func previewConfirmed() -> InviteeConfirmedViewModel {
        make(status: "confirmed")
    }

    static func previewPending() -> InviteeConfirmedViewModel {
        make(status: "pending")
    }

    static func previewPaid() -> InviteeConfirmedViewModel {
        make(
            status: "confirmed",
            paymentJSON: #""payment":{"amount_total":4800,"currency":"usd","payment_status":"paid","paid_at":"2026-06-13T16:41:00Z"},"#
        )
    }

    static func previewDeposit() -> InviteeConfirmedViewModel {
        make(
            status: "confirmed",
            depositCents: 2000,
            paymentJSON: #""payment":{"amount_total":6000,"currency":"usd","payment_status":"paid","paid_at":"2026-06-13T16:41:00Z"},"#
        )
    }

    static func previewSending() -> InviteeConfirmedViewModel {
        make(status: "confirmed", paymentJSON: #""payment":{"amount_total":4800,"currency":"usd","payment_status":"processing"},"#)
    }

    private static func make(
        status: String,
        depositCents: Int? = nil,
        paymentJSON: String = ""
    ) -> InviteeConfirmedViewModel {
        // Paid-bearing previews must light the paid surface, which defaults OFF;
        // mirrors the InviteeReviewConfirm preview factory.
        if !paymentJSON.isEmpty { SchedulingFeatureFlags.paidEnabled = true }
        let viewModel = InviteeConfirmedViewModel(manageToken: "tok_preview", push: { _ in }, client: .shared)
        let depositField = depositCents.map { ",\"deposit_cents\":\($0)" } ?? ""
        let json = """
        {"booking":{"id":"b1","status":"\(
            status
        )","start_at":"2026-06-17T16:30:00Z","end_at":"2026-06-17T17:00:00Z",
        "invitee_timezone":"America/Los_Angeles","location_mode":"video"},
        "actions":{"can_cancel":true,"can_reschedule":true},
        \(paymentJSON)
        "eventType":{"id":"et1","name":"Intro call","slug":"intro","default_duration":30,"location_mode":"video"\(depositField)},
        "page":{"slug":"ada","title":"Maria Kessler","owner_type":"user","timezone":"America/Los_Angeles"}}
        """
        if let data = json.data(using: .utf8), let response = try? JSONDecoder().decode(ManageBookingResponse.self, from: data) {
            viewModel.response = response
            viewModel.state = .loaded
        }
        return viewModel
    }
}
#endif
