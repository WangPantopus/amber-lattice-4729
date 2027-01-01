//
//  BookingPayment.swift
//  Pantopus
//
//  Paying to keep a booking's time (business Wave C): the payment sheet, then
//  what the server heard. Used while booking, and for a booking its customer
//  left unpaid. Nothing here says a booking is paid; the server does.
//

import Foundation

@MainActor
struct BookingPayment {
    enum Outcome: Equatable {
        case paid
        /// The payment sheet was closed: nothing was charged, and the time is still held.
        case left
        case declined(message: String)
        /// It was cancelled, or its time was let go.
        case closed(message: String)
        case refused(message: String)
        /// Not known, or not just now. Asking again is safe.
        case tryAgain(message: String)
        /// The payment is still going through: only asking the server again ("Check again") is offered.
        case settling
    }

    /// Under Pay while a payment settles (the founder's words, Dec 8).
    static let settlingWords =
        "We haven't heard back about your payment yet. Check again in a moment — you won't be charged twice."

    private enum Heard {
        case paid
        case notPaid
        case closed(message: String?)
        case nothing
    }

    let manageToken: String
    let client: SchedulingClient

    /// For a booking left unpaid: the server says each time what it is paid with.
    func finish() async -> Outcome {
        do {
            let session = AuthManager.shared.requestSessionGeneration
            let answer: BookingPayResponse = try await client.request(ServiceBookingEndpoints.pay(manageToken: manageToken))
            try AuthManager.shared.requireRequestSession(session)
            if answer.paid == true { return .paid }
            guard let secret = answer.clientSecret, !secret.isEmpty else { return .tryAgain(message: Self.notStarted) }
            return await take(clientSecret: secret)
        } catch let error as SchedulingError {
            return Self.refusal(error)
        } catch {
            return .tryAgain(message: Self.notStarted)
        }
    }

    /// The payment sheet, for a payment that is ready.
    func take(clientSecret: String) async -> Outcome {
        let sheet = await CheckoutCoordinator().present(
            PaymentIntentSheetParams(clientSecret: clientSecret, paymentIntentId: nil)
        )
        switch await (confirm(), sheet) {
        case let (.closed(message), _):
            return .closed(message: message ?? "It wasn't paid for in time. Pick a time again.")
        case (.paid, _), (_, .paid):
            // The card went through: whatever the server has heard so far, the booking's own screen reads it.
            return .paid
        case let (_, .declined(message)), let (_, .failed(message)):
            return .declined(message: message)
        case (.notPaid, _):
            return .left
        case (.nothing, _):
            return .tryAgain(message: "Couldn't check your payment. Check your connection and try again.")
        }
    }

    /// After the card went through: has the server ask Stripe again. What it then says is read from the booking.
    func askAgain() async {
        _ = await confirm()
    }

    private static let notStarted = "Couldn't start your payment. Try again."

    private static func refusal(_ error: SchedulingError) -> Outcome {
        switch error {
        case let .conflict("BOOKING_CLOSED", message):
            .closed(message: message ?? "It wasn't paid for in time. Pick a time again.")
        case .conflict("PAYMENT_IN_PROGRESS", _):
            .settling
        case .transport, .decoding, .server:
            .tryAgain(message: error.userMessage ?? notStarted)
        case .notFound:
            .refused(message: "This booking's link doesn't work any more.")
        default:
            .refused(message: error.userMessage ?? notStarted)
        }
    }

    private func confirm() async -> Heard {
        do {
            let answer: BookingPaymentConfirmResponse = try await client.request(
                ServiceBookingEndpoints.confirmPayment(manageToken: manageToken)
            )
            return answer.paid == false ? .notPaid : .paid
        } catch let SchedulingError.conflict(code, message) {
            switch code {
            case "PAYMENT_NOT_COMPLETE": return .notPaid
            case "BOOKING_CLOSED": return .closed(message: message)
            default: return .nothing
            }
        } catch {
            return .nothing
        }
    }
}

extension BookingMoneyDTO {
    /// "$60.00": what their customer can pay now to keep the time. Nil where the server doesn't say so, and while this
    /// app takes no money for bookings.
    var payNow: String? {
        SchedulingFeatureFlags.paidEnabled ? payNowText : nil
    }

    /// There is something to pay: to keep the time, or a bill.
    var waitsToBePaid: Bool {
        payNow != nil || payPlace != nil
    }
}
