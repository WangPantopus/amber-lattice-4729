//
//  PrivateSell.swift
//  Pantopus
//
//  The deal agent on Dispatch's own pages (`docs/product/deal-agent/08-private-matches-contract.md`, sections 4 and 8): "Sell with
//  Pantopus" on a private match, which compares its offers and never answers one, and a quiet heads-up given to a search that says
//  more. Neither changes anything until it is turned on.
//

import SwiftUI

struct PrivateSell: View {
    let id: String
    var hasMinimum = false
    @State private var inbox: PrivateInbox?
    @State private var selling: SellModel?
    @State private var opened: String?
    @State private var says: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if ItemDealsFlags.shared.isOn, let inbox, isPriced(inbox) {
                SellCard(
                    deal: inbox.deal,
                    hasMinimum: hasMinimum,
                    onOpenDeal: { opened = $0 },
                    onSell: { selling = SellModel(ref: .privately(id), title: inbox.title) }
                )
                if inbox.deal?.state == "on", let line = inbox.recommendation?.line ?? inbox.noPick { DealNote(text: line) }
                if let says { DealNote(text: says).accessibilityIdentifier("privateSell.says") }
            }
        }
        .task { await read() }
        .modifier(SellsItem(selling: $selling, deal: $opened) { words in
            says = words
            Task { await read() }
        })
    }

    /// Something free has no prices to compare.
    private func isPriced(_ inbox: PrivateInbox) -> Bool {
        inbox.askingLine.map { !$0.lowercased().hasPrefix("free") } ?? false
    }

    private func read() async {
        guard ItemDealsFlags.shared.isOn,
              let fresh: PrivateInbox = try? await APIClient.shared.request(ListingItemEndpoints.privateInbox(id: id)) else { return }
        inbox = fresh
    }
}

/// "Let Pantopus handle it", on the page of a quiet heads-up for something to keep.
struct WatchHandled: View {
    let watchId: String
    @State private var finding: FindItemStart?

    var body: some View {
        if ItemDealsFlags.shared.isOn, DealPrivateFlags.shared.isOn {
            DealCard(
                title: "Let Pantopus handle it",
                line: "Say what it must have and by when. I look among listings too. You make every offer.",
                tone: .info,
                opens: true,
                identifier: "goods.watch.handle"
            ) { finding = FindItemStart(watchId: watchId) }
                .navigationDestination(item: $finding) { start in
                    FindItemScreen(start: start) { finding = nil }
                        .readableColumn()
                        .toolbar(.hidden, for: .navigationBar)
                        .pushedPage(start)
                }
        }
    }
}
