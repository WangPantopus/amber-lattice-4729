//
//  MarketplaceTabRoot.swift
//  Pantopus
//
//  Marketplace tab — local listings grid. Mirrors the React Native
//  Marketplace tab; hosts its own NavigationStack. It has no place in the
//  bar: a link opens it over a tab, in a sheet or, on an iPad and the open
//  Duo, in the whole window (`PresentedSurface`).
//

import SwiftUI

// swiftlint:disable function_body_length multiple_closures_with_trailing_closure

/// Typed routes within the Marketplace tab's NavigationStack.
public enum MarketplaceRoute: Hashable {
    case listingDetail(listingId: String)
    case composeListing
    case editListing(listingId: String, jumpToStep: ListingComposeStep?)
    case listingOffers(listingId: String, titleHint: String?)
    case publicProfile(userId: String)
    case chatConversation(InboxConversationDestination)
    /// A post opened from a profile's Posts tab, and one of your own edited from its page.
    case post(postId: String)
    case editPost(postId: String)
    /// "View insights" on something of your own (`opensInsights`).
    case insights(InsightsPath)
}

/// NavigationStack wrapper for the Marketplace tab.
public struct MarketplaceTabRoot: View {
    @Environment(AuthManager.self) private var auth
    /// Leaving Pulse for another tab closes this surface (`PulseTabRoot`).
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The stack's routes; everything here reads and changes them through `path`.
    @State private var stack = RouteStack<MarketplaceRoute>()
    /// On the copy of this root that wires a screen open beside a list (`openBeside(from:)`): where that screen stands.
    private var besidePlace: BesidePlace<MarketplaceRoute>?
    /// The screens open beside a list now.
    @State private var besidePlaces = BesidePlaces<MarketplaceRoute>()
    /// The stack as this root's screens see it: a screen open beside a list is on it, as if it were pushed.
    private var path: RouteStack<MarketplaceRoute> {
        get { stack.seen(from: besidePlace, with: besidePlaces) }
        nonmutating set { stack.take(newValue, from: besidePlace, with: besidePlaces) }
    }

    @State private var router = DeepLinkRouter.shared
    @State private var systemSheet: SystemSheetRequest?

    /// Closes the sheet or cover this surface is presented in (from the Pulse tab).
    private let onClose: (@MainActor () -> Void)?

    public init(onClose: (@MainActor () -> Void)? = nil) {
        self.onClose = onClose
    }

    private var currentUserId: String {
        if case let .signedIn(user) = auth.state { return user.id }
        return ""
    }

    private static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let joined = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return joined.isEmpty ? "··" : joined
    }

    public var body: some View {
        NavigationStack(path: navigationPathBinding) {
            MarketplaceView(
                onOpenListing: { listingId in
                    path.append(.listingDetail(listingId: listingId))
                },
                onCompose: { path.append(.composeListing) },
                onBack: onClose
            )
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            // The grid's Back; a page pushed over it keeps its own keys, and Esc leaves the search box first.
            .closesOnEscape(enabled: onClose != nil && !TextEditingState.shared.isEditing(in: rootTabs?.sceneID)) { onClose?() }
            .swipesBackFromEdge()
            .navigationDestination(for: MarketplaceRoute.self) { route in
                destination(for: route)
                    .readableColumn()
                    .environment(\.openBeside, openBeside(from: route))
                    .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
                    .modifier(OwnHeaderBar(drawsOwnHeader: !Self.usesSystemBar(route)))
            }
        }
        .onChange(of: router.pending(in: rootTabs?.sceneID)) { _, pending in
            consumeDeepLinkIfNeeded(pending: pending)
        }
        .task {
            consumeDeepLinkIfNeeded(pending: router.pending(in: rootTabs?.sceneID))
        }
        .systemSheet($systemSheet)
    }

    private var navigationPathBinding: Binding<NavigationPath> {
        Binding(
            get: { stack.navigationPath },
            set: { stack.replaceNavigationPath($0) }
        )
    }

    private func consumeDeepLinkIfNeeded(pending: DeepLinkRouter.Destination?) {
        guard let pending else { return }
        switch pending {
        case let .listing(id):
            path.replaceNavigationPath(NavigationPath())
            path.append(.listingDetail(listingId: id))
            _ = router.consume()
        default:
            break
        }
    }

    /// The screens a list on this stack shows beside itself (a listing's offers: who made one), each wired as when it is
    /// pushed, on a copy of this root whose `path` has it right after its list, as in the Place stack (`HubTabRoot`).
    private func openBeside(from list: MarketplaceRoute?) -> OpenBeside {
        OpenBeside { key in
            // The lists name their items by the Place stack's routes.
            guard case let .publicProfile(userId) = key.base as? HubRoute else { return nil }
            let route = MarketplaceRoute.publicProfile(userId: userId)
            return AnyView(
                OpenedBesideScreen(route: route, from: list, among: besidePlaces) { place in
                    wired(at: place).destination(for: place.route)
                }
                .id(route)
            )
        }
    }

    private func wired(at place: BesidePlace<MarketplaceRoute>) -> Self {
        var root = self
        root.besidePlace = place
        return root
    }

    /// A pushed page's own Back takes that page, with what is open beside it. The Back of a screen open beside its list
    /// closes only that screen.
    @MainActor
    private func pop() {
        if besidePlace != nil {
            if !path.isEmpty { path.removeLast() }
        } else if !stack.isEmpty {
            stack.removeLast()
        }
    }

    /// Pushed screens with no Back of their own: they keep the system bar,
    /// which every other screen in this stack hides.
    static func usesSystemBar(_ route: MarketplaceRoute) -> Bool {
        if case .listingOffers = route { return true }
        return false
    }

    // swiftlint:disable:next cyclomatic_complexity
    @ViewBuilder private func destination(for route: MarketplaceRoute) -> some View {
        switch route {
        case let .listingDetail(listingId):
            ListingDetailView(
                viewModel: ListingDetailViewModel(listingId: listingId),
                onBack: pop,
                onMessage: { listing in
                    Task { @MainActor in
                        guard let sellerId = listing.userId else { return }
                        // The chat is with the seller; the listing is its topic.
                        let title = listing.title ?? "Listing"
                        let name = listing.creator?.resolvedDisplayName ?? title
                        path.append(.chatConversation(InboxConversationDestination(
                            mode: .person(otherUserId: sellerId),
                            displayName: name,
                            initials: Self.initials(from: name),
                            identityKind: nil,
                            verified: listing.creator?.resolvedVerified ?? false,
                            initialTopic: ChatInitialTopic(topicType: "listing", topicRefId: listing.id, title: title)
                        )))
                    }
                },
                onOpenInbox: {
                    // The seller's own "Message" opens their Messages inbox.
                    rootTabs?.selected = .messages
                },
                onViewOffers: { dto in
                    Task { @MainActor in
                        path.append(.listingOffers(listingId: dto.id, titleHint: dto.title))
                    }
                },
                onEditListing: { dto in
                    Task { @MainActor in
                        path.append(.editListing(listingId: dto.id, jumpToStep: nil))
                    }
                },
                onFindSimilar: {
                    // This stack's root is the marketplace.
                    Task { @MainActor in path.removeAll { _ in true } }
                },
                onOpenChat: { chat in path.append(.chatConversation(chat)) },
                onOpenProfile: { path.append(.publicProfile(userId: $0)) },
                onOpenItem: { path.append(.listingDetail(listingId: $0)) }
            )
            .pushedPage(listingId)
            // A listing link that replaces the open listing (a deep link while a detail is shown) must
            // build a new detail; without its own identity SwiftUI keeps the previous listing on screen.
            .id(listingId)
        case .composeListing:
            ListingComposeWizardView { listingId in
                path.removeAll { route in
                    if case .composeListing = route { return true }
                    return false
                }
                path.append(.listingDetail(listingId: listingId))
            }
        case let .editListing(listingId, jumpToStep):
            ListingComposeWizardView(
                mode: .edit(listingId: listingId, jumpToStep: jumpToStep),
                // swiftlint:disable:next trailing_closure
                onListingUpdated: { _ in pop() }
            )
        case let .listingOffers(listingId, titleHint):
            ListingOffersView(
                viewModel: ListingOffersViewModel(
                    listingId: listingId,
                    listingTitleHint: titleHint,
                    onShareListing: {
                        let name = titleHint ?? "this listing"
                        systemSheet = .share(
                            items: ["Check out \(name) on Pantopus — \(InviteLinks.publicPageURLString(path: "/listing/\(listingId)"))"]
                        )
                    },
                    onOpenBuyer: { buyer in
                        Task { @MainActor in path.append(.publicProfile(userId: buyer.id)) }
                    },
                    onMessageBuyer: { offer in
                        guard let chat = ListingOffersViewModel.buyerChat(
                            for: offer, listingId: listingId, listingTitle: titleHint
                        ) else { return }
                        Task { @MainActor in path.append(.chatConversation(chat)) }
                    },
                    onEditPrice: {
                        Task { @MainActor in
                            path.append(.editListing(listingId: listingId, jumpToStep: .price))
                        }
                    }
                ),
                onOpenChat: { chat in path.append(.chatConversation(chat)) }
            )
            .pushedPage(listingId)
        case let .publicProfile(userId):
            PublicProfileView(
                userId: userId,
                onBack: pop,
                onOpenMessages: { profile in
                    Task { @MainActor in path.append(.chatConversation(.directMessage(with: profile))) }
                },
                onOpenGig: { gigId in
                    // The Marketplace stack has no gig-detail route; hand
                    // the public `/gig/:id` link to the router, which
                    // switches to the Tasks tab and pushes it there
                    // (`RootTabView.swift:149`, `TasksTabRoot.swift:100`).
                    Task { @MainActor in DeepLinkRouter.shared.handle(path: "/gig/\(gigId)") }
                },
                onOpenProfile: { reviewerId in
                    Task { @MainActor in path.append(.publicProfile(userId: reviewerId)) }
                },
                onOpenPost: { postId in
                    Task { @MainActor in path.append(.post(postId: postId)) }
                }
            )
        case let .post(postId):
            PostPageDestination(
                postId: postId,
                currentUserId: currentUserId,
                onBack: pop,
                onOpenProfile: { path.append(.publicProfile(userId: $0)) },
                onEdit: { path.append(.editPost(postId: $0)) }
            )
        case let .insights(asked):
            InsightsPage(asked: asked) { pop() }
        case let .editPost(postId):
            PulseComposeFlowView(editingPostId: postId, onCancel: { pop() }) { _ in pop() }
        case let .chatConversation(dest):
            ChatConversationView(
                viewModel: ChatConversationViewModel(
                    mode: Self.chatMode(for: dest.mode),
                    counterparty: Self.chatCounterparty(for: dest),
                    currentUserId: currentUserId,
                    initialTopic: dest.initialTopic
                ),
                mode: dest.kind,
                roomPersonUserId: dest.personUserId,
                onUseAIDraft: { draft in
                    if draft.type == "listing" {
                        path.append(.composeListing)
                    }
                },
                onOpenProfile: { userId in
                    Task { @MainActor in path.append(.publicProfile(userId: userId)) }
                }
            ) {
                pop()
            }
        }
    }

    private static func chatMode(for mode: InboxConversationDestination.Mode) -> ChatThreadMode {
        switch mode {
        case .ai: .ai
        case let .room(id): .room(id: id)
        case let .person(otherUserId): .person(otherUserId: otherUserId)
        }
    }

    private static func chatCounterparty(for dest: InboxConversationDestination) -> ChatCounterparty {
        switch dest.mode {
        case .ai:
            .ai(name: dest.displayName)
        case .room:
            .group(name: dest.displayName, memberCount: nil)
        case .person:
            .person(
                name: dest.displayName,
                initials: dest.initials,
                locality: nil,
                verified: dest.verified,
                online: false
            )
        }
    }
}

#Preview {
    MarketplaceTabRoot()
        .environment(AuthManager.previewSignedIn)
}
