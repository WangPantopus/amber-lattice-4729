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
    var comparing: GigComparing?
    /// What Compare bids last said of this task's bids.
    var compared: GigCompareResponse?
}

/// Compare bids, on one of them where that was tapped.
struct GigComparing: Hashable {
    var bidId: String?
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
            .navigationDestination(item: $pages.comparing) { page in
                CompareBidsScreen(
                    gigId: viewModel.gigId,
                    opensBid: page.bidId,
                    onBack: { pages.comparing = nil },
                    onOpenProfile: { id in
                        if let onOpenProfile { onOpenProfile(id) } else { DeepLinkRouter.shared.handle(path: "/user/\(id)") }
                    },
                    onOpenTask: { pages.comparing = nil }
                )
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage([viewModel.gigId, page.bidId])
            }
            .onChange(of: pages.comparing) { before, after in
                // Someone may have been hired there, or asked for a change.
                if before != nil, after == nil { Task { await viewModel.refreshSilently() } }
            }
    }
}

/// Over the poster's list of bids: all of them side by side, and what Pantopus may do for this task.
struct GigCompareEntry: View {
    let viewModel: GigDetailViewModel
    @Binding var pages: GigDealPages
    @State private var page: GigCompareResponse?
    @State private var instructing: LetPantopusModel?

    /// Another bid, or one that changed: what is said here is read again.
    private var bidsKey: [String] {
        viewModel.ownerBids.map { "\($0.id)|\($0.status ?? "")|\($0.counterStatus ?? "")|\($0.bidAmount ?? 0)" }
    }

    var body: some View {
        VStack(spacing: Spacing.s3) {
            DealCard(
                title: viewModel.priceStyle == .setPrice ? "Compare helpers" : "Compare bids",
                line: line,
                tone: .info,
                opens: true,
                identifier: "gigDetail.compareBids"
            ) { pages.comparing = GigComparing() }
            if let page, DealAgentFlags.shared.isOn {
                LetPantopusCard(page: page, isOffers: viewModel.priceStyle == .setPrice, identifier: "gigDetail.letPantopus") {
                    instructing = LetPantopusModel(gigId: viewModel.gigId, ruleId: page.liveDeal?.id)
                }
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .task(id: bidsKey) { await read() }
        .onChange(of: pages.comparing) { before, after in if before != nil, after == nil { Task { await read() } } }
        .sheet(item: $instructing) { sheet in
            LetPantopusSheet(
                model: sheet,
                onUse: { _ in
                    instructing = nil
                    Task { await read() }
                },
                onManual: { instructing = nil },
                onClose: { instructing = nil }
            )
        }
    }

    /// "Two bids for Saturday. Review by Friday at 4 PM."
    private var line: String {
        guard let page else { return "See what each one includes, side by side." }
        if page.bids.isEmpty { return page.empty?.line ?? "You\u{2019}ll get a notification when someone answers." }
        return ["\(page.title).", page.reviewLine].compactMap(\.self).joined(separator: " ")
    }

    private func read() async {
        if let fresh: GigCompareResponse = try? await APIClient.shared.request(GigScopeEndpoints.compare(gigId: viewModel.gigId)) {
            page = fresh
            pages.compared = fresh
        }
    }
}
