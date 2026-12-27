//
//  GigTalkBeginning.swift
//  Pantopus
//
//  How a discussion begins, and where a link to one leads (`docs/product/deal-agent/05-negotiation-contract.md`, section 6): a
//  poster answers a bid with an offer or a question, a helper suggests terms before they bid. What was sent opens the
//  discussion, on its own page or beside the bids.
//

import SwiftUI

/// What is about to be sent first.
@MainActor
struct GigTalkBeginning: Identifiable {
    enum What {
        case offer(GigOfferModel)
        case ask([GigTalkPoint])
    }

    let id = UUID()
    let gigId: String
    /// The bid a poster answers; nil for a helper's own first offer.
    var bidId: String?
    /// Who gets it.
    let name: String
    let what: What
    /// "$70", of the bid that is asked about.
    var price: String?

    /// "Suggest a change" on a bid.
    static func change(_ bid: GigCompareBid, gigId: String) -> GigTalkBeginning? {
        guard let form = bid.propose?.form else { return nil }
        return GigTalkBeginning(gigId: gigId, bidId: bid.id, name: bid.person.first, what: .offer(GigOfferModel(
            gigId: gigId,
            about: .bid(bid.id),
            form: form,
            heading: "Suggest a change to \(bid.person.first)",
            table: DealRowDTO(label: "\(bid.person.first)\u{2019}s bid", value: DealMoney.text(cents: bid.amountCents)),
            isPoster: true
        )))
    }

    /// "Ask what's missing" on a bid that leaves something open.
    static func question(_ bid: GigCompareBid, gigId: String) -> GigTalkBeginning? {
        guard let points = bid.propose?.canAsk, !points.isEmpty else { return nil }
        return GigTalkBeginning(
            gigId: gigId, bidId: bid.id, name: bid.person.first, what: .ask(points), price: DealMoney.text(cents: bid.amountCents)
        )
    }

    /// "Suggest terms first" on a task.
    static func first(_ start: GigTalkList.Start, gigId: String) -> GigTalkBeginning {
        GigTalkBeginning(gigId: gigId, name: "them", what: .offer(GigOfferModel(
            gigId: gigId, about: .first, form: start.form, heading: start.label, line: start.line, isPoster: false
        )))
    }
}

/// A discussion that was just begun: its own page says so, once.
struct GigTalkBegun {
    let talkId: String
    let words: ToastMessage

    func words(for id: String) -> ToastMessage? {
        id == talkId ? words : nil
    }
}

/// The sheet of a beginning, and what comes of it.
struct BeginsGigTalk: ViewModifier {
    @Binding var beginning: GigTalkBeginning?
    /// The discussion there is now, and what to say.
    let onBegan: (_ talkId: String, _ words: ToastMessage) -> Void
    /// The task or the bid has moved on.
    let onStale: (String) -> Void
    @State private var steps = GigTalkSteps()

    func body(content: Content) -> some View {
        content.sheet(item: $beginning) { begun in
            switch begun.what {
            case let .offer(model):
                GigOfferSheet(
                    model: model,
                    onSend: { terms in await send(GigTalkStepBody(bidId: begun.bidId, terms: terms), begun) },
                    onStale: { stale($0) },
                    onClose: { beginning = nil }
                )
            case let .ask(points):
                GigAskSheet(
                    name: begun.name,
                    line: "\(begun.name)\u{2019}s \(begun.price.map { "\($0) " } ?? "")bid doesn\u{2019}t say "
                        + "\(points.count == 1 ? "this" : "these") yet.",
                    points: points,
                    onSend: { about in await send(GigTalkStepBody(bidId: begun.bidId, about: about), begun) },
                    onClose: { beginning = nil }
                )
            }
        }
    }

    private func stale(_ words: String) {
        beginning = nil
        onStale(words)
    }

    private func send(_ body: GigTalkStepBody, _ begun: GigTalkBeginning) async -> GigTalkSteps.Went {
        let gigId = begun.gigId
        let went = await steps.send(
            body,
            to: { GigTalkEndpoints.begin(on: .gig(gigId), body: $0) },
            lookUp: { try await Self.found(gigId: gigId, bidId: begun.bidId) }
        )
        if let words = went.words {
            if let other = went.other {
                beginning = nil
                onBegan(other, ToastMessage(text: words, kind: .neutral))
            } else if went.isStale {
                stale(words)
            }
        } else if let page = went.page {
            beginning = nil
            onBegan(page.id, ToastMessage(text: begun.bidId == nil ? "Sent. Nothing is booked." : "Sent to \(begun.name).", kind: .success))
        }
        return went
    }

    /// The discussion a first step may have begun though its answer got lost.
    private static func found(gigId: String, bidId: String?) async throws -> GigTalkPage? {
        let api = APIClient.shared
        let talkId: String?
        if let bidId {
            let page: GigCompareResponse = try await api.request(GigScopeEndpoints.compare(gigId: gigId))
            talkId = page.bids.first { $0.id == bidId }?.talk?.id
        } else {
            let mine: GigTalkList = try await api.request(GigTalkEndpoints.list(on: .gig(gigId)))
            talkId = mine.talks.first?.id
        }
        guard let talkId else { return nil }
        return try await api.request(GigTalkEndpoints.page(on: .gig(gigId), talkId: talkId))
    }
}

/// Where a link to a discussion leads. It opens for its two people whatever the switch says; a poster on a big screen has it
/// beside the bids.
struct GigTalkScreen: View {
    let gigId: String
    let talkId: String
    let onBack: @MainActor () -> Void
    let onOpenProfile: @MainActor (String) -> Void
    /// The task's own page, where it isn't the one under this.
    var onOpenTask: (@MainActor () -> Void)?
    @State private var model: GigTalkModel
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    init(
        gigId: String,
        talkId: String,
        toast: ToastMessage? = nil,
        onBack: @escaping @MainActor () -> Void,
        onOpenProfile: @escaping @MainActor (String) -> Void,
        onOpenTask: (@MainActor () -> Void)? = nil
    ) {
        self.gigId = gigId
        self.talkId = talkId
        self.onBack = onBack
        self.onOpenProfile = onOpenProfile
        self.onOpenTask = onOpenTask
        _model = State(initialValue: GigTalkModel(about: .gig(gigId), talkId: talkId, toast: toast))
    }

    var body: some View {
        if WideLayout.mayBeBigScreen, model.page?.isHelpers == false, GigScopeFlags.shared.isOn {
            CompareBidsView(
                gigId: gigId,
                opens: .talk(talkId),
                begun: model.toast.map { GigTalkBegun(talkId: talkId, words: $0) },
                onBack: onBack,
                onOpenProfile: onOpenProfile,
                onOpenTask: openTask
            )
        } else {
            GigTalkPageView(
                model: model,
                places: GigTalkPlaces(onBack: onBack, onOpenProfile: onOpenProfile, onOpenTask: openTask) { bidId in
                    open("pantopus://gigs/\(gigId)/bids\(bidId.map { "/\($0)" } ?? "")")
                }
            )
        }
    }

    private func openTask() {
        if let onOpenTask { onOpenTask() } else { open("pantopus://gigs/\(gigId)") }
    }

    private func open(_ link: String) {
        if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
    }
}
