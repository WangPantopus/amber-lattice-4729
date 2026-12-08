//
//  BookingRefund.swift
//  Pantopus
//
//  Until when a business's customer can cancel and get back all they paid
//  (business Wave C), in the server's numbers. Cancelling is possible until the
//  visit starts; what it gives back then is the server's sentence.
//

import Foundation

enum BookingRefund {
    /// "Cancel by Wed, Dec 16 at 8:00 AM and get your $60.00 back.", while that is ahead. Nil where nothing was paid or
    /// it can't be cancelled, and once some of it came back another way.
    static func deadline(_ response: ManageBookingResponse?, tz: String) -> String? {
        guard let response, response.page?.businessName != nil, response.actions?.canCancel == true,
              let paid = response.money?.paidCents, paid > 0,
              (response.money?.refundedCents ?? 0) == 0,
              let paidText = response.money?.paidText,
              let back = response.actions?.refundEstimateCents, back >= paid,
              let until = freeUntil(response), until > Date(),
              let day = EdgeFormat.weekdayDate(response.actions?.freeCancelUntil, tz: tz),
              let time = EdgeFormat.time(response.actions?.freeCancelUntil, tz: tz) else { return nil }
        return "Cancel by \(day) at \(time) and get your \(paidText) back."
    }

    /// Cancelling stopped being free after the booking was read.
    static func isOutOfDate(_ response: ManageBookingResponse?, readAt: Date) -> Bool {
        guard let until = freeUntil(response) else { return false }
        return readAt <= until && until < Date()
    }

    private static func freeUntil(_ response: ManageBookingResponse?) -> Date? {
        response?.actions?.freeCancelUntil.flatMap(SchedulingTime.parseUTC)
    }
}
