//
//  BookingPayment.swift
//  Pantopus
//
//  Paying to keep a booking's time (business Wave C): the payment sheet, then
//  what the server heard. Used while booking, and for a booking its customer
//  left unpaid. Nothing here says a booking is paid; the server does.
//

import SwiftUI

/// One appearance of the screen that started a payment. A Task can retain its model after Back.
/// The card form is presented over it. Returning to the app from the bank is not a new appearance.
@MainActor
@Observable
final class BookingPaymentScreen {
    private(set) var visit: UUID? = UUID()

    func appear() {
        if visit == nil { visit = UUID() }
    }

    func leave() {
        visit = nil
    }
}

extension View {
    /// `shown` runs each time the screen is shown, also when its tab is picked again.
    func bookingPaymentScreen(_ screen: BookingPaymentScreen, shown: (@MainActor () -> Void)? = nil) -> some View {
        onAppear {
            screen.appear()
            shown?()
        }
        .onDisappear { screen.leave() }
    }
}

/// Bookings whose card was accepted while this app runs. Until the server has heard of it, no screen says they are
/// unpaid or offers to pay for them again: it only asks the server. Only a clear answer takes one out: the server let
/// it go, or asks for a card again after asking Stripe. "Not paid" alone, an error or no answer leaves it in.
@MainActor
@Observable
final class AcceptedBookingPayments {
    static let shared = AcceptedBookingPayments()
    private var bookingIds: Set<String> = []

    func add(_ bookingId: String) {
        bookingIds.insert(bookingId)
    }

    func remove(_ bookingId: String) {
        bookingIds.remove(bookingId)
    }

    func contains(_ bookingId: String) -> Bool {
        bookingIds.contains(bookingId)
    }
}

@MainActor
struct BookingPayment {
    enum Outcome: Equatable {
        case paid
        /// The card was accepted and the server hasn't heard yet: the booking's own page says how it stands.
        case accepted
        /// The payment sheet was closed and the server reports unpaid. The hold can expire.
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

    /// What asking about a payment that was made found.
    enum Answer: Equatable {
        /// Paid, or not heard yet, or not known: the booking, read again, says it.
        case heard
        /// Stripe has no payment after all, and the booking can still be paid for.
        case unpaid
        case closed(message: String)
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
    let bookingId: String
    let stillShown: @MainActor @Sendable () -> Bool

    private let session = AuthManager.shared.requestSessionGeneration

    var current: Bool {
        !Task.isCancelled && session == AuthManager.shared.requestSessionGeneration && stillShown()
    }

    private func checkDispatch() throws {
        guard current else { throw CancellationError() }
    }

    /// For a booking left unpaid: the server says each time what it is paid with. `knownSecret` is for a person's or a
    /// home's booking, whose way to pay the server gives only once.
    func finish(knownSecret: String? = nil) async -> Outcome {
        if let knownSecret { return await takeAgain(clientSecret: knownSecret) }
        do {
            let answer = try await wayToPay()
            guard current, answer.booking.id == bookingId else { return .tryAgain(message: Self.notStarted) }
            if answer.paid == true { return .paid }
            guard answer.paid == false, let secret = answer.clientSecret, !secret.isEmpty else {
                return .tryAgain(message: Self.notStarted)
            }
            return await take(clientSecret: secret)
        } catch let error as SchedulingError {
            return Self.refusal(error)
        } catch {
            return .tryAgain(message: Self.notStarted)
        }
    }

    /// The host may have turned the booking down since, and its payment can still be open at Stripe: a card would be held
    /// for nothing. Only a booking that the server says stands unpaid opens the card form again.
    private func takeAgain(clientSecret: String) async -> Outcome {
        switch await confirm() {
        case .paid:
            return .paid
        case let .closed(message):
            return .closed(message: message ?? Self.noLongerAvailable)
        case .notPaid:
            if AcceptedBookingPayments.shared.contains(bookingId) { return .accepted }
            return await take(clientSecret: clientSecret)
        case .nothing:
            return .tryAgain(message: "We couldn't check this booking, so the card form didn't open. Try again in a moment.")
        }
    }

    /// The payment sheet, for a payment that is ready.
    func take(clientSecret: String) async -> Outcome {
        guard current else { return .tryAgain(message: Self.notStarted) }
        let sheet = await CheckoutCoordinator().present(
            PaymentIntentSheetParams(clientSecret: clientSecret, paymentIntentId: nil)
        )
        // Kept first, also when this screen was left meanwhile: nobody is asked to pay for it twice.
        if case .paid = sheet { AcceptedBookingPayments.shared.add(bookingId) }
        // A dismissed sheet may belong to a signed-out account or to an appointment no longer on screen.
        guard current else { return .settling }
        let heard = await confirm()
        guard current else { return .settling }
        switch (heard, sheet) {
        case let (.closed(message), .paid):
            return .closed(message: message ?? Self.noLongerAvailable)
        case let (.closed(message), _):
            return .closed(message: message ?? "It wasn't paid for in time. Pick a time again.")
        case (.paid, _):
            return .paid
        case (_, .paid):
            // A card result alone never says paid: it opens the same booking's page, which asks the server.
            return .accepted
        case let (_, .declined(message)), let (_, .failed(message)):
            return .declined(message: message)
        case (.notPaid, _):
            return .left
        case (.nothing, _):
            return .tryAgain(message: "Couldn't check your payment. Check your connection and try again.")
        }
    }

    /// After the card went through: has the server ask Stripe again. What it then says is read from the booking.
    /// "Not paid" can mean not heard yet, so for an accepted card the way to pay is asked too. No card form opens here.
    func askAgain() async -> Answer {
        switch await confirm() {
        case let .closed(message):
            return .closed(message: message ?? Self.noLongerAvailable)
        case .notPaid where AcceptedBookingPayments.shared.contains(bookingId):
            return await asksForCard()
        case .paid, .notPaid, .nothing:
            return .heard
        }
    }

    private func asksForCard() async -> Answer {
        do {
            _ = try await wayToPay()
            return AcceptedBookingPayments.shared.contains(bookingId) ? .heard : .unpaid
        } catch let SchedulingError.conflict("BOOKING_CLOSED", message) {
            return .closed(message: message ?? Self.noLongerAvailable)
        } catch {
            return .heard
        }
    }

    /// The server asks Stripe first. It answers with a way to pay only when Stripe needs a card again, which ends what
    /// this app remembered of the card; a payment still going through is refused instead. The booking's stored payment
    /// status doesn't say it: a card declined before the accepted one leaves `authorization_failed` there.
    private func wayToPay() async throws -> BookingPayResponse {
        let wasAccepted = AcceptedBookingPayments.shared.contains(bookingId)
        try checkDispatch()
        do {
            let answer: BookingPayResponse = try await client.request(
                ServiceBookingEndpoints.pay(manageToken: manageToken) { try checkDispatch() }
            )
            if wasAccepted, answer.booking.id == bookingId, answer.paid == false, answer.clientSecret?.isEmpty == false {
                AcceptedBookingPayments.shared.remove(bookingId)
            }
            return answer
        } catch let error as SchedulingError {
            if error.code == "BOOKING_CLOSED" { AcceptedBookingPayments.shared.remove(bookingId) }
            throw error
        }
    }

    private static let noLongerAvailable = "This booking is no longer available."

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
            try checkDispatch()
            let answer: BookingPaymentConfirmResponse = try await client.request(
                ServiceBookingEndpoints.confirmPayment(manageToken: manageToken) { try checkDispatch() }
            )
            guard current, answer.booking.id == bookingId, let paid = answer.paid else { return .nothing }
            return paid ? .paid : .notPaid
        } catch let SchedulingError.conflict(code, message) {
            switch code {
            case "PAYMENT_NOT_COMPLETE": return .notPaid
            case "BOOKING_CLOSED":
                AcceptedBookingPayments.shared.remove(bookingId)
                return .closed(message: message)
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
