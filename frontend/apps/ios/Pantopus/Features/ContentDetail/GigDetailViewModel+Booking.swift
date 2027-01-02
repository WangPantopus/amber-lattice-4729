//
//  GigDetailViewModel+Booking.swift
//  Pantopus
//
//  A helper that Pantopus booked by itself, on the task's page (`docs/product/deal-agent/21-hiring-hold-contract.md`): what stands about
//  it for each of the two, and the version of the task that a helper answers.
//

import Foundation

extension GigDetailViewModel {
    /// Nil for everybody else, and for every booking by hand.
    var booking: AutomaticBooking? {
        rawGig?.automaticBooking
    }

    /// The clock where the task is.
    var taskZone: TimeZone {
        rawGig?.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
    }

    /// The free time ends, the address comes, or the work can be started: the page is read again right after it.
    func readWhenBookingChanges() async {
        guard let next = DealTimes.date(booking?.nextChange) else { return }
        let wait = next.timeIntervalSinceNow + 1
        guard wait > 0, wait < 24 * 3600 else { return }
        try? await Task.sleep(for: .seconds(wait))
        if !Task.isCancelled { await refreshSilently() }
    }

    /// The bid's form, with the task as it is on the page now.
    func formTarget(_ kind: BidFormTarget.Kind = .bid) -> BidFormTarget {
        BidFormTarget(gigId: gigId, kind: kind, readKey: rawGig?.readKey)
    }
}
