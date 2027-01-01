//
//  InviteeReviewConfirmViewModel.swift
//  Pantopus
//
//  D2 Review & Confirm / Checkout (Stream I6). The final summary before commit.
//  Reads the D1 draft from the in-session draft store, renders who/what/when/
//  where (+ the price block when priced and the paid flag is on), and commits
//  the booking via `POST /api/public/book/:slug/:eventTypeSlug`.
//
//  On success it routes to D3 (Confirmed), which carries the one-time
//  `manageToken` in its route. A 409 surfaces the Foundation `SlotTakenSheet`
//  with the backend's nearest open times — never a dead end. Paid surfaces stay
//  behind `SchedulingFeatureFlags.paidEnabled` + Stripe TEST mode (settlement is
//  deferred server-side → D3 shows a processing/pending receipt).
//

import SwiftUI

@Observable
@MainActor
final class InviteeReviewConfirmViewModel {
    enum State: Equatable {
        case loading
        case ready
        case confirming
        case checkOriginal
        case providerChanged
        case invitationChanged
        case termsChanged
        case timeReleased
        case error(message: String)

        var needsNewReview: Bool {
            self == .termsChanged || self == .timeReleased
        }
    }

    // Route payload
    let attempt: InviteeBookingAttempt
    let slug: String
    let eventTypeSlug: String
    let tz: String

    /// The intake draft stays keyed to the original time, even after a conflict.
    let draftStart: String
    private(set) var bookingStart: String

    let push: @MainActor (SchedulingRoute) -> Void
    let client: SchedulingClient
    let paymentScreen = BookingPaymentScreen()

    var state: State = .loading
    /// Made and waiting to be paid for (`InviteeReviewConfirmViewModel+Pay.swift`).
    var unpaidToken: String?
    var unpaidBookingId: String?
    /// What a person's or a home's booking is paid with: the server says it again only for a business's.
    var unpaidSecret: String?
    /// Booked, with nothing to pay, while another tab was open: its receipt is shown on return.
    var receiptToken: String?
    /// Its payment is still going through (`PAYMENT_IN_PROGRESS`): the button is Check again.
    var settles = false
    private(set) var eventType: PublicEventTypeView?
    private(set) var page: PublicPageView?
    private(set) var draft = InviteeBookingDraft()
    /// Who the customer picked to do it; nil is anyone.
    private(set) var host: BookingHostDTO?
    /// The package of theirs that can pay for it (`InviteeReviewConfirmViewModel+Credits.swift`), and whether it does.
    var credit: PackageCreditDTO?
    var usesCredit = false
    /// Their packages are being read: the button waits, so what it does never changes under a tap.
    var waitsForCredits = false

    // Transient (over .ready)
    var showSlotTakenSheet = false
    private(set) var slotTakenAlternatives: [SchedulingSlotAlternative] = []
    private(set) var slotTakenActive = false
    var inlineBanner: InlineBanner?
    /// The last try has no answer yet, or none arrived: the same request again finds the booking it made.
    private(set) var asksAgain = false
    /// The server's words for a time that is gone.
    private var slotTakenMessage: String?
    var showPolicySheet = false

    /// A transient inline banner shown above the summary.
    struct InlineBanner {
        let tone: ConfirmBanner.Tone
        let icon: PantopusIcon
        let title: String
        let message: String?
    }

    private var didLoad = false

    init(
        slug: String,
        eventTypeSlug: String,
        start: String,
        tz: String,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient
    ) {
        self.slug = slug
        self.eventTypeSlug = eventTypeSlug
        attempt = InviteeBookingDraftStore.shared.attempt(slug: slug, eventTypeSlug: eventTypeSlug, start: start)
        draftStart = start
        bookingStart = start
        self.tz = tz
        self.push = push
        self.client = client
    }

    // MARK: - Derived presentation

    var accent: Color {
        DiscoveryTheme.accent(forOwnerType: page?.ownerType)
    }

    var avatarColors: [Color] {
        DiscoveryTheme.avatarColors(forOwnerType: page?.ownerType)
    }

    /// Paid surfaces only appear with the flag on, for what is paid now. A business's service says what that is (its
    /// price can also be paid after the visit); a person's or a home's is the event's own price.
    var showsPaidSurfaces: Bool {
        // A session of a package pays for it: there is nothing to charge.
        guard SchedulingFeatureFlags.paidEnabled, !usesCredit else { return false }
        return eventType?.payNowText != nil || (!isBusiness && (eventType?.priceCents ?? 0) > 0)
    }

    var isBusiness: Bool {
        page?.ownerType?.lowercased() == "business"
    }

    /// Something is left to pay after what is paid now.
    var isDeposit: Bool {
        guard !isBusiness else { return eventType?.balanceText != nil }
        let deposit = eventType?.depositCents ?? 0
        return deposit > 0 && deposit < (eventType?.priceCents ?? 0)
    }

    /// What is paid now: the server's words for a business's service.
    var dueNowLabel: String {
        if let text = eventType?.payNowText { return text }
        let cents = isDeposit ? eventType?.depositCents : eventType?.priceCents
        return ConfirmFormat.money(cents: cents ?? 0, currency: eventType?.currency)
    }

    /// What is left for later; nil when it is all paid now.
    var balanceLabel: String? {
        guard isDeposit, let event = eventType else { return nil }
        return event.balanceText
            ?? ConfirmFormat.money(cents: (event.priceCents ?? 0) - (event.depositCents ?? 0), currency: event.currency)
    }

    /// The row above the total (the JSX `TotalsBox` rows): the service, and what it costs.
    var priceRow: (label: String, amount: String)? {
        guard let event = eventType else { return nil }
        // A business's service: the server's words for the price, like every other amount of it here.
        let price = (isBusiness ? event.priceText : nil)
            ?? ConfirmFormat.money(cents: event.priceCents ?? 0, currency: event.currency)
        return ("\(event.name) · \(EdgeFormat.duration(event.bookingDuration))", price)
    }

    var summary: BookingSummary {
        let duration = eventType?.bookingDuration ?? 30
        let endAtISO = SchedulingTime.parseUTC(bookingStart).map { endISO(for: $0, durationMin: duration) }
        let place = BookingPlace.line(
            whereText: eventType?.whereText,
            ownerType: page?.ownerType,
            mode: eventType?.locationMode,
            detail: eventType?.locationDetail,
            usualSub: "Join details are sent after you book."
        )
        let guests = draft.guests
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        return BookingSummary(
            initials: ConfirmFormat.initials(from: page?.title),
            avatarColors: avatarColors,
            accent: accent,
            eventName: eventType?.name ?? "Booking",
            hostName: page?.title,
            pillarTitle: ConfirmPillar.title(forOwnerType: page?.ownerType),
            dateLine: ConfirmFormat.dayAndTime(startUTC: bookingStart, endUTC: endAtISO, tz: tz),
            tzLabel: ConfirmFormat.tzChipLabel(tz: tz, at: SchedulingTime.parseUTC(bookingStart) ?? Date()),
            locationTitle: place.title,
            locationSub: draft.address.isEmpty ? place.sub : draft.address,
            locationIcon: place.icon,
            attendeePrimary: otherRecipient ? draft.fullName : "\(draft.fullName) (you)",
            attendeeSecondary: guests.isEmpty ? nil : "+ \(guests.joined(separator: ", "))",
            answers: answerPairs()
        )
    }

    /// The host says yes to each booking of this.
    var asksApproval: Bool {
        eventType?.requiresApproval == true
    }

    var ctaLabel: String {
        if settles { return "Check again" }
        if asksAgain { return "Try again" }
        guard showsPaidSurfaces else {
            if asksApproval { return "Send request" }
            return usesCredit ? "Book with 1 session" : "Confirm booking"
        }
        return unpaidToken == nil ? "Pay \(dueNowLabel) & book" : "Pay \(dueNowLabel)"
    }

    var ctaIcon: PantopusIcon {
        if asksAgain { return .rotateCw }
        return showsPaidSurfaces ? .lock : .check
    }

    var refundSummary: String {
        if let window = eventType?.cancellationWindowMin, window > 0 {
            let hours = max(1, window / 60)
            return "Free cancellation up to \(hours)h before."
        }
        return "Review the host's cancellation policy."
    }

    var policyDisplay: CancellationPolicyDisplay {
        let windowHours = (eventType?.cancellationWindowMin).flatMap { $0 > 0 ? max(1, $0 / 60) : nil }
        return CancellationPolicyDisplay(
            name: eventType?.name,
            freeCancellationWindow: windowHours.map { "\($0) hours before" },
            refundAfterCutoff: refundCopy(for: eventType?.refundPolicy),
            depositNonRefundable: (eventType?.depositRefundable == false) && (eventType?.depositCents ?? 0) > 0,
            rescheduleCutoff: (eventType?.rescheduleCutoffMin).map { "Up to \(max(1, $0 / 60))h before" }
        )
    }

    // MARK: - Loading

    func load() async {
        guard attempt.current, !didLoad else { return }
        didLoad = true
        if attempt.returning != nil {
            state = .checkOriginal
            return
        }
        host = InviteeBookingDraftStore.shared.pick(slug: slug, eventTypeSlug: eventTypeSlug, start: draftStart)?.host
        defer {
            waitsForCredits = mayHaveCredits
            Task { await readCredits() }
        }
        if let context = InviteeBookingDraftStore.shared.context(slug: slug, eventTypeSlug: eventTypeSlug, start: draftStart) {
            eventType = context.eventType
            page = context.page
            draft = context.draft
            host = context.host
            state = .ready
        } else if slug == OneOffBooking.slug {
            stopForReview(.invitationChanged)
        } else {
            await fetchContext()
        }
    }

    /// Degraded deep-link entry (no draft) — fetch the event type so the summary
    /// still renders; the booker is sent back to D1 to enter their details.
    private func fetchContext() async {
        state = .loading
        do {
            let view: PublicBookView = try await client.request(SchedulingPublicEndpoints.bookPage(slug: slug))
            page = view.page
            eventType = view.eventTypes.first { $0.slug == eventTypeSlug }
            if eventType == nil {
                state = .error(message: "This booking type isn't available")
            } else {
                state = .ready
            }
        } catch let error as SchedulingError {
            state = .error(message: error.userMessage ?? "Something went wrong. Try again.")
        } catch {
            state = .error(message: "Something went wrong. Try again.")
        }
    }

    func refresh() async {
        didLoad = false
        await load()
    }

    // MARK: - Confirm

    func confirm() async {
        guard attempt.current, let visit = paymentScreen.visit, state == .ready, !slotTakenActive, let event = eventType,
              !needsDetails, canSubmit(event) else { return }
        inlineBanner = nil
        asksAgain = false
        guard !cannotBePaidHere else { return sayItCannotBePaidHere() }
        // Its payment is still going through: the booking's own page asks the server again; nothing is paid twice.
        if settles, let unpaidToken {
            settles = false
            return finish(manageToken: unpaidToken)
        }
        // Already made, and only waiting to be paid for.
        if let unpaidToken { return await pay(manageToken: unpaidToken, clientSecret: unpaidSecret) }
        state = .confirming
        var request = PublicBookingCreateRequest(
            startAt: bookingStart,
            name: draft.fullName,
            email: draft.email,
            durationMin: event.bookingDuration,
            phone: draft.phone(forPhoneQuestionId: phoneQuestionKey()),
            timezone: tz,
            answers: draft.answersJSON(event.questions ?? []),
            address: event.addressNeeded == true ? draft.address : nil
        )
        request.requestedHostId = host?.id
        request.expectedActorId = attempt.expectedActorId
        request.termsRevision = event.termsRevision
        if usesCredit {
            request.creditId = credit?.id
        } else {
            // A local offer's coupon opened this booking (Wave E): it comes off the price at payment.
            request.offerRedemptionId = BookingCoupon.shared.coupon(pageSlug: slug, eventTypeSlug: eventTypeSlug)?.redemptionId
        }
        do {
            let response: PublicBookingCreateResponse = try await client.request(
                SchedulingPublicEndpoints.createBooking(
                    slug: slug,
                    eventTypeSlug: eventTypeSlug,
                    request,
                    signedIn: attempt.signedIn
                ) { [attempt, paymentScreen] in
                    guard paymentScreen.visit == visit else { throw CancellationError() }
                    try attempt.checkDispatch()
                }
            )
            await receive(response, event: event, visit: visit)
        } catch let error as SchedulingError {
            if attempt.current { handle(error) }
        } catch {
            guard attempt.current else { return }
            state = .ready
            heardNothing()
        }
    }
}

private extension InviteeReviewConfirmViewModel {
    func handle(_ error: SchedulingError) {
        state = .ready
        if reviewRequired(after: error) { return }
        if usesCredit, let code = error.code, Self.creditRefusals.contains(code) {
            creditRefused(error.userMessage)
            return
        }
        switch error {
        case .conflict("BOOKING_CHANGED", _), .slotConflict("BOOKING_CHANGED", _, _), .decoding:
            stopForReview(.checkOriginal)
        case .unknown("HOST_NOT_OFFERED", _), .conflict("HOST_UNAVAILABLE", _):
            stopForReview(.providerChanged)
        case let .slotConflict(_, message, alternatives):
            slotTakenAlternatives = slug == OneOffBooking.slug ? [] : alternatives
            slotTakenMessage = message
            slotTakenActive = true
            returnToPicker(.taken(bookingStart))
        case .transport, .server:
            heardNothing()
        case let .conflict(code, message):
            if code == "BOOKING_IN_PROGRESS" {
                // Their own booking is still being made: never "that time was taken".
                asksAgain = true
                inlineBanner = InlineBanner(
                    tone: .info,
                    icon: .clock,
                    title: "Almost there",
                    message: message ?? "We're still booking this. Please try again in a moment."
                )
            } else if code == "PAGE_PAUSED" {
                inlineBanner = InlineBanner(
                    tone: .warning,
                    icon: .pause,
                    title: "This page paused bookings",
                    message: message ?? "The host isn't accepting bookings right now."
                )
            } else {
                inlineBanner = InlineBanner(
                    tone: .warning,
                    icon: .alertTriangle,
                    title: "Couldn't confirm your booking",
                    message: message
                )
            }
        case let .validation(message, _):
            refuse(title: "Check your details", message: message ?? "Some required details are missing.")
        case let .unknown(code, message) where ["ADDRESS_REQUIRED", "ADDRESS_TOO_LONG"].contains(code):
            refuse(title: "Check your details", message: message)
        default:
            refuse(title: "Couldn't confirm your booking", message: error.userMessage)
        }
    }

    func refuse(title: String, message: String?) {
        inlineBanner = InlineBanner(tone: .error, icon: .alertTriangle, title: title, message: message)
    }

    /// The answer was lost, so it isn't known whether it's booked. Signed in, sending it again finds the booking it made.
    func heardNothing() {
        asksAgain = true
        refuse(
            title: "Couldn't confirm your booking",
            message: attempt.signedIn && !otherRecipient
                ? "We couldn't hear back. Try again: you won't be booked twice."
                : "We couldn't hear back. Check the booking email before trying again."
        )
    }
}

extension InviteeReviewConfirmViewModel {
    var needsDetails: Bool {
        draft.fullName.isEmpty || draft.email.isEmpty
    }

    // MARK: - Slot-taken recovery

    func presentSlotTaken() {
        showSlotTakenSheet = true
    }

    /// A time row updates the review. Only the separate confirmation button can book it.
    func selectAlternative(_ alternative: SchedulingSlotAlternative) {
        guard slug != OneOffBooking.slug, attempt.current, showSlotTakenSheet, slotTakenActive,
              state == .ready, unpaidToken == nil, !settles,
              slotTakenAlternatives.contains(alternative), let eventType else { return }
        guard let start = SchedulingTime.parseUTC(alternative.start), start > Date(),
              let end = SchedulingTime.parseUTC(alternative.end),
              end.timeIntervalSince(start) == TimeInterval(eventType.bookingDuration) * 60 else {
            slotTakenAlternatives.removeAll { $0 == alternative }
            return
        }
        showSlotTakenSheet = false
        slotTakenActive = false
        slotTakenAlternatives = []
        bookingStart = alternative.start
        inlineBanner = InlineBanner(
            tone: .info,
            icon: .clock,
            title: "Review your new time",
            message: "Check the start and finish before you confirm."
        )
    }

    var slotTakenLabel: String? {
        ConfirmFormat.dayAndTime(startUTC: bookingStart, endUTC: nil, tz: tz)
    }

    var slotTakenTitle: String {
        "This time isn’t available anymore"
    }

    var slotTakenBannerBody: String {
        if attempt.signedIn, !otherRecipient { return "This attempt didn’t book or charge you. Choose another time." }
        return slotTakenMessage ?? "If you just booked this time, check the booking email before choosing another."
    }
}

#if DEBUG
extension InviteeReviewConfirmViewModel {
    static func previewFree() -> InviteeReviewConfirmViewModel {
        make(priceCents: nil)
    }

    static func previewPaid() -> InviteeReviewConfirmViewModel {
        SchedulingFeatureFlags.paidEnabled = true
        return make(priceCents: 4800)
    }

    private static func make(priceCents: Int?) -> InviteeReviewConfirmViewModel {
        let viewModel = InviteeReviewConfirmViewModel(
            slug: "ada",
            eventTypeSlug: "intro",
            start: "2026-06-17T16:30:00Z",
            tz: "America/Los_Angeles",
            push: { _ in },
            client: .shared
        )
        let priceJSON = priceCents.map { ", \"price_cents\": \($0), \"currency\": \"usd\"" } ?? ""
        let json = """
        {"page":{"slug":"ada","title":"Maria Kessler","owner_type":"user"},
        "status":"active",
        "eventTypes":[{"id":"et1","name":"Intro call","slug":"intro",
        "default_duration":30,"location_mode":"video",
        "cancellation_window_min":1440\(priceJSON)}]}
        """
        if let data = json.data(using: .utf8), let view = try? JSONDecoder().decode(PublicBookView.self, from: data) {
            viewModel.page = view.page
            viewModel.eventType = view.eventTypes.first
        }
        viewModel.draft = InviteeBookingDraft(firstName: "Maya", lastName: "Chen", email: "maya.chen@gmail.com")
        viewModel.state = .ready
        return viewModel
    }
}
#endif
