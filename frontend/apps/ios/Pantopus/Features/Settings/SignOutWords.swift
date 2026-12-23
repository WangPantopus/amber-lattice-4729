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
    static var message: String {
        "You'll need to sign in again to use your account. "
            + "Signing out removes what Pantopus saved on this \(DeviceWords.plainName)." + cards
    }

    /// Only this phone has the keys that take back the cards made on it (`CardPageModel`).
    private static var cards: String {
        guard HolidayCardDoors.shared.cardsMade > 0 else { return "" }
        return " The cards you made here keep working, but you can't take one back after that."
    }
}
