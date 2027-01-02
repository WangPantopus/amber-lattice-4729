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
    /// A helper's first offer, before a bid, and the discussion that is open.
    var beginning: GigTalkBeginning?
    var talking: GigTalking?
    /// "Send a bid without it", or a change to the bid, while the terms are being discussed: a bid by hand ends that.
    var asksToBid = false

    /// This bid is in a discussion, or a change to it begins one.
    func discusses(_ bidId: String) -> Bool {
        guard let bid = compared?.bids.first(where: { $0.id == bidId }) else { return false }
        return bid.talk?.isLive == true || bid.propose?.form != nil
    }
}

/// A discussion over the task's page.
struct GigTalking: Hashable {
    let talkId: String
    /// What was just sent, where that opened it.
    var toast: String?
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
                    onOpenProfile: { openProfile($0) },
                    onOpenTask: { pages.comparing = nil }
                )
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage([viewModel.gigId, page.bidId])
            }
            .modifier(GigTalkPages(viewModel: viewModel, pages: $pages, toast: $toast, onOpenProfile: openProfile))
            .onChange(of: pages.comparing) { before, after in
                // Someone may have been hired there, or asked for a change.
                if before != nil, after == nil { Task { await viewModel.refreshSilently() } }
            }
    }

    private func openProfile(_ id: String) {
        if let onOpenProfile { onOpenProfile(id) } else { DeepLinkRouter.shared.handle(path: "/user/\(id)") }
    }
}

/// A helper's discussion of the terms, from the task's page: how it begins, its own page, and what is asked before a bid by hand
/// ends it.
private struct GigTalkPages: ViewModifier {
    let viewModel: GigDetailViewModel
    @Binding var pages: GigDealPages
    @Binding var toast: ToastMessage?
    let onOpenProfile: (String) -> Void

    func body(content: Content) -> some View {
        content
            .modifier(BeginsGigTalk(
                beginning: $pages.beginning,
                onBegan: { talkId, words in pages.talking = GigTalking(talkId: talkId, toast: words.text) },
                onStale: { words in
                    toast = ToastMessage(text: words, kind: .error)
                    Task { await viewModel.refreshSilently() }
                }
            ))
            .navigationDestination(item: $pages.talking) { page in
                GigTalkPageView(
                    model: GigTalkModel(
                        about: .gig(viewModel.gigId),
                        talkId: page.talkId,
                        toast: page.toast.map { ToastMessage(text: $0, kind: .success) }
                    ),
                    places: GigTalkPlaces(
                        onBack: { pages.talking = nil },
                        onOpenProfile: { onOpenProfile($0) },
                        onOpenTask: { pages.talking = nil },
                        onOpenBids: { bidId in
                            pages.talking = nil
                            pages.comparing = GigComparing(bidId: bidId)
                        }
                    )
                )
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(page)
            }
            .alert(
                viewModel.viewerCanEditBid ? "Change your bid by hand?" : "Send a bid without the discussion?",
                isPresented: $pages.asksToBid
            ) {
                Button("See the discussion") { pages.talking = viewModel.helperTalk.map { GigTalking(talkId: $0.id) } }
                Button(viewModel.viewerCanEditBid ? "Change my bid" : "Send a bid", role: .destructive) {
                    pages.form = viewModel.formTarget()
                }
                Button("Not now", role: .cancel) {}
            } message: {
                Text(endsDiscussion)
            }
            .onChange(of: pages.talking) { before, after in
                if before != nil, after == nil { Task { await viewModel.refreshSilently() } }
            }
    }

    private var endsDiscussion: String {
        let name = viewModel.helperTalk?.with.first ?? "the poster"
        let settled = viewModel.helperTalk?.state == "agreed" && !viewModel.viewerCanEditBid
        return (settled ? "You both like the terms you settled on, and that bid is sent from the discussion. " : "")
            + "A bid you send or change by hand ends the discussion with \(name)."
    }
}

/// A helper's own discussion of the terms, before their bid: the way back to it.
struct GigHelperTalk: View {
    let talk: GigTalkItem
    /// A bid stands beside it.
    let hasBid: Bool
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            GigTalkCard(
                isLive: talk.isLive,
                isSettled: talk.state == "agreed",
                lead: talk.isLive ? talk.line : nil,
                line: talk.statusLine,
                badge: talk.badge,
                identifier: "gigDetail.talk",
                action: onOpen
            )
            if talk.isLive, hasBid {
                DealNote(text: "Changing your bid or withdrawing it ends the discussion.").accessibilityIdentifier("gigDetail.talk.note")
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
    }
}

/// Over the poster's list of bids: all of them side by side, and what Pantopus may do for this task.
struct GigCompareEntry: View {
    let viewModel: GigDetailViewModel
    @Binding var pages: GigDealPages
    /// What came of a sheet over this: allowed, taken back, or why it couldn't be.
    let onSaid: (String, ToastKind) -> Void
    @Environment(\.scenePhase) private var scenePhase
    @State private var page: GigCompareResponse?
    @State private var instructing: LetPantopusModel?
    @State private var booking: BookingAsk?
    @State private var hours: HoursOfDeal?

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
                    instruct()
                }
            }
            if let before = page?.beforeBooking, let dealId = page?.liveDeal?.id {
                BeforeBookingLine(before: before, dealId: dealId) { hours = $0 }
            }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .task(id: bidsKey) { await read() }
        .task { await GigRoom.hearReservations { await read() } }
        .task { await GigRoom.hearStatus(of: viewModel.gigId) { await read() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await read() } } }
        .onChange(of: pages.comparing) { before, after in if before != nil, after == nil { Task { await read() } } }
        .sheet(item: $instructing) { sheet in
            LetPantopusSheet(
                model: sheet,
                onUse: { _ in
                    instructing = nil
                    askToBook(sheet.bookingAsk)
                },
                onManual: { instructing = nil },
                onClose: { instructing = nil }
            )
        }
        .asksToBook($booking, gigId: viewModel.gigId, onChange: instruct) { words in said(words, .success) }
        .changesHoldHours($hours) { said($0, $1) }
    }

    private func said(_ words: String?, _ kind: ToastKind) {
        if let words { onSaid(words, kind) }
        Task { await read() }
    }

    private func instruct() {
        instructing = LetPantopusModel(gigId: viewModel.gigId, ruleId: page?.liveDeal?.id)
    }

    /// "Handle everything" was turned on: whether I may also book is asked on a page of its own, once the sheet has closed.
    private func askToBook(_ next: BookingAsk?) {
        Task {
            await read()
            guard let next else { return }
            try? await Task.sleep(for: .milliseconds(450))
            booking = next
        }
    }

    /// "Two bids for Saturday. Review by Friday at 4 PM."
    private var line: String {
        guard let page else { return "See what each one includes, side by side." }
        if let reserved = page.reservation { return "\(reserved.title). \(reserved.state == "paying" ? reserved.lead : reserved.line)" }
        if let words = discussed(page) { return words }
        if page.bids.isEmpty { return page.empty?.line ?? "You\u{2019}ll get a notification when someone answers." }
        return ["\(page.title).", page.reviewLine].compactMap(\.self).joined(separator: " ")
    }

    /// "One bid for Saturday. Two for discussion, one waiting for you."
    private func discussed(_ page: GigCompareResponse) -> String? {
        let waiting = page.bids.compactMap(\.talk).filter(\.isLive).map(\.waitingOn) + (page.talks ?? []).map(\.waitingOn)
        guard !waiting.isEmpty else { return nil }
        let yours = waiting.filter { $0 == "you" }.count
        let count = DealWords.capital(DealWords.number(waiting.count))
        let whose = yours == 0 ? "" : yours == waiting.count ? ", waiting for you" : ", \(DealWords.number(yours)) waiting for you"
        return [page.bids.isEmpty ? nil : "\(page.title).", "\(count) for discussion\(whose)."].compactMap(\.self).joined(separator: " ")
    }

    private func read() async {
        if let fresh: GigCompareResponse = try? await APIClient.shared.request(GigScopeEndpoints.compare(gigId: viewModel.gigId)) {
            page = fresh
            pages.compared = fresh
        }
    }
}
