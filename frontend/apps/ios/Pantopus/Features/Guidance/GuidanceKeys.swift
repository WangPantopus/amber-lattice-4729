//
//  GuidanceKeys.swift
//  Pantopus
//
//  A guidance card on an iPad with a keyboard: Escape closes it, as its X does, and Return is its button; Escape puts a
//  pointer away. The cards' own window never takes the keyboard (`GuidanceWindow`), so the screen under the card
//  listens for them: a tab's first screen (`guidanceScreen`) and the tips list. Phones have none of this.
//

import SwiftUI

extension GuidanceCenter {
    /// A centre card lies over the whole window `sceneID` (`\.appSceneID`): the keys of the screens under it rest, so
    /// Escape and Return are the card's. A pointer leaves the screen, and its keys, in use.
    func coversWindow(_ sceneID: String?) -> Bool {
        guard case .centre = presentation else { return false }
        return GuidanceWindowPresenter.shared.shows(in: sceneID)
    }
}

extension View {
    /// This screen is under the cards that show over it: it carries their keys.
    func guidanceCardKeys() -> some View {
        modifier(GuidanceCardKeys())
    }
}

private struct GuidanceCardKeys: ViewModifier {
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.background { keys }
        } else {
            content
        }
    }

    /// Unseen and unspoken: the card's own X and button are there for touch and VoiceOver. Not `unseenShortcut`: those
    /// are the screen's keys, which rest while a card covers it (`coversWindow`).
    @ViewBuilder private var keys: some View {
        if let shown = GuidanceCenter.shared.presentation {
            Group {
                Button("Close") { close(shown) }
                    .keyboardShortcut(.escape, modifiers: [])
                if case let .centre(card, _) = shown {
                    Button(card.button) { close(shown, primary: true) }
                        .keyboardShortcut(.return, modifiers: [])
                }
            }
            .buttonStyle(.plain)
            .opacity(0)
            .frame(width: 1, height: 1)
            .accessibilityHidden(true)
        }
    }

    /// In the window that shows the card, and not with the app's lock over it.
    private func close(_ shown: GuidancePresentation, primary: Bool = false) {
        HeldKeys.hear(KeyboardShortcut(primary ? .return : .escape, modifiers: []))
        guard HeldKeys.isNewPress, GuidanceWindowPresenter.shared.shows(in: sceneID), !AppLockManager.shared.isLocked else { return }
        GuidanceCenter.shared.close(shown, primary: primary)
    }
}
