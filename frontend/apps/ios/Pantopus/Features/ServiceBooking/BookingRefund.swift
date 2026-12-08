//
//  BookingRefund.swift
//  Pantopus
//
//  What a business's customer who cancels gets back of what they paid to book
//  (business Wave C), in the server's numbers. Cancelling is possible until the
//  visit starts; what comes back depends on when.
//

import Foundation

struct BookingRefund: Equatable {
    /// What they paid, as the server words it.
    private let paidText: String
    private let paidCents: Int
    /// What cancelling gave back when the booking was read.
    private let backCents: Int
    /// Until then they get all of it.
    let freeUntil: Date?

    /// Nil where nothing was paid or it can't be cancelled, and once some of it came back another way.
    init?(_ response: ManageBookingResponse?) {
        guard let response, response.page?.businessName != nil, response.actions?.canCancel == true,
              let paidCents = response.money?.paidCents, paidCents > 0,
              (response.money?.refundedCents ?? 0) == 0,
              let paidText = response.money?.paidText,
              let backCents = response.actions?.refundEstimateCents else { return nil }
        self.paidText = paidText
        self.paidCents = paidCents
        self.backCents = backCents
        freeUntil = response.actions?.freeCancelUntil.flatMap(SchedulingTime.parseUTC)
    }

    /// What cancelling now gives.
    var now: String {
        if backCents >= paidCents { return "You get your \(paidText) back." }
        if backCents <= 0 { return "Your \(paidText) isn't refunded." }
        return "You get \(BusinessMoneyFormat.money(backCents)) back."
    }

    /// "Cancel by Wed, Dec 16 at 8:00 AM and get your $60.00 back.", while that is ahead.
    func deadline(freeCancelUntil: String?, tz: String) -> String? {
        guard backCents >= paidCents, let freeUntil, freeUntil > Date(),
              let day = EdgeFormat.weekdayDate(freeCancelUntil, tz: tz),
              let time = EdgeFormat.time(freeCancelUntil, tz: tz) else { return nil }
        return "Cancel by \(day) at \(time) and get your \(paidText) back."
    }

    /// The time to get all of it ran out after the booking was read.
    func isOutOfDate(readAt: Date) -> Bool {
        guard let freeUntil else { return false }
        return readAt <= freeUntil && freeUntil < Date()
    }
}
