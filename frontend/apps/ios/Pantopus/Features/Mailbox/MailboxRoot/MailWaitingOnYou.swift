//
//  MailWaitingOnYou.swift
//  Pantopus
//
//  What waits on a person, beside the Mailbox while nothing is open there
//  (an iPad, the open iPhone Duo held sideways): the Counter's soonest
//  pieces, each with its date and its button. Phones and the closed Duo have
//  no such side, and never ask for them.
//

import Observation
import SwiftUI

/// The soonest pieces on the chosen drawer's Counter, read only where the side beside the Mailbox shows them.
@Observable
@MainActor
final class MailWaitingOnYou {
    /// As many as the side shows. The rest are on the Counter.
    private static let most = 4

    private(set) var mail: [DrawerItemsResponse.DrawerMail] = []
    private(set) var hasMore = false
    /// The drawer they are in; nil until the side asked.
    private(set) var drawer: MailboxDrawer?
    /// Only the last question's answer counts.
    @ObservationIgnored private var asked = 0

    func read(_ drawer: MailboxDrawer, from api: APIClient) async {
        asked += 1
        let ask = asked
        if self.drawer != drawer {
            self.drawer = drawer
            mail = []
            hasMore = false
        }
        let answer: DrawerItemsResponse? = try? await api.request(
            MailboxV2Endpoints.drawer(drawer.backendKey, tab: MailboxTab.counter.rawValue, limit: Self.most + 1)
        )
        // Not answering: what stands there stays, and with nothing there the note does, which is complete without this.
        guard let answer, ask == asked else { return }
        mail = Array(answer.mail.prefix(Self.most))
        hasMore = answer.mail.count > Self.most
    }

    /// Filed, archived or dismissed from its page.
    func drop(_ mailId: String) {
        mail.removeAll { $0.id == mailId }
    }
}

/// The Counter's tray in the side beside the Mailbox: up to four pieces, two across where they fit, and the way to the
/// rest. A tap opens a piece there and its button does what it does on the Counter. Nothing opens by itself: opening a
/// piece marks it read.
struct MailWaitingTray: View {
    let mailbox: MailboxRootViewModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let items = mailbox.waitingItems
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Text("Waiting on you")
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text("Soonest first.")
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PlaceColumnsLayout(splits: !dynamicTypeSize.isAccessibilitySize, gap: Spacing.s5, oneColumnWhenOneSided: true) {
                ForEach(Array(items.enumerated()), id: \.element.shelfId) { index, item in
                    MailCounterRow(item: item, onOpen: { mailbox.openMail(item.id) }, onAction: { mailbox.act(on: item) })
                        .padding(.top, Spacing.s5)
                        .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                }
            }
            if mailbox.waiting.hasMore {
                Button { mailbox.selectTab(.counter) } label: {
                    Text("All on your counter")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .mailWordHighlight()
                }
                .buttonStyle(.plain)
                .padding(.top, Spacing.s2)
                .accessibilityIdentifier("mailWaitingAll")
            }
        }
        .padding(Spacing.s4)
        .background(MailPaper.counter, in: RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
        // One piece keeps its button beside it; more lie two across.
        .frame(maxWidth: items.count == 1 ? MailPadLayout.formWidth : MailPadLayout.twoColumnsWidth)
        .padding(.horizontal, Spacing.s4)
        // The same pieces can lie in the Mailbox beside this: letters open out of those.
        .environment(\.itemZoomNamespace, nil)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailWaitingTray")
    }
}
