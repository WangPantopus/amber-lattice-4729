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
            nothingOpen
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

    private var nothingOpen: some View {
        VStack(spacing: 14) {
            Icon(.mail, size: 30, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            if let title {
                Text(title)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
            }
            Text(line)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
        }
        .padding(Spacing.s5)
        // Centered in the pane, and beside the half-folded Duo's fold rather than on it.
        .centeredClearOfFold()
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailPiecePlaceholder")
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
