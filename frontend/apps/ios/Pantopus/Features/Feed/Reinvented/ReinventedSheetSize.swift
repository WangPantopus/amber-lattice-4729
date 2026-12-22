//
//  ReinventedSheetSize.swift
//  Pantopus
//
//  Pulse opens at the size its list was last left at (founder, 2026-12-21): someone who opened the list found it small
//  again on every fresh start. Kept on this phone for each person, small or open, and only when their own hand chose it
//  on the sheet (its header, a swipe up on the list, VoiceOver's action): never lowered, and never a size the app chose
//  (a pin that raised the sheet, a search, posting). The business map's sheet is not asked and never writes here.
//

import Foundation

@MainActor
enum ReinventedSheetSize {
    /// What Pulse opens at: small until the person has chosen.
    static var kept: ReinventedPulseView.Height {
        guard let key, UserDefaults.standard.string(forKey: key) == "open" else { return .half }
        return .full
    }

    static func keep(_ height: ReinventedPulseView.Height) {
        guard let key else { return }
        switch height {
        case .full: UserDefaults.standard.set("open", forKey: key)
        case .half: UserDefaults.standard.set("small", forKey: key)
        case .peek: break
        }
    }

    private static var key: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return "pantopus.pulse.listSize.\(user.id)"
    }
}

extension ReinventedPulseView {
    /// The size the person's own hand chose is the one Pulse opens at next time.
    func choseByHand(_ from: Height, _ next: Height, _ hand: ReinventedSheetHand) {
        ReinventedSheetSize.keep(next)
        if next == .full, from != .full { ReinventedListOpened.note(hand == .list ? .swipe : .header) }
    }
}
