//
//  MyDayView.swift
//  Pantopus
//
//  My day, opened from a business's Bookings: the person's own visits and other busy time on one day, the next visit, and
//  the way to mark time busy. On an iPad and the open Duo the day is on the left and the next visit on the right.
//

import SwiftUI

struct MyDayView: View {
    @State private var model: MyDayViewModel
    @State private var picksDay = false
    private let push: @MainActor (SchedulingRoute) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    init(businessId: String, push: @escaping @MainActor (SchedulingRoute) -> Void) {
        _model = State(wrappedValue: MyDayViewModel(businessId: businessId))
        self.push = push
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            BizTopBar(title: "My day", trailing: AnyView(refreshButton)) { dismiss() }
            ScrollView {
                WideColumns {
                    dayBar.schedulingSection(.leading, order: 0)
                    schedule.schedulingSection(.leading, order: 1, spacing: Spacing.s3)
                    if let next = upcoming {
                        nextVisit(next).schedulingSection(.trailing, order: 2, spacing: Spacing.s3)
                    }
                    if canAdd {
                        busyRow.schedulingSection(.trailing, order: 3, spacing: Spacing.s3)
                    }
                }
                .wideColumnsMargins()
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s10)
            }
            // Its own task: a redraw cancels the pull's, and with it the read.
            .refreshable { await Task { await model.read() }.value }
        }
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .task(id: MyDayViewModel.Key(day: model.day, tz: model.tz, isActive: scenePhase == .active)) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await model.read()
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { model.clear() }
        }
        .onBookingsChanged { await model.read() }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.myDay")
    }

    private var loaded: MyDay? {
        if case let .loaded(day) = model.phase { return day }
        return nil
    }

    private var upcoming: MyDayRow? {
        loaded?.upcoming(after: model.now)
    }

    private var canAdd: Bool {
        model.phase != .denied && model.phase != .failed
    }

    private var refreshButton: some View {
        Button { Task { await model.retry() } } label: {
            Icon(.refreshCw, size: 18, color: Theme.Color.appTextSecondary)
                .frame(width: 36, height: 36)
                .pointerClickArea()
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Refresh day")
    }

    // MARK: - The day

    private var dayBar: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            MyDayBusinessName(businessId: model.businessId)
            Text(loaded?.summary ?? "Your confirmed visits here and other time marked busy.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Spacing.s2) {
                arrow(.chevronLeft, label: "Previous day") { model.move(by: -1) }
                dateButton
                arrow(.chevronRight, label: "Next day") { model.move(by: 1) }
            }
            HStack(spacing: Spacing.s2) {
                Text(MyDayTime.zoneName(model.tz))
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer(minLength: Spacing.s2)
                if model.day != model.today {
                    Button { model.showToday() } label: {
                        Text("Today")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .pointerHighlightsWords()
                            .hitArea(horizontal: Spacing.s2, vertical: Spacing.s3)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("scheduling.myDay.today")
                }
            }
        }
    }

    private var dateButton: some View {
        @Bindable var model = model
        return Button { picksDay = true } label: {
            Text(MyDayTime.name(of: model.day, tz: model.tz))
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the month")
        .accessibilityIdentifier("scheduling.myDay.date")
        .pickerPopover(isPresented: $picksDay, idealWidth: DayPickerSheet.width) {
            DayPickerSheet(title: "Choose a day", date: $model.date) { picksDay = false }
        }
    }

    private func arrow(_ icon: PantopusIcon, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 20, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

// MARK: - The schedule and what stands beside it

extension MyDayView {
    @ViewBuilder
    private var schedule: some View {
        switch model.phase {
        case .loading:
            BizCard {
                VStack(spacing: Spacing.s0) {
                    ForEach(0..<3, id: \.self) { place in
                        if place > 0 { BizRowDivider() }
                        loadingRow
                    }
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading your day")
        case let .loaded(day):
            BizCard {
                VStack(spacing: Spacing.s0) {
                    if day.rows.isEmpty {
                        Text("No confirmed visits or busy time to show for this day.")
                            .font(.system(size: 14))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, Spacing.s3)
                    }
                    ForEach(day.rows) { row in
                        if row.id != day.rows.first?.id { BizRowDivider() }
                        scheduleRow(row, in: day)
                    }
                }
            }
        case .denied:
            MyDayProblem(text: "You don't have access to this team's schedule.") { await model.retry() }
        case .failed:
            MyDayProblem(text: "We couldn't load your day. Check your connection and try again.") { await model.retry() }
        }
    }

    private var loadingRow: some View {
        HStack(spacing: Spacing.s3) {
            Shimmer(width: 64, height: 14)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Shimmer(width: 140, height: 14)
                Shimmer(width: 90, height: 11)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.vertical, Spacing.s3)
    }

    @ViewBuilder
    private func scheduleRow(_ row: MyDayRow, in day: MyDay) -> some View {
        if row.visit != nil {
            Button { open(row, in: day) } label: {
                rowContent(row, in: day)
                    .contentShape(Rectangle())
                    .marginRowPointer()
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the visit")
            .accessibilityIdentifier("scheduling.myDay.visit.\(row.id)")
        } else {
            rowContent(row, in: day)
                .accessibilityElement(children: .combine)
        }
    }

    private func rowContent(_ row: MyDayRow, in day: MyDay) -> some View {
        HStack(spacing: Spacing.s3) {
            Text(MyDayTime.clock(row.start, on: day.date, tz: day.tz))
                .font(.system(size: 14, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(row.id == upcoming?.id ? Theme.Color.primaryInk : Theme.Color.appText)
                .frame(width: 78, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Until \(MyDayTime.clock(row.end, on: day.date, tz: day.tz))")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            if row.id == upcoming?.id { tag(model.isLaterDay ? "First" : "Next") }
            if row.visit != nil { Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted) }
        }
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 44)
    }

    private func tag(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Theme.Color.primaryInk)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s1)
            .background(Theme.Color.primary50)
            .clipShape(Capsule())
    }

    private func nextVisit(_ row: MyDayRow) -> some View {
        BizCard(padding: EdgeInsets(top: Spacing.s4, leading: Spacing.s4, bottom: Spacing.s3, trailing: Spacing.s4)) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                tag(model.isLaterDay ? "First visit" : "Next visit")
                Text(MyDayTime.range(row.start, row.end, on: model.day, tz: model.tz))
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text("\(row.title), \(MyDayTime.length(row.start, row.end))")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                GhostButton(title: model.isLaterDay ? "Open first visit" : "Open next visit") {
                    if let day = loaded { open(row, in: day) }
                }
                .accessibilityIdentifier("scheduling.myDay.openNext")
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var busyRow: some View {
        Button { push(.blockOffTime(day: model.day)) } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.calendarPlus, size: 20, color: Theme.Color.primaryInk)
                Text("Add busy time")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s4)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("scheduling.myDay.addBusy")
    }

    private func open(_ row: MyDayRow, in day: MyDay) {
        push(.myDayVisit(
            businessId: model.businessId,
            stop: MyDayStop(id: row.id, start: row.start, end: row.end, day: day.date)
        ))
    }
}

// MARK: - Shared by both pages

/// Which business this is, as Business Mode names it. Away from Business Mode the page goes without.
struct MyDayBusinessName: View {
    let businessId: String
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    var body: some View {
        if let business = rootTabs?.businessMode, business.id == businessId, !business.name.isEmpty {
            Text(business.name)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, Spacing.s1)
                .background(Theme.Color.businessBg)
                .clipShape(Capsule())
        }
    }
}

/// What went wrong, in the place of what can't be shown.
struct MyDayProblem: View {
    let text: String
    let onRetry: () async -> Void

    var body: some View {
        BizCard(padding: EdgeInsets(top: Spacing.s4, leading: Spacing.s4, bottom: Spacing.s4, trailing: Spacing.s4)) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(text)
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: "Try again") { await onRetry() }
            }
        }
        .accessibilityIdentifier("scheduling.myDay.problem")
    }
}

extension BookingsInboxView {
    /// The signed-in person's own day, over a business's bookings: for everybody on its team.
    @ViewBuilder
    var myDayButton: some View {
        if let businessId = viewModel.owner.businessIdValue {
            Button { viewModel.open(.myDay(businessId: businessId)) } label: {
                Text("My day")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, Spacing.s2)
                    .frame(height: 34)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                    .hitArea(vertical: 5)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("scheduling.bookingsInbox.myDay")
        }
    }
}
