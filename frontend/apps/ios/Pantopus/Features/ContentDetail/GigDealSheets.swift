//
//  GigDealSheets.swift
//  Pantopus
//
//  What the task page opens while `gig_scope` is on: a helper's bid with answers, and for the poster Compare bids, a
//  drafted change to a bid, and "Let Pantopus handle it" (`docs/product/deal-agent/02-pilot-contract.md`). Kept out of
//  `GigDetailView.body`.
//

import SwiftUI

/// Which of them is open.
struct GigDealPages {
    var form: BidFormTarget?
    var asking: GigBidDTO?
    var comparing: OpenedPage?
}

struct GigDealSheets: ViewModifier {
    let viewModel: GigDetailViewModel
    @Binding var pages: GigDealPages
    @Binding var toast: ToastMessage?
    let onOpenProfile: (@MainActor (String) -> Void)?

    func body(content: Content) -> some View {
        content
            .sheet(item: $pages.form) { target in
                BidFormSheet(
                    target: target,
                    onSent: { words in
                        toast = ToastMessage(text: words, kind: .success)
                        Task { await viewModel.refreshSilently() }
                    },
                    onSetUpPayouts: {
                        pages.form = nil
                        DeepLinkRouter.shared.handle(path: "/settings/payments")
                    }
                )
            }
            .sheet(item: $pages.asking) { bid in
                AskForChangeSheet(
                    gigId: viewModel.gigId,
                    bidId: bid.id,
                    name: bid.bidder?.resolvedDisplayName ?? "them",
                    bidLine: GigOwnerBidsPanel.amountLabel(bid.bidAmount ?? bid.amount ?? 0)
                ) { words in
                    pages.asking = nil
                    guard let words else { return }
                    toast = ToastMessage(text: words, kind: .success)
                    Task { await viewModel.refreshSilently() }
                }
            }
            .navigationDestination(item: $pages.comparing) { _ in
                CompareBidsScreen(
                    gigId: viewModel.gigId,
                    onBack: { pages.comparing = nil },
                    onOpenProfile: { id in
                        if let onOpenProfile { onOpenProfile(id) } else { DeepLinkRouter.shared.handle(path: "/user/\(id)") }
                    }
                )
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
            }
            .onChange(of: pages.comparing) { before, after in
                // Someone may have been hired there, or asked for a change.
                if before != nil, after == nil { Task { await viewModel.refreshSilently() } }
            }
    }
}

/// Over the poster's list of bids: all of them side by side.
struct GigCompareEntry: View {
    let viewModel: GigDetailViewModel
    @Binding var pages: GigDealPages

    private var count: Int {
        viewModel.ownerBids.filter { ["pending", "countered", "pending_payment"].contains($0.status?.lowercased() ?? "pending") }.count
    }

    var body: some View {
        DealCard(
            title: "Compare bids",
            line: count == 0 ? "You\u{2019}ll get a notification when someone answers." : "See what each one includes, side by side.",
            tone: .info,
            opens: true,
            identifier: "gigDetail.compareBids"
        ) { pages.comparing = OpenedPage() }
            .padding(.horizontal, Spacing.s5)
            .padding(.top, 22)
    }
}
