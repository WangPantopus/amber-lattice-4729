//
//  InviteeManageBookingViewModel+Pay.swift
//  Pantopus
//
//  The money of a customer's booking (business Wave C): paying for one that
//  was left unpaid (a declined card, a closed payment sheet, a closed app), and
//  what cancelling gives back. The server says all of it.
//

import Foundation

extension InviteeManageBookingViewModel {
    /// "Pay $60.00", while their own booking waits to be paid for; "Check again" while its payment settles.
    var payNow: BookingPayNow? {
        guard !paymentClosed, let visit = paymentScreen.visit, let booking = response?.booking, let amount = response?.money?.payNow,
              let session = paymentSession, session == AuthManager.shared.requestSessionGeneration else { return nil }
        let payment = BookingPayment(manageToken: token, client: client, bookingId: booking.id) { [weak self] in
            guard let self else { return false }
            return paymentScreen.visit == visit && !paymentClosed && state == .loaded && session == paymentSession &&
                response?.booking == booking && response?.money?.payNow == amount
        }
        let accepted = AcceptedBookingPayments.shared.contains(booking.id)
        let onlyAsks = checksAgain || accepted
        let title = onlyAsks ? "Check again" : paysAgain ? "Try again" : "Pay \(amount)"
        return BookingPayNow(
            title: title,
            isPaying: isPaying,
            words: accepted ? "Checking your payment" : nil
        ) { [weak self] in
            guard let self, !isPaying, payment.current else { return }
            if onlyAsks { await checkAgain(payment) } else { await pay(payment) }
        }
    }

    private func pay(_ payment: BookingPayment) async {
        isPaying = true
        payError = nil
        paysAgain = false
        defer { isPaying = false }
        let outcome = await payment.finish()
        guard payment.current else { return }
        switch outcome {
        case .paid, .accepted:
            await reread()
            await waitUntilHeard(payment)
            return
        case .left:
            break
        case let .closed(message):
            closePayment(message)
        case let .declined(message), let .refused(message):
            payError = message
        case let .tryAgain(message):
            payError = message
            paysAgain = true
        case .settling:
            settles()
        }
        await reread()
    }

    /// Even if the next read fails, never offer this released time for payment again.
    private func closePayment(_ message: String) {
        paymentClosed = true
        checksAgain = false
        paysAgain = false
        payError = message
    }

    /// While a payment settles, Pay only asks the server again: the card sheet never opens, so nothing is paid twice.
    private func checkAgain(_ payment: BookingPayment) async {
        isPaying = true
        defer { isPaying = false }
        await checkPayment(payment)
    }

    /// False once there is nothing more to wait for.
    @discardableResult
    private func checkPayment(_ payment: BookingPayment) async -> Bool {
        let answer = await payment.askAgain()
        guard payment.current else { return false }
        switch answer {
        case .heard:
            break
        case .unpaid:
            // Stripe has no payment after all: Pay is offered again.
            checksAgain = false
            paysAgain = true
            payError = "Your payment didn't go through. This time can expire, so pay again to keep it."
        case let .closed(message):
            closePayment(message)
        }
        await reread()
        return answer == .heard
    }

    /// After a read: paid since, or nothing to pay any more, a wait and its words go (any other sentence, such as the
    /// time being let go, stays); with no Cancel job any more, an older Cancel job refusal goes too.
    func forgetPayingIfPaid() {
        if quoteJob?.cancelJob != true { quoteJobRefusal = nil }
        guard response?.money?.payNow == nil, checksAgain || paysAgain else { return }
        payError = nil
        paysAgain = false
        checksAgain = false
    }

    private func settles() {
        payError = BookingPayment.settlingWords
        checksAgain = true
    }

    /// The card went through and the booking still reads unpaid: the server is asked again 2, 5 and 10 seconds later,
    /// with Pay still busy. After that it says so, and Pay is "Check again", which only asks.
    private func waitUntilHeard(_ payment: BookingPayment) async {
        for pause in [2, 3, 5] {
            guard payment.current else { return }
            try? await Task.sleep(for: .seconds(pause))
            guard payment.current, await checkPayment(payment) else { return }
        }
        if payment.current { settles() }
    }
}

extension InviteeManageBookingViewModel {
    // MARK: - Cancelled

    /// What cancelling now gives back.
    var cancelText: String? {
        response?.actions?.cancelText
    }

    private var isDeclined: Bool {
        response?.booking.status.lowercased() == "declined"
    }

    /// How it ended. Where something was paid, what comes back.
    var cancelledOnLabel: String? {
        guard lifecycle == .cancelled else { return nil }
        if isDeclined { return "This request was declined." }
        return response?.cancellation?.message ?? "This booking was cancelled."
    }

    /// A declined request's: what comes back, under the line that says so.
    var declinedRefund: String? {
        isDeclined ? response?.cancellation?.message : nil
    }

    /// The refund is still on its way: asking again tries again.
    var canRetryRefund: Bool {
        lifecycle == .cancelled && response?.cancellation?.canRetry == true
    }

    /// Cancelling what is cancelled or declined only tries its refund again.
    func retryRefund() async {
        guard !actionInFlight else { return }
        await cancel(reason: nil)
    }
}
