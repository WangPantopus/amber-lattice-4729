//
//  WaitingRoomView.swift
//  Pantopus
//
//  A18.4 — the persistent waiting room. Bespoke single-frame layout that
//  reuses the A18.2/A18.3 ceremonial primitives (`HaloCircle`,
//  `StatusTimelineView`, `StatusPillView`) but adds the room-only chrome the
//  one-shot `StatusWaitingView` doesn't carry: a back-chevron + bell top bar,
//  a monospace claim-ref address row, an optional reviewer-note card, and a
//  2-column "Manage this claim" inline-action grid.
//
//  Pure presentational — the caller (`WaitingRoomViewModel`) owns the content
//  + the stubbed action handlers; `onBack` is the only live navigation.
//

import SwiftUI

public struct WaitingRoomView: View {
    @State private var viewModel: WaitingRoomViewModel
    private let onBack: @MainActor () -> Void
    private let onNav: @MainActor (WaitingRoomNav) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The room's width, which says whether it has two columns.
    @State private var width: CGFloat = 0

    public init(
        viewModel: WaitingRoomViewModel,
        onBack: @escaping @MainActor () -> Void = {},
        onNav: @escaping @MainActor (WaitingRoomNav) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onNav = onNav
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            WaitingRoomTopBar(
                title: topBarTitle,
                onBack: leave
            ) {
                viewModel.openNotifications()
            }
            switch viewModel.phase {
            case .loading:
                WaitingRoomLoadingFrame()
            case let .verification(content):
                // RN's Verification Center — served on the same route
                // when the caller has no claim in review but their
                // occupancy still isn't verified.
                HomeVerificationFrame(
                    content: content,
                    onAction: { viewModel.handleVerificationAction($0) },
                    onDone: leave
                )
            case let .notice(notice):
                WaitingRoomNoticeFrame(notice: notice) {
                    if notice.isRetry {
                        Task { await viewModel.refresh() }
                    } else if notice.opensMyHomes {
                        viewModel.openMyHomes()
                    } else {
                        leave()
                    }
                }
            case let .approved(content):
                // A18.2 "You're the owner". `StatusWaitingView` carries its
                // own sticky dock, so no extra chrome is added here.
                StatusWaitingView(
                    content: content,
                    onPrimary: { viewModel.handlePrimary($0) },
                    onSecondary: { viewModel.handleSecondary($0) }
                )
                // One column: half folded like a book, the page keeps to one side of the fold.
                .readableColumnBesideFold()
                .accessibilityIdentifier("waitingRoomApproved")
            case .loaded:
                loadedFrame
            }
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .navigationBarHiddenUnlessBesideList()
        .accessibilityIdentifier("waitingRoom")
        .refreshesOnStoreChange(
            affects: {
                $0.names(topic: ScreenTopic.homes, kind: .homes)
                    || $0.names(topic: ScreenTopic.home(viewModel.homeId), kind: .homes)
            },
            recheckOnAttach: true,
            perform: viewModel.refresh
        )
        .task(id: viewModel.ownerIsChecking) { await viewModel.followOwnerCheck() }
        .onChange(of: viewModel.pendingNav) { _, nav in
            guard let nav else { return }
            onNav(nav)
            viewModel.consumeNav()
        }
    }

    // MARK: - Body slots

    private func leave() {
        if viewModel.leavesToMyHomes {
            viewModel.leaveWithoutHome()
        } else {
            onBack()
        }
    }

    /// The Verification Center frame retitles the bar; every other phase
    /// keeps the claim room's "Waiting for approval".
    private var topBarTitle: String {
        if case .verification = viewModel.phase {
            return HomeVerificationContent.screenTitle
        }
        return viewModel.content.title
    }

    @ViewBuilder
    private var loadedFrame: some View {
        ScrollView {
            // Where the window holds two columns: the claim and where it is (halo, address, timeline) on the left,
            // what to do about it (approvals, the reviewer's note, manage) on the right. One column (phones, narrow
            // windows) keeps this order and spacing. Each section fills its column's width and centers in it, as the
            // stack did.
            WideColumns {
                HaloCircle(
                    tone: viewModel.content.halo.tone,
                    icon: viewModel.content.halo.icon,
                    isPulsing: viewModel.content.halo.isPulsing
                )
                .padding(.top, Spacing.s2)
                .frame(maxWidth: .infinity)
                .placeColumn(.leading, order: 0)
                section(headlineBlock, .leading, order: 1)
                section(addressRow, .leading, order: 2)
                if let card = viewModel.content.ownerCard {
                    if !card.isEmpty {
                        section(
                            WaitingRoomOwnerCardView(
                                card: card,
                                busyKey: viewModel.approvalBusyKey,
                                problem: viewModel.approvalNotice
                            ) { key in
                                Task { await viewModel.handleApprovalAction(key) }
                            },
                            .trailing,
                            order: 3
                        )
                    }
                } else if !viewModel.content.approvalSteps.isEmpty {
                    section(
                        WaitingRoomApprovalCard(
                            steps: viewModel.content.approvalSteps,
                            busyKey: viewModel.approvalBusyKey,
                            notice: viewModel.approvalNotice
                        ) { key in
                            Task { await viewModel.handleApprovalAction(key) }
                        },
                        .trailing,
                        order: 3
                    )
                }
                if let note = viewModel.content.reviewerNote {
                    section(WaitingRoomReviewerNoteCard(note: note), .trailing, order: 4)
                }
                if viewModel.content.ownerCard == nil {
                    section(timelineCard, .leading, order: 5)
                    section(StatusPillView(pill: viewModel.content.etaPill), .leading, order: 6)
                }
                section(manageSection, .trailing, order: 7)
                // Beside each other the columns end well above a tall window's foot: the buttons stand under the column
                // they belong to, not alone down there.
                if hasTwoColumns { section(actions, .trailing, order: 8) }
            }
            .wideColumnsMargins(Spacing.s5)
            .padding(.top, Spacing.s4)
            // The stack's last spacing and its closing spacer.
            .padding(.bottom, Spacing.s4 + Spacing.s5 + Spacing.s4)
            .frame(maxWidth: .infinity)
        }
        // On a window that holds both columns the room takes the window's whole width.
        .wideColumnsScreen()
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        if !hasTwoColumns { actions }
    }

    private var hasTwoColumns: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
    }

    /// A section after the first, `Spacing.s5` below the one before it; the first in the trailing column starts level
    /// with the halo.
    private func section(_ view: some View, _ column: PlaceColumn, order: Int) -> some View {
        view
            .frame(maxWidth: .infinity)
            .padding(.top, Spacing.s5)
            .placeColumn(column, order: order, trimsTop: column == .trailing ? Spacing.s5 : 0)
    }

    @ViewBuilder
    private var headlineBlock: some View {
        if viewModel.content.ownerCard == nil { claimHeadline } else { ownerHeadline }
    }

    /// An owner confirming with their ID (VERIFY2): the same block, growing with the reader's text size.
    private var ownerHeadline: some View {
        VStack(spacing: Spacing.s2) {
            Text(viewModel.content.headline)
                .scaledFont(23, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("waitingRoomHeadline")
            Text(viewModel.content.subcopy)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: 420)
                .accessibilityIdentifier("waitingRoomSubcopy")
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
    }

    private var claimHeadline: some View {
        VStack(spacing: Spacing.s2) {
            Text(viewModel.content.headline)
                .font(.system(size: 23, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("waitingRoomHeadline")
            Text(viewModel.content.subcopy)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 290)
                .accessibilityIdentifier("waitingRoomSubcopy")
        }
        .frame(maxWidth: .infinity)
    }

    private var addressRow: some View {
        WaitingRoomAddressRow(
            address: viewModel.content.address,
            claimRef: viewModel.content.claimRef
        )
    }

    private var timelineCard: some View {
        StatusTimelineView(
            stages: viewModel.content.timeline,
            currentStageId: nil,
            paused: viewModel.content.timelinePaused
        )
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s4)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("waitingRoomTimeline")
    }

    private var manageSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(viewModel.content.manageSectionTitle.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .foregroundStyle(Theme.Color.appTextMuted)
                .kerning(0.6)
                .frame(maxWidth: .infinity, alignment: .leading)
            WaitingRoomInlineActionGrid(
                actions: viewModel.content.inlineActions
            ) {
                viewModel.handleInlineAction($0)
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("waitingRoomManage")
    }

    /// The two buttons: a bar at the foot of one column, the last section of the right one of two.
    private var actions: some View {
        // The owner's card has the main button where it asks for something; "View claim" stands back then.
        let isQuiet = viewModel.content.ownerCard?.actionLabel != nil
        return actionStack(isQuiet: isQuiet)
    }

    private func actionStack(isQuiet: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            if !hasTwoColumns { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
            VStack(spacing: Spacing.s2) {
                Button { viewModel.handlePrimary(viewModel.content.primaryCta) } label: {
                    HStack(spacing: 7) {
                        if let icon = viewModel.content.primaryCta.icon {
                            Icon(icon, size: 15, strokeWidth: 2.4, color: isQuiet ? Theme.Color.appText : Theme.Color.appTextInverse)
                        }
                        Text(viewModel.content.primaryCta.label)
                            .font(.system(size: 14.5, weight: .bold))
                            .foregroundStyle(isQuiet ? Theme.Color.appText : Theme.Color.appTextInverse)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                    .background(isQuiet ? Theme.Color.appSurface : Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: isQuiet ? 1 : 0)
                    )
                    .shadow(color: Theme.Color.primary600.opacity(isQuiet ? 0 : 0.3), radius: 9, x: 0, y: 8)
                    .pointerLift()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("waitingRoomPrimaryCta")

                Button {
                    viewModel.handleSecondary(viewModel.content.secondaryCta)
                } label: {
                    Text(viewModel.content.secondaryCta.label)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .pointerHighlight(outset: Spacing.s2)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("waitingRoomSecondaryCta")
            }
            // Half folded like a book, on one side of the iPhone Duo's fold; the bar itself stays full width.
            .padBottomActionWidth()
            .besideFold()
            .padding(.horizontal, hasTwoColumns ? Spacing.s0 : Spacing.s4)
            .padding(.top, hasTwoColumns ? Spacing.s0 : Spacing.s3)
            .padding(.bottom, hasTwoColumns ? Spacing.s0 : Spacing.s6)
            .background(hasTwoColumns ? Color.clear : Theme.Color.appSurface)
        }
    }
}

// MARK: - Previews

#Preview("A18.4 Active wait") {
    WaitingRoomView(viewModel: WaitingRoomViewModel(homeId: "home-1", state: .active))
}

#Preview("A18.4 More info requested") {
    WaitingRoomView(viewModel: WaitingRoomViewModel(homeId: "home-1", state: .moreInfoRequested))
}
