//
//  HomeClaimReviewView.swift
//  Pantopus
//
//  H6 — Per-home **owner** claim review (RN
//  `src/app/homes/[id]/owners/review-claim.tsx`). Reached from the
//  Owners list top-bar action.
//
//  Deliberately separate from `Features/ReviewClaims/*`, which is the
//  platform-admin queue on `/api/admin/claims*`. Nothing here talks to
//  `AdminEndpoints`.
//
//  Layout follows A08 "Review claims" (tabbed card list) with the A13.3
//  "Review Claim" verdict palette on each card's action row.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// Owner-facing claim triage for one home.
public struct HomeClaimReviewView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var visible = false
    @State private var queue: HomeResidencyQueueViewModel
    @State private var viewModel: HomeClaimReviewViewModel
    @State private var verdictConfirm: VerdictConfirm?
    @State private var relationshipConfirm: RelationshipConfirm?
    @State private var residencyTarget: HomeResidencyReviewViewModel?
    /// The request reviewed beside the queue on a big screen, where phones have the sheet (`residencyTarget`).
    @State private var residencyBeside = BesideForm<HomeResidencyRequest>()
    /// Where a tap was going while a reason typed beside the queue wasn't sent.
    @State private var leaving: (@MainActor () -> Void)?
    @State private var showingResidencyHistory = false
    @State private var evidenceTarget: PrivateClaimEvidenceViewModel?
    @State private var relationshipTarget: HomeRelationshipViewModel?
    @State private var savedDecisions = SavedReviewDecisions()

    /// Opened over a screen (Members), where Esc is its Back; pushed, it isn't.
    private let closesOnEscape: Bool
    private let onBack: @MainActor () -> Void

    public init(
        homeId: String,
        initialTab: HomeClaimReviewTab = .ownership,
        closesOnEscape: Bool = false,
        onBack: @escaping @MainActor () -> Void
    ) {
        let model = HomeClaimReviewViewModel(homeId: homeId)
        model.selectedTab = initialTab
        _viewModel = State(initialValue: model)
        _queue = State(initialValue: .live(homeId: homeId))
        self.closesOnEscape = closesOnEscape
        self.onBack = onBack
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            // At the accessibility sizes these links wait in the top bar's menu,
            // so the pinned chrome leaves the claims most of the screen.
            if !dynamicTypeSize.isAccessibilitySize {
                VStack(spacing: Spacing.s0) { reviewActions }.besideFold()
            }
            HomeClaimReviewTabStrip(tabs: tabItems, selection: tabBinding)
            if viewModel.selectedTab == .residency {
                HomeResidencyQueueView(
                    model: queue,
                    opened: $residencyBeside.opened,
                    onReview: { claimId, action in
                        residencyTarget = .live(homeId: viewModel.homeId, claimId: claimId, action: action)
                    },
                    onDecided: { savedDecisions = .current(homeId: viewModel.homeId) }
                )
                .asksBeforeDiscarding($residencyBeside, replacesBack: false) {
                    leaving?()
                    leaving = nil
                }
            } else { stateBody(for: viewModel.state) }
        }
        // Claims in two columns, or the queue and its review, take an iPad window's whole width.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .swipeBackDisabled(residencyBeside.hasChanges)
        // In the sheet Members opens, a swipe down waits too: Back asks.
        .interactiveDismissDisabled(residencyBeside.hasChanges)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("homeClaimReview")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .onAppear { visible = true
            savedDecisions = .current(homeId: viewModel.homeId)
        }
        .onChange(of: [
            relationshipTarget == nil, residencyTarget == nil, residencyBeside.item == nil, viewModel.selectedTab == .residency
        ]) { _, _ in
            savedDecisions = .current(homeId: viewModel.homeId)
        }
        .onDisappear { visible = false
            queue.suspend()
        }
        .onChange(of: queueActive) { _, _ in updateQueueVisibility() }
        .onChange(of: queue.isCurrent) { _, current in
            guard !current else { return }
            queue.suspend()
            residencyBeside.close()
        }
        .homeSheet(item: $evidenceTarget, onDismiss: { Task { await viewModel.refresh() } }, page: { target in
            PrivateClaimEvidenceView(model: target)
        })
        .sheet(item: $relationshipTarget, onDismiss: { Task { await viewModel.refresh() } }, content: { target in
            HomeRelationshipView(model: target)
                // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
                // doesn't pass its content's height to the card); the full sheet on phones, as before.
                .cardIdealHeight(760)
                .presentationDetentsFittingContentOnIPad([.large])
        })
        .sheet(item: $residencyTarget, onDismiss: { Task { await viewModel.refresh() } }, content: { target in
            HomeResidencyReviewView(model: target)
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                .presentationSizingPageOnIPad()
        })
        .sheet(isPresented: $showingResidencyHistory, onDismiss: { Task { await viewModel.refresh() } }, content: {
            HomeResidencyHistoryView(homeId: viewModel.homeId) { showingResidencyHistory = false }
                // A card sized to what it says in the middle of an iPad window; the full sheet on phones, as before.
                .presentationDetentsFittingContentOnIPad([.large])
        })
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s10)
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.clearToast()
                    }
            }
        }
    }

    private var queueActive: Bool {
        visible && scenePhase == .active && viewModel.selectedTab == .residency
            && residencyTarget == nil && !showingResidencyHistory && evidenceTarget == nil
            && relationshipTarget == nil && verdictConfirm == nil && relationshipConfirm == nil
    }

    private func updateQueueVisibility() {
        if queueActive {
            queue.resume()
            Task { await queue.refresh() }
        } else { queue.suspend() }
    }

    @ViewBuilder
    private var reviewActions: some View {
        if savedDecisions.relationship {
            Button("Check an unfinished ownership decision") {
                queue.suspend()
                relationshipTarget = HomeRelationshipViewModel(homeId: viewModel.homeId)
            }
            .frame(minHeight: 44)
            .padding(Spacing.s3)
            .accessibilityIdentifier("homeClaimReview.relationshipRecovery")
        }
        // A review open beside the queue shows the saved decision itself.
        if savedDecisions.residency, residencyBeside.item == nil || viewModel.selectedTab != .residency {
            Button("Check an unfinished residency decision") {
                queue.suspend()
                // One review at a time holds this Home's decision.
                residencyBeside.close()
                residencyTarget = .live(homeId: viewModel.homeId)
            }
            .frame(minHeight: 44)
            .padding(Spacing.s3)
            .accessibilityIdentifier("homeClaimReview.residencyRecovery")
        }
        Button("Your past decisions") { queue.suspend()
            showingResidencyHistory = true
        }
        .frame(minHeight: 44)
        .padding(Spacing.s3)
        .accessibilityIdentifier("homeClaimReview.residencyHistory")
    }

    // MARK: - Chrome

    private var topBar: some View {
        HStack(spacing: Spacing.s0) {
            Button(action: goBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .pointerClickArea()
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("homeClaimReview_back")
            .accessibilityShowsLargeContentViewer {
                Icon(.chevronLeft, size: 22)
                Text("Back")
            }

            // Like a system bar's title, it stops growing at the largest
            // standard size; a long press shows it large.
            Text("Review claims")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .accessibilityShowsLargeContentViewer()

            if dynamicTypeSize.isAccessibilitySize {
                Menu { reviewActions } label: {
                    Icon(.moreHorizontal, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .pointerClickArea()
                        .pointerHighlight()
                }
                .accessibilityLabel("Review actions")
                .accessibilityIdentifier("homeClaimReview.actions")
                .accessibilityShowsLargeContentViewer {
                    Icon(.moreHorizontal, size: 22)
                    Text("Review actions")
                }
            } else {
                Color.clear.frame(width: 44, height: 44)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(minHeight: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
        .closesOnEscape("Back", enabled: closesOnEscape, perform: goBack)
    }

    private func goBack() {
        leaveReview {
            queue.suspend()
            onBack()
        }
    }

    private var tabItems: [HomeClaimReviewTabItem] {
        var items: [HomeClaimReviewTabItem] = [
            HomeClaimReviewTabItem(
                tab: .ownership,
                title: viewModel.ownershipCount > 0
                    ? "Ownership (\(viewModel.ownershipCount))"
                    : "Ownership"
            ),
            HomeClaimReviewTabItem(
                tab: .residency,
                title: "Residency"
            )
        ]
        if viewModel.hasComparison {
            items.append(HomeClaimReviewTabItem(tab: .compare, title: "Compare"))
        }
        return items
    }

    private var tabBinding: Binding<HomeClaimReviewTab> {
        Binding(
            get: { viewModel.selectedTab },
            set: { tab in
                guard tab != viewModel.selectedTab else { return }
                leaveReview {
                    queue.suspend()
                    viewModel.selectedTab = tab
                }
            }
        )
    }

    /// Goes on at once, or first asks about a reason typed beside the queue.
    private func leaveReview(_ go: @escaping @MainActor () -> Void) {
        leaving = go
        guard residencyBeside.canLeave() else { return }
        leaving = nil
        go()
    }

    // MARK: - States

    @ViewBuilder
    private func stateBody(for state: HomeClaimReviewState) -> some View {
        switch state {
        case .loading:
            ScrollView {
                HomeClaimReviewSkeleton()
                    .padding(.vertical, Spacing.s4)
                    .wideColumnsMargins()
            }
        case .empty:
            EmptyState(
                icon: .checkCheck,
                headline: "No pending ownership claims",
                subcopy: "New ownership claims for this Home will appear here.",
                tint: Theme.Color.successBg,
                accent: Theme.Color.success
            )
            .accessibilityIdentifier("homeClaimReview_empty")
        case let .error(message):
            ErrorState(
                headline: "Couldn't load claims",
                message: message
            ) {
                await viewModel.refresh()
            }
            .accessibilityIdentifier("homeClaimReview_error")
        case let .loaded(data):
            switch viewModel.selectedTab {
            case .ownership:
                if data.ownershipUnavailable { unavailableCollection("ownership") } else { ownershipTab(data.ownership) }
            case .residency: EmptyView() // Rendered by the independent queue above.
            case .compare: compareTab(data.comparison)
            }
        }
    }

    private func unavailableCollection(_ collection: String) -> some View {
        ErrorState(
            headline: "Couldn't load \(collection) claims",
            message: "Current access or claim data could not be verified. Reload to try again."
        ) { await viewModel.refresh() }
            .accessibilityIdentifier("homeClaimReview_\(collection)Unavailable")
    }

    @ViewBuilder
    private func ownershipTab(_ items: [HomeClaimReviewOwnershipItem]) -> some View {
        if items.isEmpty {
            EmptyState(
                icon: .checkCheck,
                headline: "No pending ownership claims",
                subcopy:
                "Nobody is currently claiming legal title to this home. "
                    + "New claims land here for your approval.",
                tint: Theme.Color.successBg,
                accent: Theme.Color.success
            )
            .accessibilityIdentifier("homeClaimReview_ownershipEmpty")
        } else {
            ScrollView {
                Group {
                    if items.count > 1 {
                        // Where the page holds two columns, the claims sit side by side, each in turn; one column
                        // (phones, narrow windows) is the list as before.
                        WideColumns {
                            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                                ownershipClaim(item)
                                    .frame(maxWidth: .infinity)
                                    .padding(.top, index == 0 ? 0 : Spacing.s3)
                                    .placeColumn(
                                        index.isMultiple(of: 2) ? .leading : .trailing,
                                        order: index,
                                        trimsTop: index == 0 ? 0 : Spacing.s3
                                    )
                            }
                        }
                    } else {
                        // One claim has no other beside it: a reading width.
                        VStack(spacing: Spacing.s3) {
                            ForEach(items) { ownershipClaim($0) }
                        }
                        .readableWidth()
                    }
                }
                .padding(.vertical, Spacing.s4)
                .wideColumnsMargins()
            }
            .refreshable { await viewModel.refresh() }
        }
    }

    /// What a claim's own buttons ask first.
    private func questions(ofClaim claimId: String) -> some View {
        let place = DialogPlace.button(claimId)
        return Color.clear
            .confirmationDialog(
                verdictConfirm?.verdict.title ?? "",
                isPresented: place.isPresented(verdictConfirm?.claimId) { verdictConfirm = nil },
                titleVisibility: .visible,
                presenting: verdictConfirm
            ) { target in
                Button(
                    target.verdict.title,
                    role: target.verdict.isDestructive ? ButtonRole.destructive : nil
                ) {
                    Task { await viewModel.review(target.snapshot, action: target.verdict) }
                    verdictConfirm = nil
                }
                .accessibilityIdentifier("homeClaimReview_verdictConfirm")
                Button("Cancel", role: .cancel) { verdictConfirm = nil }
            } message: { target in
                Text(target.verdict.confirmBody + "\n\n" + target.snapshot.summary)
            }
            .confirmationDialog(
                relationshipConfirm?.title ?? "",
                isPresented: place.isPresented(relationshipConfirm?.claimId) { relationshipConfirm = nil },
                titleVisibility: .visible,
                presenting: relationshipConfirm
            ) { target in
                Button(
                    target.title,
                    role: target.action.isDestructive ? ButtonRole.destructive : nil
                ) {
                    Task {
                        await viewModel.resolveRelationship(
                            claimId: target.claimId,
                            action: target.action
                        )
                    }
                    relationshipConfirm = nil
                }
                .accessibilityIdentifier("homeClaimReview_relationshipConfirm")
                Button("Cancel", role: .cancel) { relationshipConfirm = nil }
            } message: { target in
                Text(target.body)
            }
    }

    /// One ownership claim: its card, and its private documents.
    private func ownershipClaim(_ item: HomeClaimReviewOwnershipItem) -> some View {
        VStack(spacing: Spacing.s3) {
            HomeClaimOwnershipCard(
                item: item,
                isBusy: viewModel.actionLoading?.hasPrefix("\(item.id):") ?? false,
                dialogs: AnyView(questions(ofClaim: item.id)),
                onVerdict: { verdict in
                    Task {
                        if let snapshot = await viewModel.prepareReview(claimId: item.id, action: verdict) {
                            verdictConfirm = VerdictConfirm(snapshot: snapshot, verdict: verdict)
                        }
                    }
                },
                onRelationship: { action in
                    if action == .inviteToHousehold {
                        relationshipConfirm = RelationshipConfirm(
                            claimId: item.id, action: action, isOwnerClaim: item.claimType == "owner"
                        )
                    } else {
                        relationshipTarget = HomeRelationshipViewModel(
                            homeId: viewModel.homeId,
                            claimId: item.id,
                            action: action == .flagUnknownPerson ? .flag : .decline
                        )
                    }
                }
            )
            // Pantopus reviews a claim against the people here; its documents never open for them.
            if !item.isChallenged {
                Button("Review private documents") {
                    Task { evidenceTarget = await viewModel.makeEvidenceViewModel(claimId: item.id) }
                }.disabled(viewModel.actionLoading != nil)
            }
        }
    }

    @ViewBuilder
    private func compareTab(_ comparison: HomeClaimReviewComparison?) -> some View {
        if let comparison {
            ScrollView {
                HomeClaimComparePanel(comparison: comparison)
                    .padding(Spacing.s4)
                    .readableWidth()
            }
            .refreshable { await viewModel.refresh() }
        } else {
            EmptyState(
                icon: .arrowRightLeft,
                headline: "Comparison unavailable",
                subcopy:
                "The side-by-side comparison isn't enabled for this home yet. "
                    + "Use the Ownership tab to act on individual claims."
            )
            .accessibilityIdentifier("homeClaimReview_compareEmpty")
        }
    }

    // MARK: - Confirm payloads

    private struct VerdictConfirm: Identifiable, Equatable {
        let snapshot: HomeClaimReviewSnapshot
        var claimId: String {
            snapshot.claimId
        }

        let verdict: HomeClaimReviewVerdict
        var id: String {
            "\(claimId):\(verdict.rawValue)"
        }
    }

    private struct RelationshipConfirm: Identifiable, Equatable {
        let claimId: String
        let action: HomeClaimRelationshipAction
        let isOwnerClaim: Bool
        var id: String {
            "\(claimId):\(action.rawValue)"
        }

        var title: String {
            action.title(isOwnerClaim: isOwnerClaim)
        }

        var body: String {
            action.body(isOwnerClaim: isOwnerClaim)
        }
    }
}

#Preview {
    NavigationStack {
        HomeClaimReviewView(homeId: "preview-home-id") {}
    }
}
