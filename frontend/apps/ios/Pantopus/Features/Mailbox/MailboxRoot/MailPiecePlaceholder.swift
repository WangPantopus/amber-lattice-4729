//
//  MailPiecePlaceholder.swift
//  Pantopus
//
//  The right half of Mail's two columns while nothing is open beside the
//  Mailbox (the open iPhone Duo held sideways, an iPad): the Christmas
//  cards, the Home that waits for proof of its address, what waits on the
//  Counter, or a line that says what to do.
//

import SwiftUI

/// The right half before a piece is picked. It never opens one by itself: opening a piece marks it read. With no
/// mail yet, the Mailbox beside it says so.
struct MailPiecePlaceholder: View {
    let mailbox: MailboxRootViewModel

    var body: some View {
        side
            .pantopusAnimation(.componentState, value: mailbox.showsWaiting)
            // Again each time a piece closes, as this comes back then.
            .task(id: mailbox.selectedDrawer) { await mailbox.readWaiting() }
            .onReceive(NotificationCenter.default.publisher(for: .mailboxMailChanged)) { _ in
                Task { await mailbox.readWaiting() }
            }
    }

    @ViewBuilder
    private var side: some View {
        if mailbox.cardsLieInPane {
            MailCardsPane(mailbox: mailbox)
        } else if let home = mailbox.closedHome {
            closedHome(home)
        } else if mailbox.showsWaiting {
            waiting
        } else {
            // Centered in the pane, and beside the half-folded Duo's fold rather than on it.
            MailNothingOpen(mailbox: mailbox)
                .centeredClearOfFold()
                .background(Theme.Color.appBg)
        }
    }

    /// What waits on the Counter, in the middle of the pane; it scrolls where the pane is too short.
    private var waiting: some View {
        ViewThatFits(in: .vertical) {
            MailWaitingTray(mailbox: mailbox)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            ScrollView {
                MailWaitingTray(mailbox: mailbox)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.s4)
            }
        }
        .background(Theme.Color.appBg)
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

/// What the side beside the Mailbox is for, while nothing is open there: what a tap on the left does, and the Mailbox's own
/// action. No counts: the drawers and the list beside it show them.
struct MailNothingOpen: View {
    let mailbox: MailboxRootViewModel
    /// Its button too. Not over the day's card, which is the thing to do there.
    var offersWriting = true

    var body: some View {
        BesideListNote(
            icon: .mail,
            title: title,
            line: line,
            action: offersWriting ? write : nil,
            identifier: "mailPiecePlaceholder"
        )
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
