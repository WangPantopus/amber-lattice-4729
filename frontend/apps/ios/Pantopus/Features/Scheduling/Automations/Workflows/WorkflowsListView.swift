//
//  WorkflowsListView.swift
//  Pantopus
//
//  Stream I16 — H2 Workflows List (full screen). Mirrors `workflows-list-frames.jsx`:
//  a top bar + A08 scope tab strip (Global / This event type), a pinned "Default
//  reminders" card that opens the H1 sheet, a "Your workflows" group of rows
//  (trigger glyph, plain-English trigger, action + channel, status pill, iOS
//  toggle), and a create FAB. Frames: populated · empty (pinned card + "Add a
//  follow-up") · loading shimmer · error retry · permission-gated. Accent follows
//  the owner pillar; functional chrome stays product sky.
//

import SwiftUI

struct WorkflowsListView: View {
    @State private var model: WorkflowsListViewModel
    @Environment(\.dismiss) private var dismiss

    init(
        owner: SchedulingOwner,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient = .shared
    ) {
        _model = State(wrappedValue: WorkflowsListViewModel(owner: owner, push: push, client: client))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            AutoTopBar(
                title: "Workflows",
                leading: .back,
                onLeading: { dismiss() },
                trailing: AnyView(
                    Button { model.createWorkflow() } label: {
                        Icon(.plus, size: 19, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                            .pointerHighlight(outset: Spacing.s2)
                            .hitAreaOnBigScreens(horizontal: 13, vertical: 13)
                    }
                    .accessibilityLabel("New workflow")
                )
            )
            AutoUnderlineTabs(
                tabs: ["Global", "This event type"],
                selectedIndex: model.scope.rawValue,
                accent: model.accent
            ) { model.selectScope($0) }
            content
        }
        // The tabs and the loading rows have the window's width from the start, as the list does.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .overlay(alignment: .bottomTrailing) { fab }
        .overlay(alignment: .bottom) { actionToast.besideFold() }
        .task { await model.load() }
        .task(id: model.actionError) {
            // Android-parity auto-dismiss (2.2s warning AutoToast).
            guard model.actionError != nil else { return }
            try? await Task.sleep(nanoseconds: 2_200_000_000)
            withAnimation { model.actionError = nil }
        }
        .onAppear { if case .loaded = model.phase { Task { await model.refresh() } } }
        .refreshable { await model.refresh() }
        .offersKeys(create: AppCommandAction(title: "New Workflow") { model.createWorkflow() })
        .sheet(isPresented: $model.showRemindersSheet, onDismiss: { model.remindersSheetDismissed() }, content: {
            DefaultRemindersView(owner: model.owner) { model.showRemindersSheet = false }
                .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        })
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.workflows.list")
    }

    /// Transient mutation-error surface — the dark AutoToast pill with a warning
    /// tint (Android `actionError` parity) instead of an alert dialog.
    @ViewBuilder
    private var actionToast: some View {
        if let actionError = model.actionError {
            AutoToast(text: actionError, icon: .alertTriangle, tint: Theme.Color.warning)
                .padding(.bottom, Spacing.s10)
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            loadingBody
        case .loaded:
            loadedBody
        case .error:
            errorBody
        }
    }

    // MARK: Error

    /// JSX Frame 4 — a vertically-centered bordered WHITE CARD (radius 16, 1px
    /// border, soft shadow) holding a 48×48 neutral `cloud-off` circle, the
    /// "Couldn't load workflows" headline, and a FILLED-sky "Try again" button
    /// (no leading icon). Built inline (vs the shared borderless `AutoErrorView`)
    /// so the card chrome + filled CTA match this screen's design exactly.
    private var errorBody: some View {
        VStack {
            VStack(spacing: 11) {
                ZStack {
                    Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 48, height: 48)
                    Icon(.cloudOff, size: 23, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
                }
                .accessibilityHidden(true)
                Text("Couldn't load workflows")
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                Button { Task { await model.load() } } label: {
                    Text("Try again")
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .frame(height: 38)
                        .padding(.horizontal, 18)
                        .background(Theme.Color.primarySolid)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .pointerLift(cornerRadius: Radii.lg)
                        .hitAreaOnBigScreens(vertical: 3)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("automationsRetry")
            }
            .padding(22)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .pantopusShadow(.sm)
            .readableWidth()
        }
        .centeredClearOfFold()
        .padding(.horizontal, Spacing.s5)
        .accessibilityIdentifier("scheduling.workflows.error")
    }

    // MARK: Loaded

    private var loadedBody: some View {
        ScrollView {
            // JSX `Scroll` sets a 12px gap between overline-groups.
            VStack(alignment: .leading, spacing: Spacing.s3) {
                // The reminders (or why they can't be changed), with when they go out, beside the workflows where the
                // window holds two phone-wide columns.
                WideColumns {
                    if model.isGated {
                        gatedBanner.schedulingSection(.leading, order: 0)
                    } else {
                        remindersGroup.schedulingSection(.leading, order: 0)
                    }
                    if !model.reminderMinutes.isEmpty {
                        SchedulingSplitOnly {
                            ReminderTimeline(
                                minutes: model.reminderMinutes.sorted(by: >),
                                accent: model.accent,
                                accentBg: model.accentBg
                            )
                        }
                        .schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                    }
                    workflowsGroup.schedulingSection(.trailing, order: 2, spacing: Spacing.s3)
                }
                Color.clear.frame(height: 80)
            }
            .wideColumnsMargins(Spacing.s3)
            .padding(.top, Spacing.s3)
        }
    }

    private var remindersGroup: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            AutoOverline(text: "Reminders").padding(.horizontal, 2)
            AutoCard(padding: EdgeInsets(top: 4, leading: 13, bottom: 4, trailing: 13)) {
                Button { model.openDefaultReminders() } label: {
                    HStack(spacing: 11) {
                        autoIconTile(.bell, bg: model.accentBg, fg: model.accent)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Default reminders").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.Color.appText)
                            Text(model.remindersSummary).font(.system(size: 11)).foregroundStyle(Theme.Color.appTextSecondary).lineLimit(1)
                        }
                        Spacer(minLength: Spacing.s2)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                    .padding(.vertical, 11)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .cardRowKeysAndPointer(inset: 13)
                .accessibilityIdentifier("workflows.defaultRemindersCard")
            }
        }
    }

    private var workflowsGroup: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            AutoOverline(text: "Your workflows").padding(.horizontal, 2)
            if model.visibleWorkflows.isEmpty {
                emptyPrompt
            } else {
                AutoCard {
                    VStack(spacing: Spacing.s0) {
                        ForEach(Array(model.visibleWorkflows.enumerated()), id: \.element.id) { idx, workflow in
                            workflowRow(workflow)
                            if idx < model.visibleWorkflows.count - 1 { AutoRowDivider() }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var emptyPrompt: some View {
        if model.scope == .global {
            AutoInlineEmpty(
                icon: .workflow,
                headline: "No follow-ups yet",
                subcopy: "Reminders are handled. Add a thank-you or a review request to run automatically.",
                accent: model.accent,
                accentBg: model.accentBg,
                ctaTitle: model.isGated ? nil : "Add a follow-up",
                onCTA: model.isGated ? nil : { model.createWorkflow() }
            )
        } else {
            AutoInlineEmpty(
                icon: .workflow,
                headline: "No event-type workflows",
                subcopy: "Workflows scoped to a single event type show up here. Add one from its editor.",
                accent: model.accent,
                accentBg: model.accentBg
            )
        }
    }

    private func workflowRow(_ workflow: WorkflowDTO) -> some View {
        let trigger = WorkflowTrigger(wire: workflow.trigger)
        let channel = WorkflowChannel(wire: workflow.action)
        return HStack(spacing: 11) {
            Button { model.openWorkflow(workflow) } label: {
                HStack(spacing: 11) {
                    autoIconTile(trigger.icon, bg: Theme.Color.appSurfaceSunken, fg: Theme.Color.appTextStrong)
                    // JSX WfRow: trigger → channel row (marginTop:2) → status chip
                    // (marginTop:5). Base spacing 2 with an extra 3pt above the pill
                    // nets the 5pt gap the design draws.
                    VStack(alignment: .leading, spacing: 2) {
                        Text(trigger.summary(offsetMinutes: workflow.offsetMinutes ?? 0))
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        HStack(spacing: 5) {
                            Icon(channel.icon, size: 12, color: Theme.Color.appTextMuted)
                            Text(workflowActionLabel(workflow, channel: channel))
                                .font(.system(size: 10.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                        SchedulingStatusPill(status: model.statusKey(workflow))
                            .padding(.top, 3)
                    }
                    Spacer(minLength: Spacing.s2)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if !model.isGated {
                Toggle("", isOn: Binding(
                    get: { model.isActive(workflow) },
                    set: { _ in Task { await model.toggleActive(workflow) } }
                ))
                .labelsHidden()
                // JSX `IToggle color={SKY}` — the row toggle is a functional
                // control, so it stays product sky (primary600), not the pillar
                // accent, on every owner.
                .tint(Theme.Color.primary600)
                .accessibilityLabel("\(workflow.name) active")
            }
        }
        .padding(.vertical, 11)
        .cardRowKeysAndPointer(inset: 13)
        .opacity(model.isGated ? 0.5 : 1)
        .accessibilityIdentifier("workflows.row.\(workflow.id)")
    }

    /// Prefer the workflow's own name when set; fall back to the channel's
    /// implied action ("Email attendees").
    private func workflowActionLabel(_ workflow: WorkflowDTO, channel: WorkflowChannel) -> String {
        let name = workflow.name.trimmingCharacters(in: .whitespaces)
        return name.isEmpty ? channel.actionSummary : name
    }

    private var gatedBanner: some View {
        AutoNote(tone: .warning, icon: .lock, text: "Only admins can edit \(ownerWord) workflows.")
    }

    private var ownerWord: String {
        switch model.owner {
        case .home: "Home"
        case .business: "Business"
        case .personal: "these"
        }
    }

    // MARK: FAB

    @ViewBuilder
    private var fab: some View {
        if case .loaded = model.phase, !model.isGated {
            // JSX FAB: `background:SKY` + sky shadow `rgba(2,132,199,0.32)`. The
            // create FAB is a functional control, so it stays product sky
            // (primary600 + the sky-tinted `.primary` shadow) on every owner
            // rather than taking the pillar accent / pillar ctaShadow.
            AutoFAB(accent: Theme.Color.primary600, shadow: .primary, accessibilityLabel: "New workflow") {
                model.createWorkflow()
            }
            .padding(.trailing, Spacing.s4)
            .padding(.bottom, Spacing.s6)
        }
    }

    // MARK: Loading

    private var loadingBody: some View {
        ScrollView {
            // The workflows in the column they come in, beside a card for the reminders where there are two.
            WideColumns {
                AutoCard {
                    VStack(spacing: Spacing.s0) {
                        ForEach(0..<4, id: \.self) { idx in
                            AutoSkeletonRow()
                            if idx < 3 { AutoRowDivider() }
                        }
                    }
                }
                .schedulingSection(.trailing, order: 0)
                SchedulingSplitOnly {
                    AutoCard { AutoSkeletonRow(showTrailingPill: false) }
                }
                .schedulingSection(.leading, order: 1, isFirst: true)
            }
            .wideColumnsMargins(Spacing.s3)
            .padding(.top, Spacing.s3)
        }
    }
}

#if DEBUG
#Preview {
    NavigationStack {
        WorkflowsListView(owner: .personal) { _ in }
    }
}
#endif
