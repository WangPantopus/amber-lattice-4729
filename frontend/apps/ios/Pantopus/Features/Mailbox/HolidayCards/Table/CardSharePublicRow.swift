//
//  CardSharePublicRow.swift
//  Pantopus
//
//  "Public link" in a sent card's share sheet (founder, 2026-11-29: Christmas cards can be public as well, private by
//  default). On, anyone with the link reads the card's words and your first name on its page
//  (`/cards/<design>?card=<id>`); off, its link stops working. `PUT /api/mailbox/cards/:id/public`.
//

import SwiftUI

struct CardSharePublicRow: View {
    let link: CardPublicLink
    /// The card's public link id now; nil while private.
    let publicId: String?
    let titleSize: CGFloat
    let lineSize: CGFloat
    /// The server took the change: the new id (nil: private) and what to tell the person; a failure says only that.
    let onChange: (_ publicId: String?, _ words: String) -> Void
    @State private var busy = false

    var body: some View {
        Toggle(isOn: Binding(get: { publicId != nil }, set: { on in Task { await set(on) } })) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Public link")
                    .font(.system(size: titleSize, weight: .semibold))
                    .foregroundStyle(MailPaper.tableCream)
                Text(publicId != nil
                    ? "Anyone with the link can read your words and first name. Your address never shows."
                    : "Only the person you sent it to can read your words. The link shows the picture.")
                    .font(.system(size: lineSize))
                    .lineSpacing(2)
                    .foregroundStyle(MailPaper.tableCreamFaint)
            }
        }
        .tint(MailPaper.tableWax)
        .disabled(busy)
        .frame(minHeight: 44)
        .accessibilityIdentifier("cardSharePublic")
    }

    private func set(_ on: Bool) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let answer: CardPublicResponse = try await APIClient.shared.request(
                HolidayCardEndpoints.setPublic(cardId: link.cardId, isPublic: on)
            )
            // Until the card has arrived and its seal has lifted the link shows the plain card page (`shows_now` false).
            let shown = answer.showsNow == false
                ? "Anyone with the link can read your card once it has arrived."
                : "Anyone with the link can read your card now."
            onChange(answer.publicId, on ? shown : "Your card is private again. Its link stopped working.")
        } catch {
            onChange(publicId, "Couldn’t change who can see your card. Try again.")
        }
    }
}
