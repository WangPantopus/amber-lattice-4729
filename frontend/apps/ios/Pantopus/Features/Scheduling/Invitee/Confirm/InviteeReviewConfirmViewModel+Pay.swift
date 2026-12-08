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
    /// A booking that is made and waits to be paid for.
    struct UnpaidBooking: Equatable {
        let manageToken: String
        let clientSecret: String
    }

    private enum PaymentAnswer {
        case paid
        case notPaid
        /// It was let go: they took too long.
        case closed(message: String?)
        case unknown
    }

    /// A booking is tied to the account only when its token goes with it.
    var isSignedIn: Bool {
        if case .signedIn = AuthManager.shared.state { return true }
        return false
    }

    /// Money is asked for and this app takes none for bookings: it isn't booked here, so nobody holds a time they
    /// can't pay for.
    var cannotBePaidHere: Bool {
        !SchedulingFeatureFlags.paidEnabled && (eventType?.payNowText != nil || (eventType?.payNowCents ?? 0) > 0)
    }

    func sayItCannotBePaidHere() {
        inlineBanner = InlineBanner(
            tone: .warning,
            icon: .info,
            title: "This can't be booked in the app yet",
            message: "Message the business to set a time."
        )
    }

    func pay(_ booking: UnpaidBooking) async {
        state = .confirming
        let outcome = await CheckoutCoordinator().present(
            PaymentIntentSheetParams(clientSecret: booking.clientSecret, paymentIntentId: nil)
        )
        switch await (confirmPayment(booking.manageToken), outcome) {
        case let (.closed(message), _):
            unpaid = nil
            show(title: "That time was let go", message: message ?? "It wasn't paid for in time. Pick a time again.")
        case (.paid, _), (_, .paid):
            // The card went through: whatever the server has heard so far, the confirmed screen reads it.
            finish(manageToken: booking.manageToken)
        case let (_, .declined(message)), let (_, .failed(message)):
            show(title: "Your payment didn't go through", message: message)
        case (.notPaid, _):
            show(title: "Your time is held", message: "Pay within half an hour to keep it. Nothing has been charged.")
        case (.unknown, _):
            show(title: "Couldn't check your payment", message: "Check your connection and try again.")
        }
    }

    func finish(manageToken: String) {
        unpaid = nil
        InviteeBookingDraftStore.shared.clear(slug: slug, eventTypeSlug: eventTypeSlug, start: bookingStart)
        // Ready before D3 is pushed: its Done pops back onto this screen, which would otherwise stay in its shimmer.
        state = .ready
        push(.inviteeConfirmed(manageToken: manageToken))
    }

    private func confirmPayment(_ token: String) async -> PaymentAnswer {
        do {
            let answer: BookingPaymentConfirmResponse = try await client.request(
                ServiceBookingEndpoints.confirmPayment(manageToken: token)
            )
            return answer.paid == false ? .notPaid : .paid
        } catch let SchedulingError.conflict(code, message) {
            switch code {
            case "PAYMENT_NOT_COMPLETE": return .notPaid
            case "BOOKING_CLOSED": return .closed(message: message)
            default: return .unknown
            }
        } catch {
            return .unknown
        }
    }

    private func show(title: String, message: String) {
        state = .ready
        inlineBanner = InlineBanner(tone: .warning, icon: .clock, title: title, message: message)
    }
}
