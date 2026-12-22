//
//  MailPiecePlaceholder.swift
//  Pantopus
//
//  The right half of Mail's two columns while nothing is open beside the
//  Mailbox (the open iPhone Duo held sideways, an iPad): the Christmas
//  cards, the Home that waits for proof of its address, or a line that says
//  what to do.
//

import SwiftUI

/// The right half before a piece is picked. It never opens one by itself: opening a piece marks it read. With no
/// mail yet, the Mailbox beside it says so.
struct MailPiecePlaceholder: View {
    let mailbox: MailboxRootViewModel

    var body: some View {
        if mailbox.cardsLieInPane {
            MailCardsPane(mailbox: mailbox)
        } else if let home = mailbox.closedHome {
            closedHome(home)
        } else {
            // Centered in the pane, and beside the half-folded Duo's fold rather than on it.
            MailNothingOpen(mailbox: mailbox)
                .centeredClearOfFold()
                .background(Theme.Color.appBg)
        }
    }

    /// The Home drawer waits for proof of the address: the prompt in the middle of the pane, a line about it in the list.
    private func closedHome(_ home: DrawerListResponse.MailboxHome) -> some View {
        let prompt = MailClosedHomeDrawer(
            home: home,
            onVerify: { mailbox.onVerifyHome?(home.homeId) },
            onGoToMe: { mailbox.selectDrawer(.me) }
        )
        .frame(maxWidth: 460)
        .padding(Spacing.s5)
        return ViewThatFits(in: .vertical) {
            prompt.centeredClearOfFold()
            ScrollView { prompt.frame(maxWidth: .infinity) }
        }
        .background(Theme.Color.appBg)
    }
}

/// What the side beside the Mailbox is for, while nothing is open there: what a tap on the left does, and how much waits.
struct MailNothingOpen: View {
    let mailbox: MailboxRootViewModel
    /// Its button too. Not over the day's card, which is the thing to do there.
    var offersWriting = true

    var body: some View {
        BesideListNote(
            icon: .mail,
            title: title,
            line: line,
            counts: counts,
            action: offersWriting ? write : nil,
            identifier: "mailPiecePlaceholder"
        )
    }

    /// The mail that waits in the drawer on the left, and what waits to be routed.
    private var counts: [BesideListNote.Count] {
        guard !isEmpty, !mailbox.showsSent, mailbox.currentTab == .incoming else { return [] }
        let counts = [
            BesideListNote.Count(label: "Unopened", value: mailbox.drawerBadge(mailbox.selectedDrawer)),
            BesideListNote.Count(label: "Need routing", value: mailbox.pendingRoutingCount)
        ]
        return counts.filter { $0.value > 0 }
    }

    /// The Mailbox's pencil, by its own name.
    private var write: BesideListNote.Action? {
        guard !isEmpty, let fab = mailbox.fab else { return nil }
        return BesideListNote.Action(title: fab.accessibilityLabel, identifier: "mailPieceWriteLetter", handler: fab.handler)
    }

    /// No mail yet, or it couldn't be read: nothing on the left to pick. (The Vault has its folders there.)
    private var isEmpty: Bool {
        guard !mailbox.showsSent, mailbox.currentTab != .vault else { return false }
        switch mailbox.state {
        case .empty, .error: return true
        case .loading, .loaded: return false
        }
    }

    private var title: String? {
        if isEmpty { return nil }
        return mailbox.showsSent ? "Pick something you sent" : "Pick a piece of mail"
    }

    private var line: String {
        if isEmpty {
            if case .error = mailbox.state { return "Your mail opens here once it loads." }
            return "When mail comes, it opens here."
        }
        return mailbox.showsSent ? "Choose one on the left to see it here." : "Choose one on the left to open it here."
    }
}
