//
//  MomentsViewer+Profile.swift
//  Pantopus
//
//  From a Moment to the person: the face and the name at the top of the
//  viewer open their profile (a business's page for a business) in a sheet
//  over the Moment, which waits and plays on when the profile is closed.
//  Seen by's rows open the watcher's profile the same way.
//

import SwiftUI

/// Whose profile the viewer opens: a person's, or a business's page.
struct MomentsViewerProfile: Identifiable, Hashable {
    let id: String
    let isBusiness: Bool
    var initialChat: InboxConversationDestination?
    /// Where a business's page was opened from (Wave F).
    var source = BusinessPageSource.businessMoment

    /// The profile a face opens; none for the Pantopus account, nor for a made-up name (its id is the made-up name's).
    init?(_ author: MomentAuthorDTO) {
        guard author.kind != .pantopus, !author.madeUpName, !author.id.isEmpty else { return nil }
        id = author.id
        isBusiness = author.kind == .business
    }

    init(
        id: String,
        isBusiness: Bool,
        initialChat: InboxConversationDestination? = nil,
        source: BusinessPageSource = .businessMoment
    ) {
        self.id = id
        self.isBusiness = isBusiness
        self.initialChat = initialChat
        self.source = source
    }

    /// A chat with a business, started (or found again) as its page's Message button starts one. `source` says where it
    /// was opened from (Wave F: a Moment's chip, a Pulse reply's).
    static func chat(
        with businessId: String,
        name: String,
        initials: String,
        verified: Bool,
        source: BusinessPageSource? = nil
    ) async throws -> MomentsViewerProfile {
        let response: StartBusinessInquiryResponse = try await APIClient.shared.request(
            BusinessesEndpoints.startInquiry(businessId: businessId, subject: "Inquiry for \(name)", source: source)
        )
        let chat = InboxConversationDestination(
            mode: .room(id: response.roomId),
            displayName: name,
            initials: initials,
            identityKind: "business",
            verified: verified
        )
        return MomentsViewerProfile(id: businessId, isBusiness: true, initialChat: chat)
    }
}

extension MomentsViewer {
    /// The header's face and name open the author's profile; your own personal Moment's header opens nothing.
    var authorAction: (() -> Void)? {
        guard let author = model.ring?.author, !model.isMine || author.kind == .business,
              let profile = MomentsViewerProfile(author) else { return nil }
        return { session.profile = profile }
    }

    /// Wave B: single hydrated action chip above the bottom bar on a Business Moment.
    @ViewBuilder
    var businessActionChip: some View {
        if !isReplying, let moment = model.moment, let action = moment.action {
            let inactive = action.isInactive
            Button {
                guard !inactive else { return }
                handleBusinessAction(moment: moment, action: action)
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(businessActionIcon(action.type), size: 15, color: .white)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(inactive ? (action.status == "sold_out" ? "Sold out" : "Offer ended") : action.label)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        if let cta = action.cta, !cta.isEmpty, !inactive {
                            Text(cta)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Color.white.opacity(0.82))
                                .lineLimit(1)
                        }
                    }
                    if !inactive {
                        Icon(.chevronRight, size: 14, color: Color.white.opacity(0.85))
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(
                    Capsule().fill(inactive ? Color.black.opacity(0.55) : Theme.Color.businessSolid.opacity(0.92))
                )
                .overlay(Capsule().stroke(Color.white.opacity(0.24), lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .disabled(inactive)
            // Clear of the picture's bottom edge.
            .padding(.bottom, Spacing.s4)
            .accessibilityIdentifier("moments.viewer.businessAction")
        }
    }

    private func businessActionIcon(_ type: String) -> PantopusIcon {
        switch type {
        case "message": .messageSquare
        case "plan": .calendar
        case "pay_link": .creditCard
        case "booking": .calendarCheck
        case "catalog_item", "order_item": .shoppingBag
        case "coupon": .ticket
        default: .building2
        }
    }

    private func handleBusinessAction(moment: MomentDTO, action: MomentBusinessActionDTO) {
        let businessId = moment.business?.id ?? moment.author.id
        Task {
            try? await MomentsAPI.send(MomentsEndpoints.actionTap(id: moment.id))
        }
        switch action.type {
        // Its own people have no chat to start with it: they see the page.
        case "message" where !model.isMine:
            Task {
                do {
                    session.profile = try await MomentsViewerProfile.chat(
                        with: businessId,
                        name: moment.author.name,
                        initials: moment.author.initials,
                        verified: moment.author.verified,
                        source: .businessMoment
                    )
                } catch {
                    model.show(.init(text: (error as? APIError)?.errorDescription ?? "Couldn't open the chat. Try again."))
                }
            }
        case "plan":
            // The plan's own screen in Plans, as a Moment's plan opens.
            guard let planId = action.id else { return }
            model.close()
            DeepLinkRouter.shared.handle(path: "/plans/\(planId)")
        case "pay_link":
            // Paid over the Moment, which waits under it.
            guard let url = action.href.flatMap({ URL(string: InviteLinks.publicPageURLString(path: $0)) }) else { return }
            session.isPaying = true
            if !CheckoutLinks.open(url, onClosed: { session.isPaying = false }) {
                session.isPaying = false
                UIApplication.shared.open(url)
            }
        // Bought over the Moment, which waits under it (Wave D). Its own people see the page.
        case "order_item" where !model.isMine && action.item != nil:
            session.buying = action.item.map { MomentPurchase(item: $0, businessName: moment.author.name) }
        // A coupon is clipped from the person's own offers, in their home's mail. Its own people see the page.
        case "coupon" where !model.isMine && LaunchFeatures.mailbox && action.href?.hasPrefix("/app/mailbox") == true:
            model.close()
            // In the window in use, which opens the link below.
            MailboxRootViewModel.pendingShowOffers = MailboxAsk(sceneID: AppScenes.current?.session.persistentIdentifier)
            NotificationCenter.default.post(name: .mailboxShowOffers, object: nil)
            DeepLinkRouter.shared.handle(path: "/mailbox")
        default:
            session.profile = MomentsViewerProfile(id: businessId, isBusiness: true)
        }
    }

    /// A name mentioned in the caption ("Pulse, reinvented", `MomentsMentionCaption`) opens that person's profile.
    func openMention(_ person: MomentAuthorDTO) {
        if let profile = MomentsViewerProfile(person) { session.profile = profile }
    }
}

extension View {
    /// The profile a Moment's viewer opens: a sheet over it, as Seen by is, in the phone's own light or dark (the
    /// viewer is always dark). A sheet leaves the viewer on screen under it, so the Moment only waits.
    func momentsProfileSheet(_ profile: Binding<MomentsViewerProfile?>, systemScheme: ColorScheme) -> some View {
        sheet(item: profile) { shown in
            MomentsProfilePage(profile: shown) { profile.wrappedValue = nil }
                .presentationSizingPageOnIPad()
                .presentationDragIndicator(.visible)
                .presentationBackground(Theme.Color.appBg)
                // Over a post opened beside a list, this sheet is a screen of its own: what it opens keeps its Back.
                .environment(\.isOpenedBesideList, false)
                .environment(\.colorScheme, systemScheme)
                .preferredColorScheme(systemScheme)
        }
    }

    func momentsViewerProfile(session: MomentsWatchSession, systemScheme: ColorScheme) -> some View {
        momentsProfileSheet(Binding(get: { session.profile }, set: { session.profile = $0 }), systemScheme: systemScheme)
            .momentsPurchaseSheet(session: session, systemScheme: systemScheme)
            .modifier(MomentsViewerMakesWay(session: session))
    }

    /// Buying what the Moment sells (Wave D), in the phone's own light or dark.
    private func momentsPurchaseSheet(session: MomentsWatchSession, systemScheme: ColorScheme) -> some View {
        sheet(item: Binding(get: { session.buying }, set: { session.buying = $0 })) { purchase in
            MomentBuySheet(
                purchase: purchase,
                onAdded: { session.model.show(.init(text: "In your bag at \(purchase.businessName).")) },
                onOpenPage: {
                    session.buying = nil
                    session.profile = MomentsViewerProfile(id: purchase.item.businessId, isBusiness: true)
                }
            )
            .presentationBackground(Theme.Color.appBg)
            .environment(\.colorScheme, systemScheme)
            .preferredColorScheme(systemScheme)
        }
    }
}

/// A profile opened over a Moment, with what its buttons lead to: a message to them, another person's profile.
struct MomentsProfilePage: View {
    let profile: MomentsViewerProfile
    let onClose: @MainActor () -> Void

    @State private var path: [Step] = []
    @State private var shared: SharedLink?

    enum Step: Hashable, Sendable {
        case person(String)
        case business(String)
        case chat(InboxConversationDestination)
    }

    struct SharedLink: Identifiable {
        let id = UUID()
        let link: String
    }

    var body: some View {
        NavigationStack(path: $path) {
            // A page-sized sheet on an iPad: each page in the reading column, as in a tab's stack.
            page(profile.initialChat.map(Step.chat) ?? (profile.isBusiness ? .business(profile.id) : .person(profile.id)))
                .readableColumn()
                .navigationDestination(for: Step.self) { page($0).readableColumn().pushedPage($0) }
        }
        // A ring tapped here would open a second viewer over the first: the Moment under this page is one close away.
        .environment(\.momentsRingsPlay, false)
        .systemShareSheet(item: $shared) { [$0.link] }
        .mailClosesOnEscape("Back", dropsWords: !path.isEmpty, perform: onClose)
        .accessibilityIdentifier("moments.viewer.profile")
    }

    private func back() {
        if path.isEmpty { onClose() } else { path.removeLast() }
    }

    private var viewerId: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }

    @ViewBuilder
    private func page(_ step: Step) -> some View {
        switch step {
        case let .person(userId):
            PublicProfileView(
                userId: userId,
                onBack: back,
                onOpenMessages: { path.append(.chat(.directMessage(with: $0))) },
                onOpenProfile: { path.append(.person($0)) }
            )
            .toolbar(.hidden, for: .navigationBar)
        case let .business(businessId):
            BusinessProfileDestination(
                businessId: businessId,
                onBack: back,
                onOpenMessages: { path.append(.chat($0)) },
                onShare: { shared = SharedLink(link: $0) },
                onEdit: { _ in },
                // A business page opened over its Moment (Wave F), or over a coupon from Mail (Wave D).
                source: profile.source
            )
            .toolbar(.hidden, for: .navigationBar)
        case let .chat(destination):
            ChatConversationView(
                viewModel: ChatConversationViewModel(
                    mode: destination.threadMode,
                    counterparty: destination.counterparty,
                    counterpartyAvatarURL: destination.avatarURL.flatMap(URL.init(string:)),
                    currentUserId: viewerId,
                    initialTopic: destination.initialTopic
                ),
                mode: destination.kind,
                onOpenProfile: { path.append(.person($0)) },
                onBack: back
            )
            .toolbar(.hidden, for: .navigationBar)
            // The viewer closes by itself for a link (`MomentsViewerMakesWay`).
            .environment(\.closesChatSheet) {}
        }
    }
}

/// A link opened from what is over the Moment ("Verify my home" in a checkout) would open under it: the viewer closes,
/// in the window that opens the link.
private struct MomentsViewerMakesWay: ViewModifier {
    let session: MomentsWatchSession
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content.onChange(of: DeepLinkRouter.shared.pending(in: sceneID)) { _, link in
            guard link != nil, session.buying != nil || session.profile != nil else { return }
            session.buying = nil
            session.profile = nil
            session.model.close()
        }
    }
}
