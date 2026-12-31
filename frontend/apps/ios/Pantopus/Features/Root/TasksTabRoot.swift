//
//  TasksTabRoot.swift
//  Pantopus
//
//  Tasks tab — neighbour gigs feed with map drill-down. Mirrors the
//  React Native Tasks tab (formerly the Nearby tab).
//
//  It has no place in the bar: a link opens it over a tab, in a sheet or, on
//  an iPad and the open Duo, in the whole window (`PresentedSurface`). There
//  its lists open their items beside them, as in the tabs' own stacks.
//

// swiftlint:disable file_length

import SwiftUI

// swiftlint:disable cyclomatic_complexity multiple_closures_with_trailing_closure type_body_length

/// Typed routes within the Tasks tab's NavigationStack.
public enum TasksRoute: Hashable {
    case gigDetail(gigId: String)
    case composeGig(category: String)
    /// A13.8 V1 single-screen composer. `editGigId` flips it into the
    /// owner-only "Edit gig" mode (prefill + `PATCH /api/gigs/:id`).
    case quickPostGig(category: String, editGigId: String?)
    case tasksMap(categoryKey: String)
    case gigSearch
    case listingDetail(listingId: String)
    case entityDetail(kind: MapEntityKind, id: String)
    case publicProfile(userId: String)
    case chatConversation(InboxConversationDestination)
    /// A post opened from a profile's Posts tab, and one of your own edited from its page.
    case post(postId: String)
    case editPost(postId: String)
    case listingOffers(listingId: String, titleHint: String?)
    case editListing(listingId: String, jumpToStep: ListingComposeStep?)
    /// Feed-scope quick links + Support Train rows (RN `gigs.tsx:433-441`).
    case myTasks
    /// "View insights" on something of your own (`opensInsights`).
    case insights(InsightsPath)
    case supportTrains
    case supportTrainDetail(supportTrainId: String)
    case manageTrain(trainId: String)
    /// Start a train, search trains, and a helper's own signup, as from Place and You (B14).
    case startSupportTrain
    case searchSupportTrains
    case editSignup(supportTrainId: String, reservation: SupportTrainReservationDTO, timeZoneId: String?)
    case placeholder(label: String)
}

/// NavigationStack wrapper for the Tasks tab.
public struct TasksTabRoot: View {
    @Environment(AuthManager.self) private var auth
    /// Leaving Pulse for another tab closes this surface (`PulseTabRoot`).
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The stack's routes; everything here reads and changes them through `path`.
    @State private var stack = RouteStack<TasksRoute>()
    /// On the copy of this root that wires a screen open beside a list (`openBeside(from:)`): where that screen stands.
    private var besidePlace: BesidePlace<TasksRoute>?
    /// The screens open beside a list now.
    @State private var besidePlaces = BesidePlaces<TasksRoute>()
    /// The stack as this root's screens see it: a screen open beside a list is on it, as if it were pushed.
    private var path: RouteStack<TasksRoute> {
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
            GigsFeedView(
                onOpenGig: { gigId in
                    path.append(.gigDetail(gigId: gigId))
                },
                onCompose: { category in
                    path.append(.composeGig(category: category.rawValue))
                },
                onOpenMap: { category in
                    path.append(.tasksMap(categoryKey: category.rawValue))
                },
                onOpenSearch: { path.append(.gigSearch) },
                onBack: onClose,
                onOpenSupportTrain: { trainId in
                    path.append(.supportTrainDetail(supportTrainId: trainId))
                },
                onOpenMyTasks: { path.append(.myTasks) },
                onOpenMySupportTrains: { path.append(.supportTrains) }
            )
            .closingOnEscape()
            .readableColumn()
            .environment(\.openBeside, openBeside(from: nil))
            .toolbar(.hidden, for: .navigationBar)
            .swipesBackFromEdge()
            .navigationDestination(for: TasksRoute.self) { route in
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

    /// The screens a list on this stack shows beside itself (`\.openBeside`): each wired as when it is pushed, on a copy
    /// of this root whose `path` has it right after its list, as in the Place stack (`HubTabRoot`).
    private func openBeside(from list: TasksRoute?) -> OpenBeside {
        OpenBeside { key in
            guard let route = TasksRoute(besideList: key) else { return nil }
            return AnyView(
                OpenedBesideScreen(route: route, from: list, among: besidePlaces) { place in
                    wired(at: place).destination(for: place.route)
                }
                .id(route)
            )
        }
    }

    private func wired(at place: BesidePlace<TasksRoute>) -> Self {
        var root = self
        root.besidePlace = place
        return root
    }

    /// Pushed screens with no Back of their own: they keep the system bar,
    /// which every other screen in this stack hides.
    static func usesSystemBar(_ route: TasksRoute) -> Bool {
        switch route {
        case .myTasks, .supportTrains, .listingOffers, .placeholder: true
        default: false
        }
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
        case let .gig(id):
            // The stack itself, not `path`: a task open beside the list stays there under the linked one, with what is
            // typed in it, where taking it off would ask "Discard changes?" over the new page.
            stack.replaceNavigationPath(NavigationPath())
            // `/gigs/new` is the web composer's path: open the native composer.
            if id == "new" {
                stack.append(.composeGig(category: GigsCategory.all.rawValue))
            } else {
                stack.append(.gigDetail(gigId: id))
            }
            _ = router.consume()
        default:
            break
        }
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

    @ViewBuilder
    private func destination(for route: TasksRoute) -> some View {
        switch route {
        case let .gigDetail(gigId):
            gigDetailDestination(gigId: gigId)
        case let .composeGig(category):
            composeGigDestination(category: category)
        case let .quickPostGig(category, editGigId):
            quickPostGigDestination(category: category, editGigId: editGigId)
        case let .tasksMap(categoryKey):
            tasksMapDestination(categoryKey: categoryKey)
        case .gigSearch:
            gigSearchDestination()
        case let .entityDetail(kind, id):
            entityDestination(kind: kind, id: id)
        case let .listingDetail(listingId):
            listingDetailDestination(listingId: listingId)
        case let .placeholder(label):
            NotYetAvailableView(tabName: label, icon: .info)
        case let .publicProfile(userId):
            publicProfileDestination(userId: userId)
        case let .chatConversation(dest):
            chatDestination(dest)
        case let .post(postId):
            PostPageDestination(postId: postId, currentUserId: currentUserId, onBack: pop) {
                path.append(.publicProfile(userId: $0))
            } onEdit: { path.append(.editPost(postId: $0)) }
        case let .editPost(postId):
            PulseComposeFlowView(editingPostId: postId, onCancel: pop) { _ in pop() }
        case let .listingOffers(listingId, titleHint):
            listingOffersDestination(listingId: listingId, titleHint: titleHint)
        case let .editListing(listingId, jumpToStep):
            editListingDestination(listingId: listingId, jumpToStep: jumpToStep)
        case let .insights(asked):
            InsightsPage(asked: asked) { pop() }
        case .myTasks:
            myTasksDestination()
        case .supportTrains:
            supportTrainsDestination()
        case let .supportTrainDetail(supportTrainId):
            supportTrainDetailDestination(supportTrainId: supportTrainId)
        case let .manageTrain(trainId):
            manageTrainDestination(trainId: trainId)
        case .startSupportTrain:
            startSupportTrainDestination()
        case .searchSupportTrains:
            searchSupportTrainsDestination()
        case let .editSignup(supportTrainId, reservation, timeZoneId):
            EditSignupFormView(supportTrainId: supportTrainId, reservation: reservation, timeZoneId: timeZoneId) {
                pop()
            }
        }
    }

    /// "My Tasks" quick link under the feed-scope chips.
    private func myTasksDestination() -> some View {
        MyTasksView(
            viewModel: MyTasksViewModel(
                onOpenTask: { dto in path.append(.gigDetail(gigId: dto.id)) },
                onOpenBids: { dto in path.append(.gigDetail(gigId: dto.id)) },
                onEditTask: { dto in
                    path.append(.quickPostGig(category: GigsCategory.all.rawValue, editGigId: dto.id))
                },
                onMessageWorker: { dto in path.append(.gigDetail(gigId: dto.id)) },
                onLeaveReview: { dto in path.append(.gigDetail(gigId: dto.id)) },
                onPostTask: {
                    path.append(.composeGig(category: GigsCategory.all.rawValue))
                },
                onRepost: { _ in
                    path.append(.composeGig(category: GigsCategory.all.rawValue))
                },
                onRebook: { gig in
                    path.append(.composeGig(category: GigsCategory.from(backendKey: gig.category).rawValue))
                }
            )
        )
    }

    /// "My Support Trains" quick link under the feed-scope chips.
    private func supportTrainsDestination() -> some View {
        SupportTrainsView(
            // Keep the explicit `onOpenTrain:` label — as a trailing closure this
            // resolves to the zero-argument initializer instead.
            viewModel: SupportTrainsViewModel(
                onStartTrain: {
                    Task { @MainActor in path.append(.startSupportTrain) }
                },
                onOpenTrain: { trainId in
                    Task { @MainActor in path.append(.supportTrainDetail(supportTrainId: trainId)) }
                },
                onSearch: {
                    Task { @MainActor in path.append(.searchSupportTrains) }
                }
            )
        )
    }

    private func startSupportTrainDestination() -> some View {
        StartSupportTrainWizardView(
            onDismiss: { Task { @MainActor in pop() } },
            onOpenTrain: { trainId in
                Task { @MainActor in
                    pop()
                    path.append(.supportTrainDetail(supportTrainId: trainId))
                }
            }
        )
    }

    private func searchSupportTrainsDestination() -> some View {
        SupportTrainsSearchView(
            viewModel: SupportTrainsSearchViewModel(
                onOpenTrain: { trainId in
                    Task { @MainActor in path.append(.supportTrainDetail(supportTrainId: trainId)) }
                },
                onCancel: { Task { @MainActor in pop() } }
            )
        )
    }

    /// A Support Train row tapped in the merged Tasks feed.
    private func supportTrainDetailDestination(supportTrainId: String) -> some View {
        SupportTrainDetailView(
            viewModel: SupportTrainDetailViewModel(trainId: supportTrainId),
            onBack: pop,
            onOpenManage: {
                Task { @MainActor in path.append(.manageTrain(trainId: supportTrainId)) }
            },
            onShare: {
                systemSheet = .share(items: [SupportTrainShareText.message(trainId: supportTrainId)])
            },
            onEditSignup: { reservation, zone in
                Task { @MainActor in
                    path.append(.editSignup(supportTrainId: supportTrainId, reservation: reservation, timeZoneId: zone))
                }
            },
            onMessageHost: { host in
                path.append(.chatConversation(InboxConversationDestination(
                    mode: .person(otherUserId: host.organizerUserId ?? ""),
                    displayName: host.organizerDisplayName,
                    initials: host.organizerInitials,
                    identityKind: nil,
                    verified: false
                )))
            },
            onOpenChat: { destination in
                path.append(.chatConversation(destination))
            },
            onOpenProfile: { path.append(.publicProfile(userId: $0)) }
        )
    }

    private func manageTrainDestination(trainId: String) -> some View {
        ManageTrainView(
            viewModel: ManageTrainViewModel(trainId: trainId),
            onClose: { Task { @MainActor in pop() } },
            // Someone who isn't an organizer gets the train's own page, as on the web.
            onNotOrganizer: {
                Task { @MainActor in
                    pop()
                    if path.last != .supportTrainDetail(supportTrainId: trainId) {
                        path.append(.supportTrainDetail(supportTrainId: trainId))
                    }
                }
            },
            onInviteHelpers: { _ in
                systemSheet = .share(items: [SupportTrainShareText.message(trainId: trainId, asOrganizer: true)])
            }
        )
    }

    private func composeGigDestination(category: String) -> some View {
        GigComposeWizardView(preselectedCategoryKey: category) { gigId in
            path.removeAll { item in
                if case .composeGig = item { return true }
                return false
            }
            path.append(.gigDetail(gigId: gigId))
        }
    }

    private func quickPostGigDestination(category: String, editGigId: String?) -> some View {
        PostGigV1View(
            viewModel: PostGigV1ViewModel(
                initialState: PostGigV1State(
                    form: PostGigV1Form(category: GigsCategory(rawValue: category) ?? .all)
                ),
                editGigId: editGigId
            ),
            onClose: pop
        ) { gigId in
            path.removeAll { item in
                if case .quickPostGig = item { return true }
                return false
            }
            path.append(.gigDetail(gigId: gigId))
        }
    }

    private func tasksMapDestination(categoryKey: String) -> some View {
        TasksMapView(
            viewModel: TasksMapViewModel(
                initialCategory: GigsCategory(rawValue: categoryKey) ?? .all
            ),
            onOpenTask: { taskId in
                Task { @MainActor in path.append(.gigDetail(gigId: taskId)) }
            },
            onCompose: { category in
                Task { @MainActor in path.append(.composeGig(category: category.rawValue)) }
            },
            onBack: pop
        )
    }

    private func gigSearchDestination() -> some View {
        GigSearchView(
            onOpenGig: { gigId in
                Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
            },
            onBack: pop
        )
    }

    private func publicProfileDestination(userId: String) -> some View {
        PublicProfileView(
            userId: userId,
            onBack: pop,
            onOpenMessages: { profile in
                Task { @MainActor in path.append(.chatConversation(.directMessage(with: profile))) }
            },
            onOpenGig: { gigId in
                Task { @MainActor in path.append(.gigDetail(gigId: gigId)) }
            },
            onOpenProfile: { reviewerId in
                Task { @MainActor in path.append(.publicProfile(userId: reviewerId)) }
            },
            onOpenPost: { postId in path.append(.post(postId: postId)) }
        )
    }

    private func editListingDestination(listingId: String, jumpToStep: ListingComposeStep?) -> some View {
        ListingComposeWizardView(
            mode: .edit(listingId: listingId, jumpToStep: jumpToStep),
            // swiftlint:disable:next trailing_closure
            onListingUpdated: { _ in pop() }
        )
    }

    @ViewBuilder
    private func entityDestination(kind: MapEntityKind, id: String) -> some View {
        switch kind {
        case .gig:
            gigDetailDestination(gigId: id)
        case .listing:
            listingDetailDestination(listingId: id)
        }
    }

    private func gigDetailDestination(gigId: String) -> some View {
        GigDetailView(
            viewModel: GigDetailViewModel(gigId: gigId),
            onBack: pop,
            onOpenChat: { destination in Task { @MainActor in path.append(.chatConversation(destination)) } },
            onOpenProfile: { path.append(.publicProfile(userId: $0)) }
        )
        // A gig link that replaces the open gig (a deep link while a detail is shown) must build a new
        // detail; without its own identity SwiftUI keeps the previous gig's view and model on screen.
        .id(gigId)
        .pushedPage(gigId)
    }

    private func listingDetailDestination(listingId: String) -> some View {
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
                // Tasks and Marketplace both present from the Pulse tab: switch to the marketplace.
                NeighborhoodDoorStore.shared.pendingSurface = .marketplace
            },
            onOpenChat: { chat in path.append(.chatConversation(chat)) },
            onOpenProfile: { path.append(.publicProfile(userId: $0)) },
            onOpenItem: { path.append(.listingDetail(listingId: $0)) }
        )
        .pushedPage(listingId)
    }

    private func chatDestination(_ dest: InboxConversationDestination) -> some View {
        ChatConversationView(
            viewModel: ChatConversationViewModel(
                mode: Self.chatMode(for: dest.mode),
                counterparty: Self.chatCounterparty(for: dest),
                currentUserId: currentUserId,
                initialTopic: dest.initialTopic,
                asBusinessUserId: dest.asBusinessUserId
            ),
            mode: dest.kind,
            roomPersonUserId: dest.personUserId,
            onUseAIDraft: { draft in
                path.append(Self.route(for: draft))
            },
            onOpenProfile: { userId in
                Task { @MainActor in path.append(.publicProfile(userId: userId)) }
            }
        ) {
            pop()
        }
    }

    private func listingOffersDestination(listingId: String, titleHint: String?) -> some View {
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

    private static func route(for draft: ChatAIDraftCard) -> TasksRoute {
        switch draft.type {
        case "gig": .composeGig(category: GigsCategory.all.rawValue)
        case "listing": .placeholder(label: "Open Marketplace to create listing")
        case "post": .placeholder(label: "Open Pulse composer from Messages tab")
        default: .placeholder(label: "Draft")
        }
    }
}

private extension TasksRoute {
    /// A list shared with the Place stack names its item by that stack's route: the same screen on this one. Nil for a
    /// screen this stack doesn't open beside a list.
    init?(besideList key: AnyHashable) {
        guard let route = key.base as? HubRoute else { return nil }
        switch route {
        case let .gigDetail(gigId): self = .gigDetail(gigId: gigId)
        case let .supportTrainDetail(supportTrainId): self = .supportTrainDetail(supportTrainId: supportTrainId)
        case let .publicProfile(userId): self = .publicProfile(userId: userId)
        default: return nil
        }
    }
}

#Preview {
    TasksTabRoot()
        .environment(AuthManager.previewSignedIn)
}
