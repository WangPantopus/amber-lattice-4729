//
//  SchedulingHubScreen.swift
//  Pantopus
//
//  A1 Scheduling Hub — the owner-polymorphic front door. Renders the top bar +
//  identity pill switcher and the per-phase content: loading skeleton, empty /
//  first-run, the loaded stack (composed note · booking-link card · pause row ·
//  agenda · Manage rows · pinned footer), and the error retry. Copy →
//  pasteboard + transient toast; Share → activity sheet. Matches
//  `scheduling-hub-frames.jsx`.
//

import SwiftUI
import UIKit

struct SchedulingHubScreen: View {
    @Environment(\.dismiss) private var dismiss
    @State private var model: SchedulingHubModel
    @State private var didLoad = false
    @State private var showCopyToast = false
    @State private var choosingRepeatService = false

    init(owner: SchedulingOwner, push: @escaping @MainActor (SchedulingRoute) -> Void) {
        _model = State(wrappedValue: SchedulingHubModel(owner: owner, push: push))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            SetupTopBar(
                title: "Scheduling",
                // The hub is pushed from You (tiles and rows) and hides the system
                // back button, so it draws its own Back.
                leading: .back,
                onLeading: { dismiss() },
                // Owners get the `.moreHorizontal` settings affordance; a non-editor
                // sees the design's `.info` glyph (scheduling-hub-frames FramePermission
                // right={info}, mirrored on Android) as a view-only indicator — inert,
                // since the body already carries the view-only explainer banner.
                trailingIcon: model.canEdit ? .moreHorizontal : .info,
                trailingLabel: model.canEdit ? "Scheduling settings" : "Scheduling access",
                onTrailing: model.canEdit ? { model.openSettings() } : nil
            )
            SetupIdentityPills(active: model.owner, choices: model.pillarChoices) { choice in
                Task { await model.selectPillar(choice) }
            }
            content
        }
        // On the whole screen, loading too, so the pills keep their place when the page arrives.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .overlay(alignment: .top) { copyToast }
        .confirmationDialog("Choose an event type", isPresented: $choosingRepeatService, titleVisibility: .visible) {
            ForEach(model.repeatServices) { service in
                Button("\(service.name) · \(service.defaultDuration ?? 0) min") { model.openRepeatVisits(for: service) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .onAppear {
            if didLoad {
                Task { await model.refresh() }
            } else {
                didLoad = true
                Task { await model.load() }
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SchedulingHubSkeleton(owner: model.owner)
        case .empty:
            ScrollView {
                if model.canEdit {
                    HubEmptyState(owner: model.owner) { model.startSetup() }
                } else {
                    viewOnlyBanner.readableWidth().wideColumnsMargins()
                    Text("No event types yet. Ask an owner to set up scheduling.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(Spacing.s4)
                }
            }
            .background(Theme.Color.appBg)
        case .loaded:
            loadedBody
        case let .error(message):
            errorBody(message)
        }
    }

    // MARK: Loaded

    private var loadedBody: some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                VStack(spacing: Spacing.s0) {
                    // Where the window holds two phone-wide columns: the summary and booking link on the left, the agenda
                    // and the rows to manage on the right; elsewhere one column in this order.
                    WideColumns {
                        if !model.canEdit {
                            viewOnlyBanner.schedulingSection(.leading, order: 0, spacing: Spacing.s0)
                        }
                        summaryCard.schedulingSection(.leading, order: 1, spacing: Spacing.s0)
                        if !model.owner.isPersonal {
                            HubComposedNote(owner: model.owner, members: composedMembers)
                                .padding(.top, 14)
                                .schedulingSection(.leading, order: 2, spacing: Spacing.s0)
                        }
                        if model.isLive {
                            HubLinkCard(
                                owner: model.owner,
                                handle: model.bookingHandle,
                                name: model.displayName,
                                role: model.displayRole,
                                paused: model.isPaused,
                                readOnly: !model.canEdit,
                                previewTimes: model.previewTimes,
                                onCopy: copyLink,
                                shareURL: shareURL
                            )
                            .schedulingSection(.leading, order: 3, spacing: Spacing.s0)
                            statusRow.schedulingSection(.leading, order: 4, spacing: Spacing.s0)
                        } else {
                            HubDraftPage(canEdit: model.canEdit) {
                                model.push(.bookingPageManagement(owner: model.owner))
                            }
                            .schedulingSection(.leading, order: 3, spacing: Spacing.s0)
                        }
                        // A Group, so each of the agenda's headers and days is a card of its own.
                        Group { agenda }.schedulingSection(.trailing, order: 5, spacing: Spacing.s0)
                        manageSection.schedulingSection(.trailing, order: 6, spacing: Spacing.s0)
                    }
                    .wideColumnsMargins()
                    Color.clear.frame(height: (model.canEdit && model.isLive ? 96 : Spacing.s6) + (model.pauseError == nil ? 0 : 60))
                }
            }
            .background(Theme.Color.appBg)
            statusFooter
        }
    }

    /// A5 summary card — embedded at the top of the loaded hub, above the
    /// booking-link card (`summary-card-frames.jsx`). Data / empty (share CTA) /
    /// error (retry) come from the already-fetched summary; the hub skeleton
    /// covers the initial loading frame, and the card's own shimmer covers a
    /// summary-only retry.
    private var summaryCard: some View {
        HubSummaryCard(
            content: summaryContent,
            owner: model.owner,
            nameFor: { model.eventTypeName(for: $0) },
            shareURL: shareURL,
            onRetry: { Task { await model.retrySummary() } },
            onInsights: { model.openInsights() },
            readOnly: !model.canEdit || (!model.isLive && model.summary?.isEmpty == true)
        )
    }

    private var summaryContent: HubSummaryCard.Content {
        if model.summaryRetrying { return .loading }
        if let summary = model.summary { return .data(summary) }
        return .error
    }

    @ViewBuilder
    private var statusRow: some View {
        if !model.canEdit {
            HubReadOnlyStatus(owner: model.owner, isPaused: model.isPaused)
        } else if model.isPaused {
            HubPausedBanner { Task { await model.setPaused(false) } }
        } else {
            HubPauseRow(owner: model.owner, isOn: !model.isPaused) { newOn in
                Task { await model.setPaused(!newOn) }
            }
        }
    }

    /// Permission-gated (member) read-only context banner — matches the design's
    /// info-tinted "view-only" strip at the top of the gated frame.
    private var viewOnlyBanner: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.eye, size: 16, color: Theme.Color.info)
            Text("You have view-only access. Ask an owner to make changes.")
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.appTextStrong)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 11)
        .background(Theme.Color.infoBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.top, Spacing.s3)
    }

    private var pausedInfoLine: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.info, size: 14, color: Theme.Color.appTextMuted)
            Text("Existing bookings stay on your calendar while paused.")
                .pantopusTextStyle(.caption).foregroundStyle(Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 11)
        .setupCard(radius: Radii.lg)
    }

    @ViewBuilder
    private var agenda: some View {
        let sections = model.agendaSections
        if !sections.isEmpty {
            SetupSectionHeader(
                title: "Today & upcoming",
                actionTitle: model.canEdit ? "See all bookings" : nil,
                action: model.canEdit ? { model.openBookings() } : nil
            )
            // FramePaused puts the "existing bookings stay" explainer inside the
            // agenda section, directly under its header (design info strip at
            // `4px 16px 0`; mirrors Android SchedulingHubScreen.kt).
            if model.isLive, model.isPaused {
                pausedInfoLine
            }
            ForEach(sections) { section in
                HubAgendaDateHeader(label: section.header, sub: section.sub)
                VStack(spacing: Spacing.s2) {
                    ForEach(section.rows) { row in
                        HubBookingRowCard(row: row)
                    }
                }
            }
        }
    }

    private var manageSection: some View {
        VStack(spacing: Spacing.s0) {
            SetupSectionHeader(title: "Manage")
            HubManageRows(items: manageItems, readOnly: !model.canEdit)
        }
    }

    private var manageItems: [HubManageItem] {
        var items: [HubManageItem] = [
            HubManageItem(
                id: "eventTypes",
                icon: .layoutGrid,
                label: "Event types",
                value: model.eventTypesValue
            ) { model.openEventTypes() }
        ]
        if model.owner.isPersonal {
            items.append(HubManageItem(
                id: "availability",
                icon: .clock,
                label: "Availability",
                value: model.availabilityValue ?? "Set hours"
            ) { model.openAvailability() })
        } else {
            items.append(HubManageItem(
                id: "memberAvailability",
                icon: .users,
                label: "Member availability"
            ) { model.openAvailability() })
        }
        items.append(HubManageItem(
            id: "calendars",
            icon: .calendarSync,
            label: "Connected calendars",
            value: model.connectedCalendarsValue
        ) { model.openConnectedCalendars() })
        if let pending = model.pendingValue {
            items.append(HubManageItem(
                id: "bookings",
                icon: .inbox,
                label: "Bookings",
                value: pending,
                alert: true
            ) { model.openBookings() })
        }
        items += businessItems
        if model.canEdit {
            if !model.repeatServices.isEmpty {
                items.append(HubManageItem(id: "recurringSetup", icon: .arrowsRepeat, label: "Plan repeat visits") {
                    if model.repeatServices.count == 1, let service = model.repeatServices.first {
                        model.openRepeatVisits(for: service)
                    } else {
                        choosingRepeatService = true
                    }
                })
            }
            items.append(HubManageItem(id: "oneOffLink", icon: .link, label: "One-off link", value: "For one person") {
                model.openOneOffLink()
            })
            items.append(HubManageItem(id: "settings", icon: .settings, label: "Settings") { model.openSettings() })
        }
        return items
    }

    /// What only a business has: booking someone in by hand, the team's times, its own rules and its packages.
    private var businessItems: [HubManageItem] {
        guard case .business = model.owner else { return [] }
        var items = [
            HubManageItem(id: "teamAvailability", icon: .usersRound, label: "Team availability") { model.openTeamAvailability() }
        ]
        guard model.canEdit else { return items }
        items.insert(
            HubManageItem(id: "manualBooking", icon: .calendarPlus, label: "Add a booking") { model.openManualBooking() },
            at: 0
        )
        items.append(HubManageItem(id: "packages", icon: .package, label: "Packages") { model.openPackages() })
        items.append(HubManageItem(id: "bookingRules", icon: .slidersHorizontal, label: "Booking rules") { model.openBookingRules() })
        return items
    }

    private var composedMembers: [String] {
        // The owner's initials, then real members from the hub's roster lookup
        // (home occupants / business team). No sample initials: a failed or
        // empty lookup leaves the owner alone.
        let base = setupInitials(model.displayName)
        let members = model.memberNames.values.sorted().prefix(2).map { setupInitials($0) }
        return [base] + members
    }

    // MARK: Copy / share

    private var copyToast: some View {
        Group {
            if showCopyToast {
                HStack(spacing: Spacing.s2) {
                    Icon(.check, size: 15, strokeWidth: 3, color: Theme.Color.success)
                    Text("Link copied").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, 10)
                .background(Theme.Color.appText)
                .clipShape(Capsule())
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .pantopusShadow(.lg)
                .padding(.top, Spacing.s3)
                .besideFold()
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.2), value: showCopyToast)
    }

    private func copyLink() {
        guard model.canEdit, !model.bookingShareURL.isEmpty else { return }
        UIPasteboard.general.string = model.bookingShareURL
        showCopyToast = true
        Task {
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            showCopyToast = false
        }
    }

    /// What the Share buttons share; they open the share sheet from themselves (on an iPad a popover pointing at the
    /// button) and do nothing without it.
    private var shareURL: URL? {
        guard model.canEdit, !model.bookingShareURL.isEmpty else { return nil }
        return URL(string: model.bookingShareURL)
    }
}

// MARK: - Loading skeleton

private struct SchedulingHubSkeleton: View {
    let owner: SchedulingOwner

    var body: some View {
        ScrollView {
            // In the loaded page's columns: the summary and booking link on the left, the agenda and the rows to manage on
            // the right.
            WideColumns {
                SchedulingSplitOnly {
                    Shimmer(height: 190, cornerRadius: Radii.lg).padding(.top, Spacing.s4)
                }
                .schedulingSection(.leading, order: 0, spacing: Spacing.s0)
                Shimmer(height: 252, cornerRadius: Radii.lg)
                    .padding(.top, 14)
                    .schedulingSection(.leading, order: 1, spacing: Spacing.s0)
                Shimmer(height: 60, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .schedulingSection(.leading, order: 2, spacing: Spacing.s0)
                skeletonHeader(width: 130).schedulingSection(.trailing, order: 3, spacing: Spacing.s0)
                VStack(spacing: Spacing.s2) {
                    ForEach(0..<2, id: \.self) { _ in skeletonBookingRow }
                }
                .schedulingSection(.trailing, order: 4, spacing: Spacing.s0)
                skeletonHeader(width: 80).schedulingSection(.trailing, order: 5, spacing: Spacing.s0)
                skeletonManage.schedulingSection(.trailing, order: 6, spacing: Spacing.s0)
            }
            .wideColumnsMargins()
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("schedulingHubSkeleton")
    }

    private func skeletonHeader(width: CGFloat) -> some View {
        Shimmer(width: width, height: 11, cornerRadius: Radii.xs)
            .padding(.top, Spacing.s5)
            .padding(.bottom, Spacing.s2)
    }

    private var skeletonBookingRow: some View {
        HStack(spacing: Spacing.s3) {
            Shimmer(width: 40, height: 40, cornerRadius: Radii.md)
            VStack(alignment: .leading, spacing: 6) {
                Shimmer(width: 180, height: 11, cornerRadius: Radii.xs)
                Shimmer(width: 110, height: 9, cornerRadius: Radii.xs)
                Shimmer(width: 140, height: 9, cornerRadius: Radii.xs)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .setupCard(radius: Radii.lg)
    }

    private var skeletonManage: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(0..<4, id: \.self) { idx in
                HStack(spacing: Spacing.s3) {
                    Shimmer(width: 18, height: 18, cornerRadius: Radii.xs)
                    Shimmer(width: 120, height: 11, cornerRadius: Radii.xs)
                    Spacer(minLength: Spacing.s0)
                    Shimmer(width: 48, height: 10, cornerRadius: Radii.xs)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 13)
                if idx < 3 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 14)
                }
            }
        }
        .setupCard(radius: Radii.lg)
    }
}

private extension SchedulingHubScreen {
    // MARK: Error

    func errorBody(_ message: String) -> some View {
        VStack(spacing: Spacing.s4) {
            Spacer()
            ZStack {
                Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 64, height: 64)
                Icon(.cloudOff, size: 28, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
            }
            Text(model.accessDenied ? "Scheduling access needed" : "Couldn't load scheduling")
                .font(.system(size: 18, weight: .semibold)).foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            Button { Task { await model.load() } } label: {
                HStack(spacing: 6) {
                    Icon(.refreshCw, size: 14, color: Theme.Color.appTextStrong)
                    Text("Try again").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.Color.appTextStrong)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, 10)
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .pointerClickArea()
                .pointerHighlight(cornerRadius: Radii.pill)
            }
            .accessibilityIdentifier("schedulingHubRetry")
            Spacer()
        }
        .centeredClearOfFold()
        .padding(.horizontal, Spacing.s8)
        .background(Theme.Color.appBg)
    }

    var statusFooter: some View {
        VStack(spacing: Spacing.s0) {
            if let message = model.pauseError {
                ExtrasInlineError(message: message)
                    .dockedAction(margin: Spacing.s4)
                    .padding(.bottom, Spacing.s2)
                    .accessibilityIdentifier("schedulingPauseError")
            }
            if model.canEdit, model.isLive {
                HubFooterCTA(owner: model.owner, isPaused: model.isPaused, shareURL: shareURL) {
                    Task { await model.setPaused(false) }
                }
            }
        }
    }
}
