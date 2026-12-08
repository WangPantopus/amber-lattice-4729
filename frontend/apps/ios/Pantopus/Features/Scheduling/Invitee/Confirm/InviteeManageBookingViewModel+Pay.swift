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
    /// "Pay $60.00", while their own booking waits to be paid for.
    var payNow: BookingPayNow? {
        guard let amount = response?.money?.payNow else { return nil }
        return BookingPayNow(title: paysAgain ? "Try again" : "Pay \(amount)", isPaying: isPaying) { [weak self] in
            await self?.pay()
        }
    }

    private func pay() async {
        guard !isPaying else { return }
        isPaying = true
        payError = nil
        paysAgain = false
        defer { isPaying = false }
        switch await BookingPayment(manageToken: token, client: client).finish() {
        case .paid, .left:
            break
        case let .declined(message), let .closed(message), let .refused(message):
            payError = message
        case let .tryAgain(message):
            payError = message
            paysAgain = true
        }
        await reread()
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
