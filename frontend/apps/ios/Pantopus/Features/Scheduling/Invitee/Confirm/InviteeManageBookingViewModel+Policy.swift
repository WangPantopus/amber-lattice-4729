//
//  InviteeManageBookingViewModel+Policy.swift
//  Pantopus
//
//  What the page of a booking says about changing and cancelling it.
//

import Foundation

extension InviteeManageBookingViewModel {
    /// Until when cancelling gives back all that was paid, at a business: the start time is all that limits a change. For
    /// anyone else, until when it can be changed.
    var policySentence: String? {
        if isBusiness { return BookingRefund.deadline(response, tz: bookingTz) }
        guard let window = response?.eventType?.cancellationWindowMin, window > 0 else { return nil }
        return "You can reschedule or cancel up to \(max(1, window / 60)) hours before the start time."
    }

    /// Where neither change can be made here.
    var windowClosedNote: String {
        if let name = response?.page?.businessName { return "Message \(name) to reschedule or cancel." }
        return "Too late to change online — contact your host to reschedule or cancel."
    }

    /// Window-closed-specific policy copy (design Frame 4): leads with the cutoff
    /// then reassures that the host can still help directly.
    var windowClosedPolicySentence: String? {
        guard !isBusiness else { return nil }
        let host = hostFirstName.isEmpty ? "Your host" : hostFirstName
        if let window = response?.eventType?.cancellationWindowMin, window > 0 {
            return "Changes close \(max(1, window / 60)) hours before the start time. \(host) can still help directly."
        }
        return "Changes are closed online. \(host) can still help directly."
    }
}
