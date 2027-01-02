//
//  InviteeReviewConfirmViewModel+Pay.swift
//  Pantopus
//
//  Paying for a booking (business Wave C): the booking is made first and holds
//  the time for about half an hour, the card sheet takes the deposit or the
//  price, and the server says whether it is paid. Closing the sheet without
//  paying keeps the booking and the Pay button; it never makes a second one.
//

import Foundation

extension InviteeReviewConfirmViewModel {
    /// Money is asked for and this app takes none for bookings: it isn't booked here, so nobody holds a time they
    /// can't pay for.
    var cannotBePaidHere: Bool {
        !usesCredit && eventType?.isBookableHere == false
    }

    func sayItCannotBePaidHere() {
        inlineBanner = InlineBanner(
            tone: .warning,
            icon: .info,
            title: "This can't be booked in the app yet",
            message: "Message the business to set a time."
        )
    }

    /// Only the original review may open checkout or push the receipt after a booking is created.
    func receive(_ response: PublicBookingCreateResponse, event: PublicEventTypeView, visit: UUID) async {
        guard attempt.current else { return }
        guard matchesReview(response, event: event) else { return stopForReview(.checkOriginal) }
        if SchedulingFeatureFlags.paidEnabled, let secret = response.clientSecret, !secret.isEmpty {
            unpaidToken = response.manageToken
            unpaidBookingId = response.booking.id
            unpaidSecret = isBusiness ? nil : secret
            keepCoupon(response.couponReservationVersion)
            // Another tab was opened meanwhile: the card form doesn't open by itself, Pay waits here.
            guard paymentScreen.visit == visit else { return showUnpaid() }
            await pay(manageToken: response.manageToken, clientSecret: secret)
        } else if paymentScreen.visit == nil {
            receiptToken = response.manageToken
            returnToPicker(.refresh)
        } else {
            finish(manageToken: response.manageToken)
        }
    }

    /// Back on this screen: the booking was made without it, or its card was accepted in My bookings meanwhile.
    func showReceiptOnReturn() {
        guard paymentScreen.visit != nil else { return }
        if let receiptToken { return finish(manageToken: receiptToken) }
        guard state == .ready, let unpaidToken, let id = unpaidBookingId else { return }
        if AcceptedBookingPayments.shared.contains(id) { finish(manageToken: unpaidToken) }
    }

    /// Takes the payment for the booking that was just made (`clientSecret`), or asks the server again about one that
    /// is still unpaid before any card form opens.
    func pay(manageToken: String, clientSecret: String? = nil) async {
        guard attempt.current, let visit = paymentScreen.visit, let id = unpaidBookingId, unpaidToken == manageToken else { return }
        state = .confirming
        // Being paid from here on: leaving tells where the booking is. Only a card form closed unpaid lets the coupon go.
        let couponHold = BookingCoupon.shared.startPaying(pageSlug: slug, eventTypeSlug: eventTypeSlug)
        let payment = BookingPayment(manageToken: manageToken, client: client, bookingId: id) { [weak self] in
            guard let self else { return false }
            return paymentScreen.visit == visit && attempt.current && unpaidBookingId == id &&
                unpaidToken == manageToken && state == .confirming
        }
        let outcome = if let clientSecret {
            await payment.take(clientSecret: clientSecret)
        } else {
            await payment.finish(knownSecret: unpaidSecret)
        }
        guard payment.current else {
            // A cancelled check can leave this same review visible. Keep the booking and allow only a status check.
            if attempt.current, unpaidBookingId == id, unpaidToken == manageToken, state == .confirming {
                showChecking()
            }
            return
        }
        switch outcome {
        case .paid, .accepted:
            // Accepted and not heard of yet: the booking's own page says how it stands, and only asks.
            finish(manageToken: manageToken)
        case .left:
            keepCoupon(couponHold?.version)
            showUnpaid()
        case let .declined(message):
            keepCoupon(nil)
            show(title: "Your payment didn't go through", message: message)
        case let .closed(message):
            forgetUnpaid()
            show(title: "That time was let go", message: message)
            state = .timeReleased
        case let .refused(message), let .tryAgain(message):
            keepCoupon(nil)
            show(title: "Not paid yet", message: message)
        case .settling:
            showChecking()
        }
    }

    func finish(manageToken: String) {
        guard attempt.current else { return }
        forgetUnpaid()
        receiptToken = nil
        // The stack replaces the form with the receipt. A returning intake must not dismiss that receipt.
        attempt.returning = nil
        InviteeBookingDraftStore.shared.clear(slug: slug, eventTypeSlug: eventTypeSlug, start: draftStart)
        // Ready before D3 is pushed: its Done pops back onto this screen, which would otherwise stay in its shimmer.
        state = .ready
        push(.inviteeConfirmed(manageToken: manageToken))
    }

    /// The booking isn't paid: leaving lets it go, with the coupon, when `version` names its hold.
    private func keepCoupon(_ version: String?) {
        let coupons = BookingCoupon.shared
        coupons.booked(pageSlug: slug, eventTypeSlug: eventTypeSlug, unpaid: .init(version: version))
    }

    private func forgetUnpaid() {
        BookingCoupon.shared.settled(pageSlug: slug, eventTypeSlug: eventTypeSlug)
        unpaidBookingId = nil
        unpaidToken = nil
        unpaidSecret = nil
    }

    private func showUnpaid() {
        show(title: "Not paid yet", message: "This time can expire. Tap Pay to check availability and finish paying.")
    }

    /// The card may have been accepted: never "not paid", and the button only asks.
    private func showChecking() {
        settles = true
        show(title: "Checking your payment", message: BookingPayment.settlingWords)
    }

    private func show(title: String, message: String) {
        // A booking already exists. Back must skip its old intake, which would start another booking.
        returnToPicker(.refresh)
        state = .ready
        inlineBanner = InlineBanner(tone: .warning, icon: .clock, title: title, message: message)
    }
}
