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

    /// Takes the payment for the booking that was just made (`clientSecret`), or asks the server again what one that
    /// is still unpaid is paid with.
    func pay(manageToken: String, clientSecret: String? = nil) async {
        guard attempt.current else { return }
        state = .confirming
        let payment = BookingPayment(manageToken: manageToken, client: client)
        let outcome = if let clientSecret {
            await payment.take(clientSecret: clientSecret)
        } else {
            await payment.finish()
        }
        guard attempt.current else { return }
        switch outcome {
        case .paid:
            finish(manageToken: manageToken)
        case .left:
            show(title: "Your time is held", message: "Pay within half an hour to keep it. Nothing has been charged.")
        case let .declined(message):
            show(title: "Your payment didn't go through", message: message)
        case let .closed(message):
            unpaidToken = nil
            show(title: "That time was let go", message: message)
            state = .timeReleased
        case let .refused(message), let .tryAgain(message):
            show(title: "Not paid yet", message: message)
        case .settling:
            settles = true
            show(title: "Not paid yet", message: BookingPayment.settlingWords)
        }
    }

    func finish(manageToken: String) {
        guard attempt.current else { return }
        unpaidToken = nil
        // The stack replaces the form with the receipt. A returning intake must not dismiss that receipt.
        attempt.returning = nil
        InviteeBookingDraftStore.shared.clear(slug: slug, eventTypeSlug: eventTypeSlug, start: draftStart)
        // Ready before D3 is pushed: its Done pops back onto this screen, which would otherwise stay in its shimmer.
        state = .ready
        push(.inviteeConfirmed(manageToken: manageToken))
    }

    private func show(title: String, message: String) {
        // A booking already exists. Back must skip its old intake, which would start another booking.
        returnToPicker(.refresh)
        state = .ready
        inlineBanner = InlineBanner(tone: .warning, icon: .clock, title: title, message: message)
    }
}
