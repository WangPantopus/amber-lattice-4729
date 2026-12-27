//
//  CardTableQuestions.swift
//  Pantopus
//
//  What the ⋯ menu of a card on the table asks before it acts: "Shred this?" and "Block …?". A phone asks along the
//  bottom. A big screen asks at the ⋯ button, and the question stays there when the screen is turned: asked by the
//  whole page, it stood in the window's corner after a turn.
//

import SwiftUI

struct CardTableQuestions: ViewModifier {
    let viewModel: MailDetailViewModel
    let firstName: String
    @Binding var confirmsBlock: Bool
    let block: @MainActor () async -> Void

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.overlay(alignment: .topTrailing) {
                // Over the ⋯ button (`CardTableControls`).
                questions(on: Color.clear.frame(width: 40, height: 40))
                    .padding(.top, 10)
                    .padding(.trailing, 12)
                    .allowsHitTesting(false)
            }
        } else {
            questions(on: content)
        }
    }

    private func questions(on asker: some View) -> some View {
        asker
            .confirmationDialog(
                "Shred this?",
                isPresented: Binding(get: { viewModel.confirmsShred }, set: { viewModel.confirmsShred = $0 }),
                titleVisibility: .visible
            ) {
                Button("Shred", role: .destructive) { Task { await viewModel.act(.shred) } }
                    .accessibilityIdentifier("cardTableShredConfirm")
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("It's gone from your mailbox. You can bring it back for 30 days.")
            }
            .confirmationDialog("Block \(firstName)?", isPresented: $confirmsBlock, titleVisibility: .visible) {
                Button("Block", role: .destructive) { Task { await block() } }
                    .accessibilityIdentifier("cardTableBlockConfirm")
                Button("Cancel", role: .cancel) {}
            } message: {
                // A block withdraws what's on its way between them (memories contract section 8; wave 4 drawing 8).
                Text(
                    LaunchFeatures.holidayCardMemories
                        ? "They won't be able to send you mail. Cards and replies on their way between you are withdrawn. "
                        + "This card stays until you shred it."
                        : "They won't be able to send you mail. This card stays until you shred it."
                )
            }
    }
}
