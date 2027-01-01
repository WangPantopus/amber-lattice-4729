//
//  PlansDestination.swift
//  Pantopus
//
//  The screen for each Plans route on the Plans tab's stack, and the plan's
//  chat (board A4) on top of the existing chat screen.
//

import SwiftUI

struct PlansDestination: View {
    let route: PlansRoute
    @Binding var path: [PlansRoute]
    let onHost: (PlansHostStart?) -> Void
    @Environment(\.plansListBesideMap) private var besideMap

    var body: some View {
        Group {
            switch route {
            case let .plan(id, intent):
                PlanScreen(planId: id, intent: intent, path: $path, onHost: onHost)
                    // The host's "You're bringing…" line stays while a screen is over the plan and goes once the
                    // plan's own screen is left.
                    .onDisappear { if !path.contains(route) { PlanBringHostClaim.shared.left(planId: id) } }
                    // Its table opens over it.
                    .opensPagesOverPlan(route)
            case let .requests(planId):
                PlanListBesideProfile(planId: planId, path: $path) { openProfile, personLeft in
                    PlanRequestsScreen(planId: planId, onOpenProfile: openProfile, onPersonLeft: personLeft) { pop() }
                }
            case let .whosComing(planId):
                PlanListBesideProfile(planId: planId, path: $path) { openProfile, personLeft in
                    PlanWhosComingScreen(
                        planId: planId,
                        onOpenProfile: openProfile,
                        onPersonLeft: personLeft,
                        onOpenRequests: { path.append(.requests(planId: planId)) },
                        onBack: { pop() }
                    )
                }
            case let .bringList(planId):
                PlanBringListRoute(planId: planId) { pop() }
            case let .change(planId, ask):
                PlanChangeScreen(planId: planId, ask: ask) { pop() }
            case let .pickDate(planId):
                PlanPickDateScreen(planId: planId) { pop() }
            case let .profile(userId):
                PlanPersonProfile(userId: userId, path: $path) { pop() }
            case let .post(postId):
                PulsePostDetailView(
                    postId: postId,
                    currentUserId: currentUserId,
                    onBack: { pop() },
                    onOpenProfile: { userId in path.append(.profile(userId: userId)) },
                    onEdit: { id in path.append(.editPost(postId: id)) },
                    onOpenBusiness: { business in
                        // The Plans stack has no business-profile route; the router opens it in the Place stack.
                        DeepLinkRouter.shared.handle(path: "/business/\(business)")
                    }
                )
                .toolbar(.hidden, for: .navigationBar)
            case let .editPost(postId):
                PulseComposeFlowView(
                    editingPostId: postId,
                    onCancel: { pop() },
                    onPosted: { _ in pop() }
                )
                .toolbar(.hidden, for: .navigationBar)
            case let .check(planId):
                PlanCheckScreen(planId: planId, onBack: { pop() }, onOpenChat: { path.append(.chatAbout($0, firstLine: $1)) })
            case let .checks(planId):
                PlanChecksScreen(planId: planId) { pop() }
            case let .planChat(chat):
                PlanChatScreen(route: chat) { pop() }
            case let .insights(asked):
                InsightsPage(asked: asked) { pop() }
            case let .chat(dest), let .chatAbout(dest, _):
                ChatConversationView(
                    viewModel: ChatConversationViewModel(
                        mode: dest.threadMode,
                        counterparty: dest.counterparty,
                        counterpartyAvatarURL: dest.avatarURL.flatMap(URL.init(string:)),
                        currentUserId: currentUserId ?? "",
                        initialComposerText: firstLine,
                        initialTopic: dest.initialTopic
                    ),
                    mode: dest.kind,
                    onOpenProfile: { userId in path.append(.profile(userId: userId)) },
                    onBack: { pop() }
                )
                .toolbar(.hidden, for: .navigationBar)
                .hidesTabBar(!besideMap)
            }
        }
        // A link that replaces the screen on top (another plan) must start a
        // fresh screen: the stack reuses its slot, and the old plan's state with it.
        .id(route)
        .environment(\.insightsStack, InsightsStack { path.append(.insights($0)) })
    }

    /// C2's "Something's wrong with this payment": the conversation's first line names the payment.
    private var firstLine: String {
        if case let .chatAbout(_, line) = route { return line }
        return ""
    }

    private var currentUserId: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// Takes this screen off the stack, wherever it is by now, and nothing else: a save can end after another page was
    /// opened beside the plan, or after the person went back.
    private func pop() {
        if let index = path.lastIndex(of: route) { path.remove(at: index) }
    }
}

/// The plan's group chat.
struct PlanChatRoute: Hashable, Identifiable {
    let roomId: String
    let planId: String
    let title: String
    let kind: PlanKind
    /// "Sun 1:25 PM".
    let when: String
    /// "Sam's place", or the place's name.
    let place: String
    /// Set once the chat is read-only.
    let closedNote: String?
    /// Everyone in, the host included.
    let peopleCount: Int?

    var id: String {
        roomId
    }
}

/// Board A4: the plan's chat is the existing chat screen, titled with the
/// plan, with the plan above the messages.
struct PlanChatScreen: View {
    let route: PlanChatRoute
    /// Back to the plan, or, open beside the plan, to the map.
    let onBack: @MainActor () -> Void
    /// A sender's profile, opened from their name or photo, on top of the chat.
    @State private var profileUserId: String?
    /// A conversation with them, from their profile's Message.
    @State private var directMessage: InboxConversationDestination?
    @Environment(\.plansListBesideMap) private var besideMap
    @Environment(\.planPageNextTo) private var nextTo
    @Environment(PlansPagesBeside.self) private var pages: PlansPagesBeside?

    /// The strip above the messages opens the plan; beside its plan there is nothing to open.
    private var openPlan: (@MainActor () -> Void)? {
        nextTo == .itsPlan ? nil : onBack
    }

    var body: some View {
        ChatConversationView(
            viewModel: ChatConversationViewModel(
                mode: .room(id: route.roomId),
                counterparty: .group(name: route.title, memberCount: route.peopleCount),
                currentUserId: PlansStoreReads.viewerId ?? ""
            ),
            mode: .dm,
            onOpenProfile: { profileUserId = $0 },
            onBack: { onBack() }
        )
        .environment(\.chatPlanContext, ChatPlanContext(
            kind: route.kind,
            when: route.when,
            place: route.place,
            closedNote: route.closedNote,
            onOpenPlan: openPlan
        ))
        .toolbar(.hidden, for: .navigationBar)
        .hidesTabBar(!besideMap)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planChat")
        // Asked for by "Message guests" while it is open: what was opened from it closes.
        .onChange(of: pages?.chatCalls) { (profileUserId, directMessage) = (nil, nil) }
        .navigationDestination(item: $profileUserId) { userId in
            PublicProfileView(
                userId: userId,
                onBack: { profileUserId = nil },
                onOpenMessages: { profile in directMessage = .directMessage(with: profile) },
                onOpenProfile: { profileUserId = $0 }
            )
            .toolbar(.hidden, for: .navigationBar)
            .readableColumn()
            .modifier(PlanChatEscape { profileUserId = nil })
            .navigationDestination(item: $directMessage) { dest in
                ChatConversationView(
                    viewModel: ChatConversationViewModel(
                        mode: dest.threadMode,
                        counterparty: dest.counterparty,
                        counterpartyAvatarURL: dest.avatarURL.flatMap(URL.init(string:)),
                        currentUserId: PlansStoreReads.viewerId ?? "",
                        initialTopic: dest.initialTopic
                    ),
                    mode: dest.kind
                ) { directMessage = nil }
                    .toolbar(.hidden, for: .navigationBar)
                    .hidesTabBar(!besideMap)
                    .readableColumn()
                    .modifier(PlanChatEscape { directMessage = nil })
            }
        }
    }
}

/// VoiceOver's two-finger scrub on a screen opened from the chat goes back to what is under it. Beside a plan it would
/// close the whole page otherwise (`PlansPageBeside`); on a phone the stack does it by itself.
private struct PlanChatEscape: ViewModifier {
    let close: () -> Void

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .accessibilityElement(children: .contain)
                .accessibilityAction(.escape) { close() }
        } else {
            content
        }
    }
}
