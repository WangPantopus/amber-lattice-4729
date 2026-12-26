//
//  ItemTalkBeginning.swift
//  Pantopus
//
//  How a discussion about an item begins (`docs/product/deal-agent/07-items-contract.md`, section 9): a buyer's "Suggest terms first",
//  or a seller's "Suggest a change" to an offer that waits. What was sent opens the discussion there is then.
//

import SwiftUI

/// `GET /api/listings/:id/talks`: a buyer's own discussion about an item, and whether one can begin.
public struct ItemTalkList: Decodable, Sendable, Hashable {
    /// "Suggest terms first", beside "Make offer".
    public struct Start: Decodable, Sendable, Hashable {
        public let label: String
        public let line: String
        public let form: ItemTalkForm
    }

    public let talks: [ItemTalkItem]
    public let start: Start?
}

struct BeginsItemTalk: ViewModifier {
    @Binding var beginning: ItemTalkOfferModel?
    /// Who gets it, for a seller's answer.
    let name: String?
    /// The discussion there is now, and what to say.
    let onBegan: (_ talkId: String, _ words: ToastMessage) -> Void
    /// The item or the offer has moved on.
    let onStale: (String) -> Void
    @State private var steps = GigTalkSteps()

    func body(content: Content) -> some View {
        content.sheet(item: $beginning) { model in
            ItemTalkOfferSheet(
                model: model,
                onSend: { terms in await send(terms, model) },
                onStale: { stale($0) },
                onClose: { beginning = nil }
            )
        }
    }

    private func stale(_ words: String) {
        beginning = nil
        onStale(words)
    }

    private func send(_ terms: ItemTerms, _ model: ItemTalkOfferModel) async -> GigTalkSteps.Went {
        let subject = TalkSubject.listing(model.listingId)
        let offerId: String? = if case let .offer(id) = model.about { id } else { nil }
        let went = await steps.send(
            GigTalkStepBody(offerId: offerId, itemTerms: terms),
            to: { GigTalkEndpoints.begin(on: subject, body: $0) },
            lookUp: { try await Self.found(listingId: model.listingId, offerId: offerId) }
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
            onBegan(page.id, ToastMessage(text: name.map { "Sent to \($0)." } ?? "Sent. Nothing is sold.", kind: .success))
        }
        return went
    }

    /// The discussion a first step may have begun though its answer got lost.
    private static func found(listingId: String, offerId: String?) async throws -> GigTalkPage? {
        let api = APIClient.shared
        let talkId: String?
        if let offerId {
            let inbox: ItemInbox = try await api.request(ListingItemEndpoints.inbox(listingId: listingId))
            talkId = inbox.offers.first { $0.id == offerId }?.talk?.id
        } else {
            let mine: ItemTalkList = try await api.request(GigTalkEndpoints.list(on: .listing(listingId)))
            talkId = mine.talks.first?.id
        }
        guard let talkId else { return nil }
        return try await api.request(GigTalkEndpoints.page(on: .listing(listingId), talkId: talkId))
    }
}

/// Someone in a list of discussions about an item: who, the newest offer, whose turn.
struct ItemTalkRow: View {
    let item: ItemTalkItem
    var isOpen = false
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize { BidderFace(person: item.with, size: 40) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.with.name)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text(item.line.dotsStay)
                        .scaledFont(16, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    DealBadgeLabel(badge: item.badge).padding(.vertical, 2)
                    Text(item.statusLine.dotsStay)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .padding(.top, 3)
                    .accessibilityHidden(true)
            }
            .dealBox(isChosen: isOpen)
            .contentShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("itemTalk.\(item.id)")
    }
}
