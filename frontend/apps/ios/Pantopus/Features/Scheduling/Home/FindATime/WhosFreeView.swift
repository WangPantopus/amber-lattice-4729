//
//  WhosFreeView.swift
//  Pantopus
//
//  Stream I11 — F7 Who's Free · Household Availability. A heat grid (members ×
//  time-of-day) composed from each member's personal availability. Free / busy /
//  unknown cells; tap a free block for "Find a time here" or a quick add. A big
//  screen shows the whole week at once, a grid for each day (`WhosFreeWeek`).
//

import SwiftUI

// swiftlint:disable:next type_body_length
struct WhosFreeView: View {
    @State private var viewModel: WhosFreeViewModel
    @State private var selectedMemberId: String?
    @State private var selection: WhosFreeSelection?
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(viewModel: WhosFreeViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    private var isOffline: Bool {
        !NetworkMonitor.shared.isOnline
    }

    /// Wide enough for the whole week, day by day, in place of the phone's Day and Week.
    private var showsWholeWeek: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: dynamicTypeSize)
    }

    var body: some View {
        content
            .background(Theme.Color.appBg)
            .navigationTitle("Who's free")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    // Design mutes the Add action while composing (loading) and
                    // while showing offline-cached data (FrameComposing / FrameOffline).
                    let addMuted = isOffline || viewModel.phase == .loading
                    Button("Add") { viewModel.startFindATime() }
                        .foregroundStyle(addMuted ? Theme.Color.appTextMuted : Theme.Color.homeDark)
                        .disabled(addMuted)
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .onChange(of: showsWholeWeek, initial: true) { _, shows in
                // A block's options belong to the layout they were opened in.
                selection = nil
                viewModel.showWholeWeek(shows)
            }
            // The week's days take the window's width, not the reading column's.
            .readableColumnWidens(
                from: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
            )
            .task { await viewModel.load() }
            // Past midnight the whole week starts on another day. An iPad that was asleep hears of it on waking.
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in
                guard showsWholeWeek else { return }
                selection = nil
                Task { await viewModel.refresh() }
            }
            .accessibilityIdentifier("scheduling.whosFree")
            .alert("Added to calendar", isPresented: actionMessagePresented) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(viewModel.actionMessage ?? "")
            }
            .alert("Something went wrong", isPresented: actionErrorPresented) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(viewModel.actionError ?? "")
            }
    }

    private var content: some View {
        VStack(spacing: 0) {
            head
            switch viewModel.phase {
            case .loading:
                if showsWholeWeek { weekLoadingBody } else { loadingBody }
            case let .error(message):
                ErrorState(headline: "Couldn't load availability", message: message) {
                    await viewModel.refresh()
                }
            case .ready:
                if showsWholeWeek { weekBody } else { loadedBody }
            }
        }
    }

    // MARK: Head

    private var head: some View {
        VStack(spacing: Spacing.s2) {
            if !showsWholeWeek {
                FindATimeSegmented(
                    options: ["Day", "Week"],
                    selectedIndex: viewModel.viewMode == .day ? 0 : 1,
                    height: 28
                ) { index in
                    viewModel.setViewMode(index == 0 ? .day : .week)
                }
            }
            HStack(spacing: Spacing.s1) {
                Icon(.layers, size: 11, color: Theme.Color.home)
                Text("Composed from each member's personal availability.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
            }
        }
        // Over the whole week its words start where the days do.
        .padding(.horizontal, showsWholeWeek ? WideLayout.margin(in: width) : Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
    }

    // MARK: Loaded

    private var loadedBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if isOffline {
                    offlineBanner
                }
                filterChips
                if viewModel.hasNoFreeTime {
                    emptyBanner
                }
                FindATimeCard {
                    WhosFreeGrid(rows: displayedRows, columnLabels: viewModel.columnLabels) { member, index, _ in
                        selection = WhosFreeSelection(member: member, bucketIndex: index)
                    }
                    legend
                }
                .opacity(isOffline ? 0.6 : 1)
                if viewModel.hasNoFreeTime {
                    FindATimeSecondaryButton(title: "Try next week", icon: .chevronRight) {
                        viewModel.setViewMode(.week)
                    }
                    .padBottomActionWidth()
                } else {
                    footnote
                }
            }
            .padding(Spacing.s3)
        }
        .popover(item: $selection) { selected in
            popoverCard(selected)
                .dismissesOnEscape()
                .presentationCompactAdaptation(.popover)
        }
    }

    /// Why someone's row is unknown, else what a tap does.
    @ViewBuilder
    private var footnote: some View {
        if let unknownName = viewModel.firstUnknownMemberName {
            optedOutBanner(name: unknownName)
        } else {
            HStack(spacing: Spacing.s1) {
                Icon(.handPointer, size: 12, color: Theme.Color.appTextMuted)
                Text("Tap a free block to plan something")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            // Under the whole week it starts at the left, off the Duo's fold.
            .frame(maxWidth: .infinity, alignment: showsWholeWeek ? .leading : .center)
        }
    }

    // MARK: The whole week (big screens)

    private var weekBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                // Notes over and under the days keep a column's width, clear of the Duo's fold.
                if isOffline {
                    offlineBanner.overColumnsReadingWidth()
                }
                filterChips
                if viewModel.hasNoFreeTime {
                    emptyBanner.overColumnsReadingWidth()
                }
                WhosFreeLegend(hasUnknownMember: viewModel.hasUnknownMember)
                WhosFreeWeek(
                    days: displayedWeek,
                    columnLabels: viewModel.columnLabels,
                    selection: $selection,
                    options: popoverCard
                )
                .opacity(isOffline ? 0.6 : 1)
                if !viewModel.hasNoFreeTime {
                    footnote.overColumnsReadingWidth()
                }
            }
            .padding(.horizontal, WideLayout.margin(in: width))
            .padding(.vertical, Spacing.s3)
        }
    }

    private var weekLoadingBody: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                loadingTitle
                WhosFreeWeekLoading()
            }
            .padding(.horizontal, WideLayout.margin(in: width))
            .padding(.vertical, Spacing.s3)
        }
    }

    private var displayedWeek: [WhosFreeViewModel.WeekDay] {
        guard let id = selectedMemberId else { return viewModel.week }
        return viewModel.week.map { $0.only(memberId: id) }
    }

    private var filterChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                chip(title: "All", isOn: selectedMemberId == nil) { selectedMemberId = nil }
                ForEach(viewModel.rows) { row in
                    chip(title: row.member.displayName, isOn: selectedMemberId == row.member.id) {
                        selectedMemberId = row.member.id
                    }
                }
            }
            .padding(.vertical, chipReach)
        }
        .padding(.vertical, -chipReach)
    }

    /// How far past a chip a tap still counts on a big screen. The strip takes none outside itself, so it is that much
    /// taller there and gives the room back.
    private var chipReach: CGFloat {
        WideLayout.isBigScreen ? 10 : 0
    }

    private func chip(title: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11, weight: isOn ? .bold : .semibold))
                .foregroundStyle(isOn ? Theme.Color.homeDark : Theme.Color.appTextStrong)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 5)
                .background(isOn ? Theme.Color.homeBg : Theme.Color.appSurface)
                .clipShape(Capsule())
                .overlay {
                    Capsule().strokeBorder(isOn ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
                }
                .pointerCardHover(cornerRadius: Radii.pill)
                .hitAreaOnBigScreens(vertical: chipReach)
        }
        .buttonStyle(.plain)
    }

    private var displayedRows: [WhosFreeViewModel.GridRow] {
        guard let id = selectedMemberId else { return viewModel.rows }
        return viewModel.rows.filter { $0.member.id == id }
    }

    // MARK: Legend

    private var legend: some View {
        WhosFreeLegend(hasUnknownMember: viewModel.hasUnknownMember)
            .padding(.top, Spacing.s2)
            .overlay(alignment: .top) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
    }

    // MARK: Empty banner

    private var emptyBanner: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.calendarX, size: 15, color: Theme.Color.info)
            VStack(alignment: .leading, spacing: 2) {
                Text("No overlapping free time this \(viewModel.viewMode == .day ? "day" : "week")")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.info)
                // The whole week has no other week to try.
                Text(showsWholeWeek ? "Everyone's booked up." : "Everyone's booked up. Try next week to find a shared opening.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.infoBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.infoLight, lineWidth: 1)
        }
    }

    // MARK: Amber banners (opted-out · offline-cached)

    /// Frame 4 — an opted-out member's row is all-unknown; the design pairs it
    /// with an amber `eye-off` explainer.
    private func optedOutBanner(name: String) -> some View {
        amberBanner(
            icon: .eyeOff,
            title: "\(name) hasn't shared free/busy",
            body: "You can't see \(name)'s availability or include \(name) in Find a time until they share it."
        )
    }

    /// Frame 5 — showing last-synced data while offline.
    private var offlineBanner: some View {
        amberBanner(
            icon: .wifiOff,
            title: "Showing last synced",
            body: "Reconnect to refresh availability."
        )
    }

    private func amberBanner(icon: PantopusIcon, title: String, body: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 15, color: Theme.Color.warning)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.warning)
                Text(body)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.warningLight, lineWidth: 1)
        }
    }

    // MARK: Popover

    private func popoverCard(_ selected: WhosFreeSelection) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(viewModel.rangeLabel(member: selected.member, bucketIndex: selected.bucketIndex, day: selected.day))
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Button {
                selection = nil
                viewModel.findATimeHere(member: selected.member, day: selected.day)
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.users, size: 13, color: Theme.Color.homeDark)
                    Text("Find a time here")
                    Spacer()
                }
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.Color.homeDark)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: WideLayout.isBigScreen ? 44 : nil)
                .background(Theme.Color.homeBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .pointerCardHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            Button {
                let captured = selected
                selection = nil
                Task { await viewModel.addEvent(member: captured.member, bucketIndex: captured.bucketIndex, day: captured.day) }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.calendarPlus, size: 13, color: Theme.Color.appTextStrong)
                    Text("Add event")
                    Spacer()
                }
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.Color.appTextStrong)
                .padding(.horizontal, Spacing.s2)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: WideLayout.isBigScreen ? 44 : nil)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                }
                .pointerCardHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
        }
        .padding(Spacing.s3)
        // Design whos-free-frames.jsx:42 specifies width:134; on a big screen each option stands on one line.
        .frame(width: WideLayout.isBigScreen ? 200 : 134)
    }

    // MARK: Loading

    private var loadingBody: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                loadingTitle
                FindATimeCard {
                    ForEach(0..<4, id: \.self) { _ in
                        HStack(spacing: Spacing.s2) {
                            Shimmer(width: 18, height: 18, cornerRadius: Radii.pill)
                            Shimmer(width: 30, height: 9, cornerRadius: Radii.xs)
                            ForEach(0..<6, id: \.self) { _ in
                                Shimmer(height: 26, cornerRadius: Radii.sm)
                            }
                        }
                    }
                }
            }
            .padding(Spacing.s3)
        }
    }

    private var loadingTitle: some View {
        Text("Building this week's availability")
            .font(.system(size: 12.5, weight: .bold))
            .foregroundStyle(Theme.Color.appText)
            .frame(maxWidth: .infinity, alignment: showsWholeWeek ? .leading : .center)
            .padding(.top, Spacing.s2)
    }

    private var actionMessagePresented: Binding<Bool> {
        Binding(
            get: { viewModel.actionMessage != nil },
            set: { if !$0 { viewModel.actionMessage = nil } }
        )
    }

    private var actionErrorPresented: Binding<Bool> {
        Binding(
            get: { viewModel.actionError != nil },
            set: { if !$0 { viewModel.actionError = nil } }
        )
    }
}
