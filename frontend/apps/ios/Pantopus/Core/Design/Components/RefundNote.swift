//
//  RefundNote.swift
//  Pantopus
//
//  What became of a refund that this person's bank sent back, in the server's words (`refund_note`, contract 14, section
//  6.1): under the amount it is about, wherever somebody reads what they paid. Nothing for everybody else.
//

import SwiftUI

public struct RefundNote: View {
    /// Beside the note, in place of "Refunded": it was sent, and the note says what became of it.
    public nonisolated static let sent = "Refund sent"

    private let note: String?
    private let size: CGFloat

    public init(_ note: String?, size: CGFloat = 14) {
        self.note = note
        self.size = size
    }

    public var body: some View {
        if let note, !note.isEmpty {
            Text(note)
                .scaledFont(size, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("refundNote")
        }
    }
}
