//
//  ItemPlaces.swift
//  Pantopus
//
//  An item's pages where they open over a page of the deal agent: the listing, its offers, the chat with the other person. Back leads
//  to where each was opened from.
//

import SwiftUI

/// What a link names of an item's page (`docs/product/deal-agent/07-items-contract.md`, section 11).
public enum ListingPart: Hashable, Sendable {
    case offers(String?)
    /// What people want to know, at one question where it is named.
    case ask(String?)
    case talk(String)
    /// How it changes hands.
    case handover(String?)

    init?(_ path: [String]) {
        let id = path.dropFirst().first
        switch path.first {
        case "offers": self = .offers(id.flatMap { UUID(uuidString: $0) == nil ? nil : $0.lowercased() })
        case "ask": self = .ask(id)
        case "talks":
            guard let id, UUID(uuidString: id) != nil else { return nil }
            self = .talk(id.lowercased())
        case "handover": self = .handover(id.flatMap { UUID(uuidString: $0) == nil ? nil : $0.lowercased() })
        default: return nil
        }
    }
}

/// Where such a link leads. With the switch off it opens the listing, as today, but for a discussion and a held card.
struct ListingPartScreen: View {
    let listingId: String
    let part: ListingPart
    let onBack: @MainActor () -> Void
    /// The switch has been asked about in this session.
    @State private var isKnown = DealItemsFlags.shared.isOn

    private var place: ItemPlace {
        if case let .talk(id) = part { return .talk(listingId: listingId, id: id) }
        if case let .handover(.some(offer)) = part { return .handover(listingId: listingId, offer: offer) }
        guard DealItemsFlags.shared.isOn else { return .listing(listingId) }
        return switch part {
        case let .offers(offer): .offers(listingId: listingId, offer: offer)
        case let .ask(key): .questions(listingId: listingId, key: key)
        case let .handover(offer): .handover(listingId: listingId, offer: offer)
        case .talk: .listing(listingId)
        }
    }

    var body: some View {
        Group {
            if isKnown {
                ItemPlaceView(place: place, onBack: onBack)
            } else {
                VStack(spacing: 0) {
                    DealTopBar(title: "", onBack: onBack)
                    DealSkeleton().padding(.horizontal, Spacing.s4)
                    Spacer(minLength: 0)
                }
                .background(Theme.Color.appBg)
            }
        }
        .task {
            _ = await DealItemsFlags.shared.isSureOn()
            isKnown = true
        }
    }
}

enum ItemPlace: Hashable {
    case listing(String)
    /// Something only people it fits can see. Its page is the one it always had.
    case privately(String)
    /// The seller's own listing, with what people want to know over it.
    case questions(listingId: String, key: String?)
    /// A seller's list, at one offer where it is named.
    case offers(listingId: String, offer: String?)
    /// A discussion. It opens for its two people whatever the switch says.
    case talk(listingId: String, id: String)
    /// How it changes hands with a card held; without an offer, whichever is under way.
    case handover(listingId: String, offer: String?)
    case person(id: String, name: String, topic: ChatInitialTopic?)
    case profile(String)
    case edit(String)
    case marketplace
}

struct ItemPlaceView: View {
    let place: ItemPlace
    /// What was just sent, over the discussion it began.
    var says: String?
    /// From the handover to the buyer's own offer, where that lies right under it.
    var onLookAgain: (@MainActor () -> Void)?
    let onBack: @MainActor () -> Void
    @State private var next: ItemPlace?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    /// What the page is made from.
    private struct Kept: Hashable {
        let place: ItemPlace
        let says: String?
    }

    private static var me: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }

    var body: some View {
        page
            // Most of these open pages of their own.
            .pushedPage(Kept(place: place, says: says))
            .navigationDestination(item: $next) { place in
                ItemPlaceView(place: place) { next = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(place)
            }
    }

    @ViewBuilder private var page: some View {
        switch place {
        case let .listing(id):
            listing(ListingDetailViewModel(listingId: id))
        case let .privately(id):
            DispatchDetailView(dispatchId: id, onBack: onBack)
        case let .questions(id, key):
            listing(ListingDetailViewModel(listingId: id), asks: .some(key))
        case let .talk(listingId, id):
            GigTalkPageView(
                model: GigTalkModel(
                    about: .listing(listingId), talkId: id, toast: says.map { ToastMessage(text: $0, kind: .success) }
                ),
                places: GigTalkPlaces(
                    onBack: onBack,
                    onOpenProfile: { next = .profile($0) },
                    onOpenTask: { next = .listing(listingId) },
                    onOpenBids: { _ in next = .offers(listingId: listingId, offer: nil) }
                )
            )
        case let .offers(listingId, offer):
            offers(listingId, opens: offer)
        case let .handover(listingId, offer):
            HandoverView(
                model: HandoverModel(listingId: listingId, offerId: offer),
                places: HandoverPlaces(
                    onBack: onBack,
                    onMessage: { person in
                        next = .person(
                            id: person.id,
                            name: person.displayName ?? "",
                            topic: ChatInitialTopic(topicType: "listing", topicRefId: listingId, title: "Listing")
                        )
                    },
                    onLookAgain: { if let onLookAgain { onLookAgain() } else { next = .listing(listingId) } },
                    onSeeOffer: { next = .offers(listingId: listingId, offer: $0) }
                )
            )
        case let .person(id, name, topic):
            ChatConversationView(
                viewModel: ChatConversationViewModel(
                    mode: .person(otherUserId: id),
                    counterparty: .person(
                        name: name,
                        initials: GigDetailViewModel.initialsFromName(name),
                        locality: nil,
                        verified: false,
                        online: false
                    ),
                    currentUserId: Self.me,
                    initialTopic: topic
                ),
                mode: .dm,
                onUseAIDraft: { _ in },
                onOpenProfile: { next = .profile($0) },
                onBack: onBack
            )
        case let .profile(id):
            PublicProfileView(userId: id) { onBack() }
        case let .edit(id):
            ListingComposeWizardView(
                mode: .edit(listingId: id, jumpToStep: nil),
                // swiftlint:disable:next trailing_closure
                onListingUpdated: { _ in onBack() }
            )
        case .marketplace:
            MarketplaceView(onOpenListing: { next = .listing($0) }, onCompose: {}, onBack: onBack)
        }
    }

    /// `asks`: opens what people want to know, at one question where it is named.
    private func listing(_ model: ListingDetailViewModel, asks: String?? = nil) -> some View {
        ListingDetailView(
            viewModel: model,
            opensQuestion: asks,
            onBack: onBack,
            onMessage: { listing in
                guard let sellerId = listing.userId else { return }
                let title = listing.title ?? "Listing"
                next = .person(
                    id: sellerId,
                    name: listing.creator?.resolvedDisplayName ?? title,
                    topic: ChatInitialTopic(topicType: "listing", topicRefId: listing.id, title: title)
                )
            },
            onOpenInbox: { tabs?.selected = .messages },
            onViewOffers: { next = .offers(listingId: $0.id, offer: nil) },
            onEditListing: { next = .edit($0.id) },
            onFindSimilar: { next = .marketplace },
            // For the two of a trade: the other one's chat, and their thing.
            onOpenChat: { chat in
                guard case let .person(otherUserId) = chat.mode else { return }
                next = .person(id: otherUserId, name: chat.displayName, topic: chat.initialTopic)
            },
            onOpenItem: { next = .listing($0) }
        )
    }

    private func offers(_ listingId: String, opens: String?) -> some View {
        ListingOffersView(
            viewModel: ListingOffersViewModel(
                listingId: listingId,
                onOpenBuyer: { next = .profile($0.id) },
                onMessageBuyer: { offer in
                    guard let buyer = offer.buyer else { return }
                    next = .person(
                        id: buyer.id,
                        name: ListingOffersViewModel.displayName(for: buyer),
                        topic: ChatInitialTopic(topicType: "listing", topicRefId: listingId, title: "Listing")
                    )
                },
                onEditPrice: { next = .edit(listingId) }
            ),
            opens: opens
        )
    }
}
