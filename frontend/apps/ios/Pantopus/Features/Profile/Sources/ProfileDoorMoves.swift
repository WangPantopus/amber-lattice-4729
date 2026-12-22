//
//  ProfileDoorMoves.swift
//  Pantopus
//
//  A door's two arrows in "Your doors".
//

import SwiftUI

/// Moves a door one place: up and down in one column, back and on (left and right) where the doors stand two across.
struct ProfileDoorMoves: View {
    let sentence: String
    let isFirst: Bool
    let isLast: Bool
    let move: (Int) -> Void
    @Environment(\.wideColumnsSplit) private var split

    var body: some View {
        HStack(spacing: Spacing.s1) {
            button(split ? .arrowLeft : .arrowUp, says: split ? "earlier" : "up", enabled: !isFirst) { move(-1) }
            button(split ? .arrowRight : .arrowDown, says: split ? "later" : "down", enabled: !isLast) { move(1) }
        }
        .padding(.leading, -Spacing.s2)
    }

    private func button(_ icon: PantopusIcon, says way: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 20, color: Theme.Color.appTextSecondary).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel("Move \u{201C}\(sentence)\u{201D} \(way)")
    }
}
