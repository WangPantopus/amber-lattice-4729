//
//  GatedSchedulerView.swift
//  Pantopus
//
//  Stream I10 — F15 Permission-Gated Scheduler View.
//  The Home Calendar/Agenda in read-only mode for a member lacking
//  `calendar.edit`: no FAB, no per-row edit, a slim info hint bar, and the
//  member's own assignments pinned + actionable (Accept / Decline). A member
//  lacking `calendar.view` sees the no-access state. Home pillar green; own
//  slots in Personal sky. On a big screen the hint, the assignments and the
//  month stand beside the agenda, as on the Home calendar.
//

import SwiftUI

struct GatedSchedulerView: View {
    @State private var viewModel: GatedSchedulerViewModel
    /// The agenda's width beside the month; 0 without it.
    @State private var agendaWidth: CGFloat = 0

    init(viewModel: GatedSchedulerViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    var body: some View {
        content
            .navigationTitle("Calendar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if viewModel.phase == .loaded || viewModel.phase == .loading {
                        accessAction
                    }
                }
            }
            .background(Theme.Color.appBg)
            .accessibilityIdentifier("gatedScheduler")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
    }

    @ViewBuilder private var accessAction: some View {
        if viewModel.requested {
            HStack(spacing: 5) {
                Icon(.clock, size: 12, color: Theme.Color.appTextMuted)
                Text("Request sent")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 5)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(Capsule())
            .accessibilityIdentifier("gatedScheduler_requestSent")
        } else {
            Button {
                viewModel.requestAccess()
            } label: {
                HStack(spacing: 5) {
                    Icon(.shieldPlus, size: 12, color: Theme.Color.homeDark)
                    Text("Ask to manage")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Theme.Color.homeDark)
                }
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, 5)
                .background(Theme.Color.homeBg)
                .clipShape(Capsule())
                // Design: pale-green pill carries a 1px green-200 (`H.bg200`)
                // border; no exact green-200 token exists, so the home accent at
                // low opacity reproduces the faint outline.
                .overlay(
                    Capsule().stroke(Theme.Color.home.opacity(0.25), lineWidth: 1)
                )
                .pointerLift(cornerRadius: Radii.pill)
                .hitAreaOnBigScreens(horizontal: Spacing.s1, vertical: 11)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gatedScheduler_askToManage")
        }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.phase {
        case .loading, .loaded:
            schedule
        case .noAccess:
            EmptyState(
                icon: .shieldAlert,
                headline: "No access to this schedule",
                subcopy: "You don't have permission to view this household's calendar. Ask an admin to give you access.",
                cta: viewModel.requested ? nil : EmptyState.CTA(title: "Ask to manage") {
                    await MainActor.run { viewModel.requestAccess() }
                },
                tint: Theme.Color.homeBg,
                accent: Theme.Color.home
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case let .error(message):
            EmptyState(
                icon: .cloudOff,
                headline: "Couldn't load the schedule",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() }
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // MARK: - Schedule

    /// The hint, the week strip or the member's assignments, and the agenda,
    /// one under another. On a big screen wide enough the first three (with the
    /// whole month in place of the strip) have a pane of their own on the left.
    private var schedule: some View {
        BesidePanes {
            pane
        } page: { beside in
            VStack(spacing: 0) {
                if !beside {
                    accessNote
                    weekStrip
                }
                if viewModel.phase == .loading {
                    loadingList(daysAcross: daysAcross(beside: beside))
                } else if beside, viewModel.days.isEmpty {
                    emptyDays
                } else {
                    agenda(beside: beside)
                }
            }
            .onGeometryChange(for: CGFloat.self) { beside ? $0.size.width : 0 } action: { agendaWidth = $0 }
        }
    }

    private var pane: some View {
        VStack(spacing: 0) {
            accessNote
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if !viewModel.assignments.isEmpty {
                        VStack(alignment: .leading, spacing: Spacing.s2) { assignments }
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                    }
                    if let month = viewModel.month {
                        HomeCalendarMonthGrid(
                            month: month,
                            selectedDay: viewModel.selectedDay,
                            isReady: viewModel.phase == .loaded,
                            onSelectDay: { viewModel.selectDay(isoDate: $0) },
                            onShift: { viewModel.shiftMonth($0) },
                            onToday: { viewModel.jumpToToday() }
                        )
                    }
                }
                .padding(Spacing.s4)
            }
        }
        .background(Theme.Color.appSurface)
    }

    @ViewBuilder private var accessNote: some View {
        if viewModel.phase == .loaded, viewModel.requested {
            HomeInfoBanner(
                icon: .clock,
                title: "Request sent",
                message: "We asked an admin to give you scheduling access. You'll be notified when they respond."
            )
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
        } else {
            HintBar()
        }
    }

    /// Design: the read-only (Frame 1) and pending (Frame 3) frames show the
    /// MonthStrip; the my-assignments frame (Frame 2) omits it so the pinned
    /// assignments lead the body.
    @ViewBuilder private var weekStrip: some View {
        if viewModel.phase == .loaded, viewModel.assignments.isEmpty, let strip = viewModel.monthStrip {
            MonthStripHeader(
                state: strip,
                onSelectDay: { _ in },
                onPrevMonth: { viewModel.shiftWeek(.previous) },
                onNextMonth: { viewModel.shiftWeek(.next) }
            )
        }
    }

    @ViewBuilder private var assignments: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.userCheck, size: 13, color: Theme.Color.personal)
            Text("MY ASSIGNMENTS · \(viewModel.assignments.count)")
                .font(.system(size: 11, weight: .bold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.personal)
        }
        .padding(.horizontal, Spacing.s1)
        .padding(.top, Spacing.s1)
        ForEach(viewModel.assignments) { item in
            AssignmentRow(
                item: item,
                isActioning: viewModel.actioningId == item.id,
                onAccept: { Task { await viewModel.accept(item) } },
                onDecline: { Task { await viewModel.decline(item) } }
            )
        }
    }

    private func agenda(beside: Bool) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                Group {
                    if beside {
                        ReadOnlyDays(days: viewModel.days, daysAcross: daysAcross(beside: beside))
                    } else {
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            if !viewModel.assignments.isEmpty {
                                assignments
                                Color.clear.frame(height: Spacing.s1)
                            }
                            ForEach(viewModel.agendaSections) { ReadOnlyDay(section: $0) }
                        }
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
            }
            // The month's first day with something comes to the top, as on the Home calendar: when the month is
            // turned, when a picked day is cleared, and when the agenda is drawn anew (after a day with nothing). A turn
            // or a fold isn't a new month: the agenda stays where it was read to.
            .onChange(of: monthOnShow, initial: true) { before, firstDay in
                guard beside, let firstDay,
                      let day = viewModel.days.first(where: { $0.id >= firstDay }),
                      // Drawn anew, it is at its first day already.
                      before != firstDay || day.id != viewModel.days.first?.id else { return }
                withAnimation(before == firstDay ? nil : .default) { proxy.scrollTo(day.id, anchor: .top) }
            }
        }
    }

    /// The first day of the month on show; nil while one day is picked to see alone.
    private var monthOnShow: String? {
        viewModel.selectedDay == nil ? viewModel.month?.firstDay : nil
    }

    /// Beside the month the days go two across where each keeps a phone's width.
    private func daysAcross(beside: Bool) -> Int {
        beside && agendaWidth >= 720 ? 2 : 1
    }

    private var emptyDays: some View {
        EmptyState(
            icon: .calendar,
            headline: viewModel.selectedDay == nil ? "Nothing scheduled" : "Nothing on this day",
            subcopy: viewModel.selectedDay == nil
                ? "What your household plans shows up here."
                : "Pick a different day or go back to today.",
            tint: Theme.Color.homeBg,
            accent: Theme.Color.home
        )
    }

    private func loadingList(daysAcross: Int) -> some View {
        ScrollView {
            LazyVGrid(columns: ReadOnlyDays.columns(daysAcross), spacing: Spacing.s2) {
                ForEach(0..<(daysAcross > 1 ? 6 : 5), id: \.self) { _ in HomeAgendaSkeletonRow() }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
        }
    }
}

// MARK: - Days

/// A day's header and its rows. Read-only: taps are inert in the gated mode.
private struct ReadOnlyDay: View {
    let section: HomeAgendaSection

    var body: some View {
        Text(section.header)
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .padding(.horizontal, Spacing.s1)
            .padding(.top, Spacing.s1)
        ForEach(section.items) { item in
            HomeAgendaRowCard(item: item) {}
                .allowsHitTesting(false)
        }
    }
}

/// The days beside the month, each one block: one under another, or two across in a wide pane.
private struct ReadOnlyDays: View {
    let days: [HomeAgendaSection]
    let daysAcross: Int

    static func columns(_ count: Int) -> [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: Spacing.s4, alignment: .top), count: count)
    }

    var body: some View {
        let across = min(daysAcross, max(days.count, 1))
        LazyVGrid(columns: Self.columns(across), alignment: .leading, spacing: Spacing.s4) {
            ForEach(days) { day in
                VStack(alignment: .leading, spacing: Spacing.s2) { ReadOnlyDay(section: day) }
            }
        }
        // One day alone in a wide pane keeps a row's width.
        .frame(maxWidth: across < daysAcross ? 640 : .infinity, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Hint bar

private struct HintBar: View {
    var text = "You can view the schedule. Ask an admin to make changes."
    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.eye, size: 14, color: Theme.Color.info)
            Text(text)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Theme.Color.primary800)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.infoBg)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.infoLight).frame(height: 1)
        }
    }
}

// MARK: - Assignment row (own slot — Personal sky outline)

private struct AssignmentRow: View {
    let item: HomeAgendaItem
    let isActioning: Bool
    let onAccept: @MainActor () -> Void
    let onDecline: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s3) {
                VStack(spacing: 1) {
                    Text(item.time)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .monospacedDigit()
                    if !item.ampm.isEmpty {
                        Text(item.ampm)
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                }
                .frame(width: 42)
                Rectangle().fill(Theme.Color.infoLight).frame(width: 1)
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.title)
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    HStack(spacing: Spacing.s1) {
                        HStack(spacing: Spacing.s1) {
                            Icon(.userCheck, size: 10, color: Theme.Color.personal)
                            Text("Your slot")
                                .font(.system(size: 9.5, weight: .bold))
                                .foregroundStyle(Theme.Color.personal)
                        }
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Theme.Color.personalBg)
                        .clipShape(Capsule())
                        if let location = item.location {
                            Text(location)
                                .font(.system(size: 10.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: Spacing.s2) {
                Button(action: onAccept) {
                    actionLabel(icon: .check, title: "Accept", filled: true)
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(isActioning)
                .accessibilityIdentifier("gatedScheduler_accept_\(item.id)")
                Button(action: onDecline) {
                    actionLabel(icon: .x, title: "Decline", filled: false)
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(isActioning)
                .accessibilityIdentifier("gatedScheduler_decline_\(item.id)")
            }
            .opacity(isActioning ? 0.5 : 1)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 11)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.infoLight, lineWidth: 1.5)
        )
        // Design: subtle sky drop shadow `0 1px 3px rgba(2,132,199,0.08)`.
        .shadow(color: Theme.Color.personal.opacity(0.08), radius: 1.5, x: 0, y: 1)
    }

    private func actionLabel(icon: PantopusIcon, title: String, filled: Bool) -> some View {
        HStack(spacing: 5) {
            Icon(icon, size: 13, color: filled ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
            Text(title)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(filled ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
        }
        .frame(maxWidth: .infinity, minHeight: 34)
        .background(filled ? Theme.Color.homeSolid : Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(filled ? Color.clear : Theme.Color.appBorderStrong, lineWidth: 1)
        )
    }
}

#if DEBUG
#Preview {
    NavigationStack {
        GatedSchedulerView(viewModel: GatedSchedulerViewModel(homeId: "preview", currentUserId: "me"))
    }
}
#endif
