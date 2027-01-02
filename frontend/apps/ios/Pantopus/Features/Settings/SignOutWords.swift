//
//  SignOutWords.swift
//  Pantopus
//
//  What the question before signing out says, wherever it is asked: in
//  Settings, on one's own profile and in You.
//

import Foundation

@MainActor
enum SignOutWords {
    @MainActor static var message: String {
        unsent + deliveries + "You'll need to sign in again to use your account. "
            + "Signing out removes what Pantopus saved on this \(DeviceWords.plainName), except your name and email for signing in again."
            + cards
    }

    /// Messages still waiting to go out are deleted with everything else.
    @MainActor private static var unsent: String {
        switch ChatOutbox.shared.messages.count {
        case 0: ""
        case 1: "A message hasn't been sent yet. Signing out deletes it. "
        case let count: "\(count) messages haven't been sent yet. Signing out deletes them. "
        }
    }

    /// So are photos of a delivery that wait for a connection, and their orders aren't delivered.
    @MainActor private static var deliveries: String {
        switch DeliveryPhotos.shared.unsent {
        case 0: ""
        case 1: "A delivery photo hasn't been sent yet. Signing out deletes it, and that order stays undelivered. "
        case let count: "\(count) delivery photos haven't been sent yet. Signing out deletes them, and those orders stay undelivered. "
        }
    }

    /// Only this phone has the keys that take back the cards made on it (`CardPageModel`).
    private static var cards: String {
        guard HolidayCardDoors.shared.cardsMade > 0 else { return "" }
        return " The cards you made here keep working, but you can't take one back after that."
    }
}
