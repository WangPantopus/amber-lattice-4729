//
//  ProfileMoveButtons.swift
//  Pantopus
//
//  The two arrows that move a card one place in "Your doors" and "Your shelf".
//

import SwiftUI

/// Up and down in one column; back and on (left and right) where the cards stand two across (`WideColumns`).
struct ProfileMoveButtons: View {
    /// What moves, as VoiceOver says it after "Move".
    let name: String
    let canMoveBack: Bool
    let canMoveOn: Bool
    /// VoiceOver's words for the two ways in one column; "earlier" and "later" where they are two across.
    var oneColumnWords = (back: "earlier", on: "later")
    let move: (Int) -> Void
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        HStack(spacing: Spacing.s1) {
            button(split ? .arrowLeft : .arrowUp, says: split ? "earlier" : oneColumnWords.back, enabled: canMoveBack) { move(-1) }
            button(split ? .arrowRight : .arrowDown, says: split ? "later" : oneColumnWords.on, enabled: canMoveOn) { move(1) }
        }
    }

    private func button(_ icon: PantopusIcon, says way: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 20, color: Theme.Color.appTextSecondary).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerHighlight(cornerRadius: Radii.pill)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel("Move \(name) \(way)")
    }
}
