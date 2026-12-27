//
//  PlaceDetailView.swift
//  Pantopus
//
//  The Place group-detail container (W2.3). One curated group per page,
//  reached by tapping a dashboard card. Sticky header + a scroll of the
//  group's sections rendered in the designed detail layouts; degrades
//  section-by-section per the contract envelope. Ported from the
//  `place-*-detail.jsx` design kit.
//

import SwiftUI

struct PlaceDetailView: View {
    @State private var kept: KeptModel<PlaceDetailViewModel>
    /// The assistant, opened from the header about this section.
    @State private var askTopic: AIAskTopic?
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    /// The Today page's "Open your ballot"; without it, Back.
    var onOpenBallot: (() -> Void)?
    var onBack: () -> Void

    init(
        viewModel: @autoclosure @escaping @MainActor () -> PlaceDetailViewModel,
        onOpenBallot: (() -> Void)? = nil,
        onBack: @escaping () -> Void
    ) {
        _kept = State(initialValue: KeptModel(viewModel))
        self.onOpenBallot = onOpenBallot
        self.onBack = onBack
    }

    private var viewModel: PlaceDetailViewModel {
        kept.model
    }

    var body: some View {
        content
            // The section scrolls under its header, which slides away while it
            // scrolls down and comes back near the top (founder request 2026-11-07).
            .scrollAwayHeader { header }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appBg)
            .navigationBarBackButtonHidden(true)
            .toolbar(.hidden, for: .navigationBar)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .refreshFailureToast(Bindable(viewModel).refreshFailureMessage)
            // Coming back shows the last copy; the store asks again only once it is out of date.
            .task { await viewModel.refreshIfStale() }
            .task { await viewModel.loadNeededProof() }
            .rechecksOldAlerts(checkedAt: viewModel.group == .today ? viewModel.loadedAt : nil) { await viewModel.refreshIfStale() }
            // The home or today's conditions changed: the open page re-reads, its copy staying shown.
            .refreshesOnStoreChange(
                affects: viewModel.isAffected(by:),
                onBackground: viewModel.discardTemporaryCopy
            ) { await viewModel.refreshIfStale() }
            .onDisappear {
                viewModel.discardTemporaryCopy()
                // "Set your pickup day" that never opened (the page didn't load) doesn't open the editor another day.
                if viewModel.group == .today, rootTabs?.pickupEditorHomeId == viewModel.homeId { rootTabs?.pickupEditorHomeId = nil }
            }
            .askPantopus($askTopic)
            .sheet(isPresented: Bindable(viewModel).showVerify) {
                PlaceVerifySheet(
                    address: verifyAddress,
                    homeId: viewModel.savedPlaceId == nil ? viewModel.homeId : nil,
                    onStart: { method in
                        viewModel.showVerify = false
                        viewModel.onStartVerify?(method)
                    },
                    onClose: { viewModel.showVerify = false },
                    onOpenDocumentStatus: viewModel.onOpenVerificationStatus.map { open in
                        {
                            viewModel.showVerify = false
                            open()
                        }
                    }
                )
            }
    }

    private var verifyAddress: String {
        if case let .loaded(intel) = viewModel.state { return intel.place.label }
        return ""
    }

    private var header: some View {
        PlaceDetailHeader(
            title: viewModel.group.title,
            address: headerAddress,
            onBack: onBack,
            onAsk: askAction
        )
    }

    /// Ask about a home's section (contract section 6 names these six); none
    /// for Identity or a saved place, which has no home.
    private var askAction: (() -> Void)? {
        guard viewModel.group != .identity, viewModel.savedPlaceId == nil, !viewModel.homeId.isEmpty else { return nil }
        let topic = AIAskTopic.place(homeId: viewModel.homeId, section: viewModel.group)
        return { askTopic = topic }
    }

    private var headerAddress: String {
        if case let .loaded(intel) = viewModel.state {
            return viewModel.savedPlaceId != nil ? intel.place.label : placeDetailAddress(intel.place)
        }
        return ""
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.state {
        case .loading:
            PlaceDetailSkeleton()
        case let .loaded(intel):
            if viewModel.savedPlaceId != nil,
               !viewModel.group.supportsSavedPlace || viewModel.sections(in: intel).isEmpty {
                EmptyState(
                    icon: .mapPin,
                    headline: "Details aren't available for this address yet.",
                    subcopy: "Return to your Place to see its available public information.",
                    cta: .init(title: "Back to your Place", action: onBack)
                )
            } else if intel.leavesOut(viewModel.group) {
                // The server leaves out what doesn't apply to this viewer;
                // a link to it gets a straight answer, not empty cards.
                notForViewer(role: intel.viewer?.role)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        groupContent(intel)
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, Spacing.s10)
                }
                // Outside the pull's own task: clearing a guest's or a claimant's copy takes the pulled page away,
                // which would cancel the read and leave the placeholder up.
                .refreshable { await Task { await viewModel.refresh() }.value }
                // Each page lays its sections out in two columns where two fit (`PlaceColumns`), as Your Place does:
                // there the reading column leaves it the screen's width.
                .placeColumnsWiden()
            }
        case let .error(message):
            if viewModel.accessDenied {
                PlaceDeniedState()
            } else {
                ErrorState(message: message) { await viewModel.refresh() }
            }
        }
    }

    /// What a viewer is told on a detail page that isn't part of their view of a Home.
    private func notForViewer(role: String?) -> some View {
        let guest = role == "nonresident"
        let headline = if !guest {
            "Money signals are for the owner or renter"
        } else if viewModel.group == .money {
            "Money signals are for the household"
        } else {
            "Home records are for the household"
        }
        let subcopy = guest
            ? "Guests and service providers see this address's public information: "
            + "today, risk and readiness, the block and civic details."
            : "Bill comparisons, rent and property-tax checks belong to whoever owns or rents this home. "
            + "Your Place still shows the home's details, its risks and today's conditions."
        let back = onBack
        return EmptyState(
            icon: .mapPin,
            headline: headline,
            subcopy: subcopy,
            cta: .init(title: "Back to your Place") { back() }
        )
        .accessibilityIdentifier("place.detail.notForViewer")
    }

    @ViewBuilder
    private func groupContent(_ intel: PlaceIntelligence) -> some View {
        switch viewModel.group {
        // This page opens over the Place dashboard, where the ballot card is.
        case .today: PlaceTodayDetailContent(intel: intel, vm: viewModel, onOpenBallot: onOpenBallot ?? onBack)
        case .yourHome: PlaceHomeDetailContent(intel: intel, vm: viewModel, onAsk: askAction)
        case .risk: PlaceRiskDetailContent(intel: intel, vm: viewModel)
        case .block: PlaceBlockDetailContent(intel: intel, vm: viewModel)
        case .money: PlaceMoneyDetailContent(intel: intel, vm: viewModel)
        case .civic: PlaceCivicDetailContent(intel: intel, vm: viewModel)
        case .identity: PlaceIdentityDetailContent(intel: intel, vm: viewModel)
        }
    }
}

// MARK: - Detail skeleton

struct PlaceDetailSkeleton: View {
    var body: some View {
        ScrollView {
            // In two columns where the loaded page has two, so it doesn't jump from one to two.
            PlaceColumns {
                PlaceDetailSkeletonColumn().placeColumn(.leading, order: 0)
                PlaceDetailSkeletonColumn(onlyBeside: true).placeColumn(.trailing, order: 1)
            }
            .padding(.horizontal, 16)
        }
        .placeColumnsWiden()
        .accessibilityLabel("Loading section details")
    }
}

/// A column of the loading page: a label and three cards. `onlyBeside`: the second column, drawn only where there are
/// two (a phone's page shows one).
private struct PlaceDetailSkeletonColumn: View {
    var onlyBeside = false
    @Environment(\.placeColumnsSplit) private var split

    var body: some View {
        if !onlyBeside || split {
            VStack(alignment: .leading, spacing: 10) {
                PlaceSkeleton(width: 96, height: 11)
                    .padding(.top, 26)
                ForEach(0..<3, id: \.self) { _ in
                    PlaceSkeleton(widthFraction: 1, height: 96, radius: 16)
                }
            }
        }
    }
}

// MARK: - Shared section helpers used across detail pages

extension PlaceDetailViewModel {
    /// A detail "fallback" card for a section with no bespoke layout:
    /// the live value/caption (or the unavailable copy) + the provider.
    @ViewBuilder
    func fallbackCard(_ env: PlaceSectionEnvelope) -> some View {
        let cfg = PlacePresentation.config(for: env.id)
        if env.access == .locked {
            // Before verification every lock is the verify-by-mail step; a lock
            // waiting on the ownership review (T3/T4) has nothing to tap.
            PlaceLockedCard(
                icon: cfg.icon,
                title: cfg.title,
                reason: PlacePresentation.lockReason(env),
                cta: PlacePresentation.lockCta(env.band, verifiesFirst: verifiesFirst),
                onTap: verifiesFirst || env.band == .d ? verifyAction : nil
            )
        } else {
            liveOrUnavailableCard(env, cfg: cfg)
        }
    }

    /// The place's time zone, once the copy names it.
    var placeTimeZone: TimeZone? {
        if case let .loaded(intel) = state { return intel.timeZone.flatMap(TimeZone.init(identifier:)) }
        return nil
    }

    @ViewBuilder
    private func liveOrUnavailableCard(_ env: PlaceSectionEnvelope, cfg: PlaceSectionDisplayConfig) -> some View {
        let state = PlacePresentation.cardState(env)
        let isLive = state == .loaded || state == .stale
        let reading = isLive ? PlacePresentation.reading(for: env, timeZone: placeTimeZone) : PlaceSectionReading()
        // "Try again" on a section that failed to load re-reads this page.
        let retry: () -> Void = { Task { await self.refresh() } }
        let wording = PlacePresentation.errorWording(for: env.id)
        PlaceSectionCard(
            icon: cfg.icon,
            title: cfg.title,
            asOf: isLive ? PlacePresentation.asOf(for: env, timeZone: placeTimeZone) : nil,
            state: state,
            value: reading.value,
            caption: state == .unavailable ? env.unavailableReason : reading.caption,
            // Your home's gap is ours (no county records yet), never the area's: the server's sentence is the card's line.
            unavailableTitle: env.id == .yourHome ? env.unavailableReason : nil,
            chip: reading.chip,
            statusDot: reading.statusDot,
            inline: false,
            onTap: nil,
            onRetry: retry,
            errorTitle: wording.title,
            retryTitle: wording.retry
        )
    }
}
