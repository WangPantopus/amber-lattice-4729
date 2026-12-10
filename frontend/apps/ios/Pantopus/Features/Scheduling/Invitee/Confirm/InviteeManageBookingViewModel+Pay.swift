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
        guard let amount = response?.money?.payNow else { return nil }
        let title = checksAgain ? "Check again" : paysAgain ? "Try again" : "Pay \(amount)"
        return BookingPayNow(title: title, isPaying: isPaying) { [weak self] in
            guard let self else { return }
            if checksAgain { await checkAgain() } else { await pay() }
        }
    }

    private func pay() async {
        guard !isPaying else { return }
        isPaying = true
        payError = nil
        paysAgain = false
        defer { isPaying = false }
        let payment = BookingPayment(manageToken: token, client: client)
        switch await payment.finish() {
        case .paid:
            await reread()
            await waitUntilHeard(payment)
            return
        case .left:
            break
        case let .declined(message), let .closed(message), let .refused(message):
            payError = message
        case let .tryAgain(message):
            payError = message
            paysAgain = true
        case .settling:
            settles()
        }
        await reread()
    }

    /// While a payment settles, Pay only asks the server again: the card sheet never opens, so nothing is paid twice.
    private func checkAgain() async {
        guard !isPaying else { return }
        isPaying = true
        defer { isPaying = false }
        await BookingPayment(manageToken: token, client: client).askAgain()
        await reread()
        guard response?.money?.payNow == nil else { return }
        payError = nil
        checksAgain = false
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
            guard response?.money?.payNow != nil else { return }
            try? await Task.sleep(for: .seconds(pause))
            guard !Task.isCancelled else { return }
            await payment.askAgain()
            await reread()
        }
        guard response?.money?.payNow != nil else { return }
        settles()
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
        lifecycle == .cancelled && !isDeclined && response?.cancellation?.canRetry == true
    }

    /// Cancelling what is cancelled only tries its refund again.
    func retryRefund() async {
        guard !actionInFlight else { return }
        await cancel(reason: nil)
    }
}
