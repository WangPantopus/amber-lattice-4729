//
//  MailCardKeys.swift
//  Pantopus
//
//  A page of cards (Earn's offers, mail tasks, Home Records) from an iPad's keyboard: ↑ ↓ ← → go through the cards as
//  they lie, ↩ does what a tap on the one they are on does. Going over a card opens nothing. Phones have none of this.
//

import SwiftUI

/// On the page's scroll view. Its grids say how many cards lie side by side (`MailCardGrid`'s `across`), and each card shows
/// when the keys are on it (`listOfRowsKeyHighlight(_:cornerRadius:)`).
struct MailCardKeys: ViewModifier {
    /// The cards' ids, grid by grid: each starts a new line.
    let grids: [[String]]
    let across: Int
    let open: @MainActor (String) -> Void
    @State private var card: String?

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            ScrollViewReader { proxy in
                content
                    .environment(\.listOfRowsKeyRow, card)
                    // In a view of its own behind the page, so typing turns off these buttons alone.
                    .background {
                        MailCardKeyButtons(card: $card, lines: grids.flatMap { $0.inLines(of: across) }, proxy: proxy, open: open)
                    }
            }
        } else {
            content
        }
    }
}

/// The unseen buttons the keys press.
private struct MailCardKeyButtons: View {
    @Binding var card: String?
    let lines: [[String]]
    let proxy: ScrollViewProxy
    let open: @MainActor (String) -> Void
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        ZStack {
            // While anything is typed the keys are the text's.
            if !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(selection: $card, through: lines, scrollingWith: proxy, open: open)
            }
        }
        .frame(width: 1, height: 1)
        // The card has left the page: the keys start again.
        .onChange(of: lines) { _, lines in
            if let card, !lines.contains(where: { $0.contains(card) }) { self.card = nil }
        }
    }
}
