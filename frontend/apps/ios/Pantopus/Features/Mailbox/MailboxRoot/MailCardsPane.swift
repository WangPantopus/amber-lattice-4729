//
//  MailCardsPane.swift
//  Pantopus
//
//  Mail on an iPad with the card round's switch on (cards on big screens,
//  founder 2026-11-29): while nothing is open in the pane beside the
//  Mailbox, the mantel, the welcome strip and the card block lie there,
//  in the middle of the pane, instead of at the top of the list.
//

import SwiftUI

/// The Christmas cards in the empty pane beside the Mailbox on an iPad (cards on big screens, founder 2026-11-29, with
/// the round's switch): the mantel across the pane's width, the welcome strip and the card block under it, together in
/// the middle of the pane; they scroll where the pane is too short. Opening a piece puts them back in the list.
struct MailCardsPane: View {
    let mailbox: MailboxRootViewModel

    var body: some View {
        ViewThatFits(in: .vertical) {
            cards
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            ScrollView { cards.padding(.vertical, Spacing.s6) }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailCardsPane")
    }

    private var cards: some View {
        VStack(spacing: Spacing.s0) {
            let mantel = mailbox.mantelCards
            if !mantel.isEmpty {
                HolidayCardMantel(cards: mantel) { mailbox.openMail($0) }
                    .frame(maxWidth: 820)
            }
            if let welcome = mailbox.cardWelcome {
                HolidayCardWelcomeStrip(
                    welcome: welcome,
                    stamps: mailbox.christmasCards?.stamps,
                    onWriteBack: { mailbox.writeBackFromWelcome(welcome) },
                    onSendCard: { mailbox.openChristmasCards() },
                    onDismiss: { mailbox.dismissCardWelcome() },
                    sendTitle: mailbox.christmasCards?.entryTitle ?? "Send a Christmas card"
                )
                .frame(maxWidth: 600)
                .padding(.horizontal, Spacing.s6)
                .padding(.top, Spacing.s2)
            }
            MailCardRows(mailbox: mailbox, inPane: true)
        }
    }
}

/// The ways to a card in your own mail: Christmas while sending is open, then four stamps for the other days, all year.
struct MailCardRows: View {
    let mailbox: MailboxRootViewModel
    /// In the pane beside the Mailbox on an iPad, with more room around them.
    var inPane = false

    var body: some View {
        if mailbox.showsChristmasCardRow, let cards = mailbox.christmasCards {
            placed(HolidayCardRow(cards: cards) { mailbox.openChristmasCards() }, top: inPane ? Spacing.s6 : Spacing.s4)
        }
        if let sheet = mailbox.cardStamps {
            placed(
                CardStampsRow(sheet: sheet, onOpen: { mailbox.onOpenCard?($0) }, onAll: { mailbox.onOpenCard?(nil) }),
                top: inPane ? Spacing.s4 : Spacing.s3
            )
        }
    }

    private func placed(_ row: some View, top: CGFloat) -> some View {
        row
            .frame(maxWidth: inPane ? 600 : nil)
            .padding(.horizontal, inPane ? Spacing.s6 : Spacing.s4)
            .padding(.top, top)
    }
}

private struct MailPaneIsEmptyKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Mail's two columns on an iPad with nothing open in the pane beside the Mailbox (`MailCardsPane` may hold the
    /// cards there).
    var mailPaneIsEmpty: Bool {
        get { self[MailPaneIsEmptyKey.self] }
        set { self[MailPaneIsEmptyKey.self] = newValue }
    }
}

/// The Mailbox on the open iPhone Duo with the round's switch on (cards on big screens, the Duo survey's decision,
/// 2026-11-29): no wider than an iPad's Mail column (420 pt), centred, so its card rows don't stretch across the screen.
/// An iPhone's window that wide is nothing else; on every phone, the Duo's halves and an iPad it changes nothing.
struct MailDuoWidth: ViewModifier {
    let improved: Bool
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        Group {
            if improved, !WideLayout.isPad, width >= 600 {
                content
                    .frame(maxWidth: 420)
                    .frame(maxWidth: .infinity)
            } else {
                content
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}
