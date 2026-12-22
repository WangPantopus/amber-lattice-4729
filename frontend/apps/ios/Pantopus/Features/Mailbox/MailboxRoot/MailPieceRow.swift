//
//  MailPieceRow.swift
//  Pantopus
//
//  A piece of mail in the Mailbox's lists (Incoming, the Vault): the object it is, the line under it, and the small lift
//  it gives as it's pressed.
//

import SwiftUI

/// A piece and the line under it, opening the piece.
struct MailPieceRow: View {
    let piece: MailPieceModel
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 6) {
                MailPieceView(model: piece)
                    .mailOpenOutline(id: piece.id)
                MailPieceMetaLine(meta: piece.meta)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(piece.spokenWithArrival)
        .accessibilityAddTraits(.isButton)
        .mailOpenSelection(id: piece.id)
        .accessibilityIdentifier("mailPiece.\(piece.id)")
        // The letter opens out of this piece and goes back into it.
        .itemZoomSource(.mailPiece, id: piece.id)
        .mailRowEffects(id: piece.id)
    }
}

/// The line under a piece: when it came, opened or not, what's due.
struct MailPieceMetaLine: View {
    let meta: MailPieceMeta

    var body: some View {
        (Text(meta.parts.joined(separator: " · "))
            + Text(meta.due.map { " · \($0)" } ?? "")
            .foregroundColor(meta.dueIsSettled ? Theme.Color.success : Theme.Color.warning)
            .fontWeight(.semibold))
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Pressing a piece lifts it a little, like picking up an envelope.
struct MailPieceButtonStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.985 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
