//
//  BookingDetailBookAgain.swift
//  Pantopus
//
//  What this person may do for the business on a booking's page, and "Rebook".
//

import Foundation

/// At a business: whether this person writes to its customers, and whether they run its bookings.
struct BookingTeamRights {
    var writes = false
    var manages = false

    static func read(businessId: String) async -> BookingTeamRights {
        // Not known: offered, and the server says no to whoever may not.
        guard let access = await NavigationDrawerAccess.read(for: .business(id: businessId, title: "", subtitle: "")) else {
            return BookingTeamRights(writes: true, manages: true)
        }
        return BookingTeamRights(
            writes: NavigationDrawerDestination.businessInbox.isAllowed(by: access),
            manages: access.business("bookings.manage")
        )
    }
}

extension BookingDetailViewModel {
    /// "Rebook", once a business's booking is over: the same person, another time.
    var canBookAgain: Bool {
        guard participant == nil, businessId != nil, rights.manages else { return false }
        return switch status {
        case .completed, .past, .noShow, .cancelled: true
        default: false
        }
    }

    func bookAgain() {
        guard canBookAgain else { return }
        push(.manualBooking(owner: owner, from: bookingId))
    }
}
