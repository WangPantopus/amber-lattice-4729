//
//  CardPassOnSealPage.swift
//  Pantopus
//
//  Pass it on: the table where the passed-on card is sealed, over the page it was written on (`CardTablePassOnPage`).
//

import SwiftUI

/// The table while the passed-on card is sealed by hand, and Take it back's question over it.
struct CardPassOnSealPage: View {
    let model: CardTablePassOnModel
    let table: CardTableModel
    let onClose: (_ sent: Bool) -> Void

    var body: some View {
        CardTableScreen(model: table, menuItems: [], isSender: true, closeLabel: closeLabel, canShare: false, onClose: close)
            .sheet(isPresented: Binding(get: { table.linkShareText != nil }, set: { if !$0 { table.linkShareText = nil } })) {
                SystemShareSheet(items: [table.linkShareText ?? ""]) { table.linkSent() }
            }
            .confirmationDialog(
                "Take it back?",
                isPresented: Binding(get: { table.asksTakeBack }, set: { table.asksTakeBack = $0 }),
                titleVisibility: .visible
            ) {
                Button("Take it back", role: .destructive) {
                    Task {
                        if let refusal = await model.takeBack() {
                            table.showToast(refusal)
                        } else {
                            onClose(true)
                        }
                    }
                }
                .accessibilityIdentifier("cardPassOnTakeBackConfirm")
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(takeBackMessage)
            }
    }

    /// As a card's take-back says it.
    private var takeBackMessage: String {
        switch model.pick {
        case .link: "Your link will say you took it back."
        case .email: "The link in their email will say you took it back."
        default: "It won’t go out with the morning mail."
        }
    }

    private var closeLabel: String {
        switch table.sending {
        case .addressing, .gone: "Done"
        default: "Back to Pass it on"
        }
    }

    /// ✕: before the seal, back to the sheet with nothing sent; once it's sent, the same as Done.
    private func close() {
        switch table.sending {
        case .sealing:
            break
        case .addressing, .gone:
            onClose(true)
        default:
            model.sealing = nil
        }
    }
}
