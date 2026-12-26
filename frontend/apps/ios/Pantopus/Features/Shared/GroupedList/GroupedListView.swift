//
//  GroupedListView.swift
//  Pantopus
//
//  Shell over `GroupedListDataSource`. Renders the three frames in
//  the Settings design: groups[] → rows[], with the right-side control
//  switching on `row.control`. Destructive rows live in their own card
//  with red text. Optimistic toggle / radio / slider mutations flip
//  the local state and call the data source; the VM rolls back on
//  failure by emitting a new state.
//

// swiftlint:disable type_body_length file_length

import SwiftUI

public struct GroupedListView<DataSource: GroupedListDataSource>: View {
    @State private var dataSource: DataSource
    @State private var optimisticOverrides: [String: RowControl] = [:]
    private let onBack: (@MainActor () -> Void)?
    @Environment(\.groupedListOpenRow) private var openRow
    /// Optional hero / identity strip rendered above the first group
    /// inside the scrollable area. Used by per-home settings screens
    /// (A14.1) to host an identity card; nil for vanilla settings
    /// surfaces.
    private let headerView: AnyView?

    public init(
        dataSource: DataSource,
        onBack: (@MainActor () -> Void)? = nil,
        headerView: AnyView? = nil
    ) {
        _dataSource = State(initialValue: dataSource)
        self.onBack = onBack
        self.headerView = headerView
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            content
        }
        // The rows scroll under the bar, which slides away while they scroll
        // down and comes back near the top (founder request 2026-11-07).
        .scrollAwayHeader { topBar }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appBg)
        .task { await dataSource.load() }
        .refreshFailureToast(Binding(
            get: { dataSource.refreshFailureMessage },
            set: { dataSource.refreshFailureMessage = $0 }
        ))
        .accessibilityIdentifier("groupedList")
    }

    private var topBar: some View {
        HStack {
            if let onBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("groupedListBackButton")
                .backHiddenBesideList()
            } else {
                Spacer().frame(width: 44, height: 44)
            }
            Spacer()
            Text(dataSource.title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Spacer().frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 52)
        .background(Theme.Color.appBg)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }

    @ViewBuilder private var content: some View {
        switch dataSource.state {
        case .loading:
            loadingFrame
        case let .loaded(groups):
            if let notice = dataSource.staleNotice {
                RefreshNotice(text: notice) { Task { await dataSource.load() } }
            }
            loadedFrame(groups)
        case let .error(message):
            errorFrame(message: message)
        }
    }

    /// Placeholder groups where the loaded ones will be: in two columns on a big screen that holds them, or one group's
    /// width for a screen that has a single group.
    private var loadingFrame: some View {
        let isOneGroup = WideLayout.mayBeBigScreen && dataSource.loadsOneGroup
        return ScrollView {
            if isOneGroup {
                loadingGroup
                    .frame(maxWidth: WideLayout.isBigScreen ? Self.oneGroupWidth : .infinity)
                    .frame(maxWidth: .infinity)
            } else {
                PadSectionStack(alignment: .center) {
                    ForEach(0..<3, id: \.self) { index in
                        loadingGroup
                            .padSectionColumn(index < 2 ? .leading : .trailing, order: index)
                    }
                }
                .padWideMargins()
            }
        }
        .accessibilityIdentifier("groupedListLoading")
        .modifier(GroupedListWidens(active: WideLayout.mayBeBigScreen && !isOneGroup))
    }

    private var loadingGroup: some View {
        VStack(spacing: Spacing.s0) {
            Shimmer(height: 11, cornerRadius: Radii.xs)
                .frame(maxWidth: 100)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 18)
            VStack(spacing: Spacing.s0) {
                ForEach(0..<3, id: \.self) { row in
                    Shimmer(height: 14, cornerRadius: Radii.xs)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.vertical, Spacing.s4)
                    if row < 2 {
                        Rectangle()
                            .fill(Theme.Color.appBorder.opacity(0.5))
                            .frame(height: 1)
                            .padding(.leading, Spacing.s4)
                    }
                }
            }
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
        }
    }

    private func loadedFrame(_ groups: [GroupedListGroup]) -> some View {
        ScrollView {
            if WideLayout.mayBeBigScreen, groups.count > 1 {
                padLoadedStack(groups)
            } else {
                phoneLoadedStack(groups)
            }
        }
        // The data source is the source of truth the moment it emits a
        // new projection: confirmed mutations re-emit the same value
        // (clearing is a no-op) and rolled-back ones re-emit the server
        // value, which has to win over the optimistic override.
        .onChange(of: groups) { _, _ in optimisticOverrides.removeAll() }
        .accessibilityIdentifier("groupedListContent")
        // On an iPad window wide enough, the groups are in two columns and the screen takes the window's width.
        .modifier(GroupedListWidens(active: WideLayout.mayBeBigScreen && groups.count > 1))
        // An iPad's ↑ ↓ and ↩ go over the rows that open a page; a switch or a choice is for a tap.
        .listKeys(Self.opening(groups), opened: openRow, isOn: !Self.opening(groups).isEmpty) { row in
            handleTap(rowId: row.id, control: row.control, destructive: false, toggleEnabled: row.toggleEnabled)
        }
    }

    /// The rows that open a page, in the order they are read. The red ones (Log out, Leave this home) have no key.
    private static func opening(_ groups: [GroupedListGroup]) -> [GroupedListRow] {
        groups.flatMap(\.rows).filter { row in
            guard !row.destructive else { return false }
            return switch row.control {
            case .chevron, .chipStatus(_, _, includesChevron: true): true
            default: false
            }
        }
    }

    /// The groups in one column, as on a phone (and in a narrow iPad window or with one group).
    private func phoneLoadedStack(_ groups: [GroupedListGroup]) -> some View {
        VStack(spacing: Spacing.s0) {
            if let headerView {
                headerView
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s3)
                    .accessibilityIdentifier("groupedListHeader")
            }
            if let banner = dataSource.banner {
                bannerView(banner)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s3)
                    .accessibilityIdentifier("groupedListBanner")
            }
            ForEach(groups) { group in
                let destructiveRows = group.rows.filter(\.destructive)
                let regularRows = group.rows.filter { !$0.destructive }
                if !regularRows.isEmpty || group.fuzz != nil {
                    groupCard(group, rows: regularRows)
                }
                ForEach(destructiveRows) { row in
                    destructiveCard(row)
                }
            }
            footerView
        }
        .padding(.bottom, Spacing.s6)
        // One group alone, on a big screen: no wider than a switch still reads as its words' own, centred.
        .frame(maxWidth: WideLayout.isBigScreen && groups.count == 1 ? Self.oneGroupWidth : .infinity)
        .frame(maxWidth: .infinity)
        .besideFold()
    }

    /// The widest one group alone gets on a big screen.
    private static var oneGroupWidth: CGFloat {
        560
    }

    /// iPad: the groups in two columns where the window holds them (`WideColumns`), the first groups in the leading
    /// column and the rest in the trailing one, split so the columns come out about the same height; one column in
    /// the written order in a narrow window.
    private func padLoadedStack(_ groups: [GroupedListGroup]) -> some View {
        let leadingCount = Self.leadingGroupCount(groups, extraLeading: (headerView == nil ? 0 : 3) + (dataSource.banner == nil ? 0 : 2))
        return VStack(spacing: Spacing.s0) {
            WideColumns {
                if let headerView {
                    headerView
                        .padding(.horizontal, Spacing.s3)
                        .padding(.top, Spacing.s3)
                        .accessibilityIdentifier("groupedListHeader")
                        .placeColumn(.leading, order: 0)
                }
                if let banner = dataSource.banner {
                    bannerView(banner)
                        .padding(.horizontal, Spacing.s3)
                        .padding(.top, Spacing.s3)
                        .accessibilityIdentifier("groupedListBanner")
                        .placeColumn(.leading, order: 1)
                }
                ForEach(Array(groups.enumerated()), id: \.element.id) { index, group in
                    groupSection(group)
                        .placeColumn(index < leadingCount ? .leading : .trailing, order: index + 2)
                }
            }
            .wideColumnsMargins(Spacing.s0)
            footerView.besideFold()
        }
        .padding(.bottom, Spacing.s6)
    }

    /// One group with its overline, helper and destructive rows, as one piece for a column.
    private func groupSection(_ group: GroupedListGroup) -> some View {
        let destructiveRows = group.rows.filter(\.destructive)
        let regularRows = group.rows.filter { !$0.destructive }
        return VStack(spacing: Spacing.s0) {
            if !regularRows.isEmpty || group.fuzz != nil {
                groupCard(group, rows: regularRows)
            }
            ForEach(destructiveRows) { row in
                destructiveCard(row)
            }
        }
    }

    /// How many of the groups go in the leading column: the split that leaves the two columns closest in rows.
    private static func leadingGroupCount(_ groups: [GroupedListGroup], extraLeading: Int) -> Int {
        let weights = groups.map { group in
            (group.fuzz == nil ? group.rows.count : 4) + (group.overline == nil ? 0 : 1) + (group.helper == nil ? 0 : 1)
        }
        let total = weights.reduce(extraLeading, +)
        var best = 1
        var bestGap = Int.max
        var leading = extraLeading
        for count in 1..<max(2, groups.count) {
            leading += weights[count - 1]
            let gap = abs(leading - (total - leading))
            if gap < bestGap {
                best = count
                bestGap = gap
            }
        }
        return best
    }

    private func destructiveCard(_ row: GroupedListRow) -> some View {
        VStack(spacing: Spacing.s0) {
            renderRow(row, isLastInCard: true)
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s3)
        .padding(.top, 18)
        .accessibilityIdentifier("groupedListDestructive_\(row.id)")
    }

    @ViewBuilder private var footerView: some View {
        if let footer = dataSource.footerCaption {
            Text(footer)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(Theme.Color.appTextMuted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 18)
                .padding(.bottom, Spacing.s1)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("groupedListFooter")
        }
    }

    @ViewBuilder
    private func bannerView(_ banner: GroupedListBanner) -> some View {
        switch banner.style {
        case .pause:
            PauseBanner(
                icon: banner.icon,
                title: banner.title,
                subtitle: banner.subtitle,
                actionLabel: banner.actionLabel
            ) {
                Task { await dataSource.tapBanner() }
            }
        case .stealth:
            StealthBanner(
                icon: banner.icon,
                title: banner.title,
                subtitle: banner.subtitle
            )
        }
    }

    @ViewBuilder
    private func groupCard(_ group: GroupedListGroup, rows: [GroupedListRow]) -> some View {
        if let overline = group.overline {
            Text(overline.uppercased())
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .kerning(0.9)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 18)
                .padding(.bottom, Spacing.s2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("groupedListOverline_\(group.id)")
        }
        Group {
            if let fuzz = group.fuzz {
                LocationFuzzSlider(leadIn: fuzz.leadIn, stop: fuzz.stop) { newStop in
                    flipFuzz(rowId: group.id, stop: newStop)
                }
            } else {
                VStack(spacing: Spacing.s0) {
                    if group.showsChannelHeader {
                        ChannelHeader()
                    }
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        renderRow(row, isLastInCard: index == rows.count - 1)
                        if index < rows.count - 1 {
                            Rectangle()
                                .fill(Theme.Color.appBorder.opacity(0.6))
                                .frame(height: 1)
                                .padding(.leading, Spacing.s4)
                        }
                    }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .opacity(dataSource.contentDimmed ? 0.5 : 1)
        .padding(.horizontal, Spacing.s3)
        if let helper = group.helper {
            Text(helper)
                .font(.system(size: 11.5))
                .foregroundStyle(dataSource.contentDimmed ? Theme.Color.appTextMuted : Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("groupedListHelper_\(group.id)")
        }
    }

    @ViewBuilder
    private func renderRow(_ row: GroupedListRow, isLastInCard _: Bool) -> some View {
        let activeControl = optimisticOverrides[row.id] ?? row.control
        let rowBody = HStack(spacing: Spacing.s3) {
            if let leadingIcon = row.leadingIcon {
                leadingIconDisc(leadingIcon)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(row.destructive ? Theme.Color.error : Theme.Color.appText)
                if let subtext = row.subtext {
                    Text(subtext)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if case let .slider(stops, index) = activeControl {
                    sliderControl(rowId: row.id, stops: stops, index: index)
                        .padding(.top, 6)
                }
                if case let .chips(options, selected) = activeControl {
                    chipStrip(rowId: row.id, options: options, selected: selected)
                        .padding(.top, Spacing.s2)
                }
            }
            Spacer(minLength: Spacing.s0)
            rightControl(rowId: row.id, control: activeControl, toggleEnabled: row.toggleEnabled)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .frame(minHeight: 48)

        if activeControl.ownsInnerTaps {
            // Triad + chip-strip rows expose every chip as its own
            // VoiceOver element. `.combine` would flatten the buttons
            // into the row label and lose the per-chip controls; the
            // chips also own their taps, so the row carries no gesture.
            rowBody
                .accessibilityIdentifier(row.accessibilityIdentifier ?? "groupedListRow_\(row.id)")
                .accessibilityElement(children: .contain)
        } else {
            rowBody
                .listKeyHighlight(row.id, cornerRadius: 0)
                .background(openRow == row.id ? Theme.Color.primary50 : Color.clear)
                .contentShape(Rectangle())
                .pointerRowHover()
                .onTapGesture {
                    handleTap(rowId: row.id, control: activeControl, destructive: row.destructive, toggleEnabled: row.toggleEnabled)
                }
                .accessibilityIdentifier(row.accessibilityIdentifier ?? "groupedListRow_\(row.id)")
                .accessibilityElement(children: .combine)
                .accessibilityLabel(accessibilityLabel(row, control: activeControl))
                .accessibilityAddTraits(accessibilityTraits(control: activeControl))
                .accessibilityAddTraits(openRow == row.id ? .isSelected : [])
        }
    }

    @ViewBuilder
    private func rightControl(rowId: String, control: RowControl, toggleEnabled: Bool) -> some View {
        switch control {
        case .chevron:
            Icon(.chevronRight, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
        case let .toggle(isOn):
            Toggle("", isOn: Binding(
                get: { isOn },
                set: { newValue in flipToggle(rowId: rowId, to: newValue) }
            ))
            .labelsHidden()
            .disabled(!toggleEnabled)
            .tint(Theme.Color.primary600)
            .accessibilityIdentifier("groupedListToggle_\(rowId)")
        case let .radio(isSelected):
            radio(isSelected: isSelected)
                .accessibilityIdentifier("groupedListRadio_\(rowId)")
        case let .chipStatus(label, tone, includesChevron):
            HStack(spacing: Spacing.s2) {
                chipView(label: label, tone: tone)
                    .accessibilityIdentifier("groupedListChip_\(rowId)")
                if includesChevron {
                    Icon(.chevronRight, size: 16, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                }
            }
        case .slider, .chips:
            // Both render inline under the row label, not in the
            // trailing slot.
            EmptyView()
        case let .channelTriad(p, e, s, locked):
            ChannelTriad(
                p: channelState(on: p, glyph: .p, locked: locked),
                e: channelState(on: e, glyph: .e, locked: locked),
                s: channelState(on: s, glyph: .s, locked: locked),
                onTap: dataSource.contentDimmed ? nil : { glyph in
                    flipChannel(rowId: rowId, control: control, glyph: glyph)
                }
            )
            .accessibilityIdentifier("groupedListTriad_\(rowId)")
        }
    }

    private func channelState(on: Bool, glyph: ChannelGlyph, locked: Set<ChannelGlyph>) -> ChannelState {
        if locked.contains(glyph) { return .locked }
        return on ? .on : .off
    }

    private func radio(isSelected: Bool) -> some View {
        ZStack {
            Circle()
                .stroke(isSelected ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1.5)
                .frame(width: 22, height: 22)
            if isSelected {
                Circle()
                    .fill(Theme.Color.primary600)
                    .frame(width: 11, height: 11)
            }
        }
    }

    @ViewBuilder
    private func chipView(label: String, tone: RowControl.ChipTone) -> some View {
        let (bg, fg): (Color, Color) = switch tone {
        case .success: (Theme.Color.successBg, Theme.Color.success)
        case .info: (Theme.Color.primary50, Theme.Color.primary700)
        case .neutral: (Theme.Color.appSurfaceSunken, Theme.Color.appTextStrong)
        case .warning: (Theme.Color.warningBg, Theme.Color.warning)
        }
        Text(label.uppercased())
            .font(.system(size: 10.5, weight: .bold))
            .foregroundStyle(fg)
            .kerning(0.4)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(bg)
            .clipShape(Capsule())
    }

    /// A14.5 — horizontally scrolling single-select value chips under
    /// the row label (briefing send time, quiet-hours bounds). The data
    /// source names each option (`chipLabel`); the raw option stays the
    /// wire value and the chip's id. The strip opens with the selected
    /// chip in view. Half folded like a book, the strip keeps to the
    /// larger side of the fold and scrolls there, as on a phone, instead
    /// of putting chips on the crease.
    private func chipStrip(rowId: String, options: [String], selected: String) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(options, id: \.self) { option in
                    let isActive = option == selected
                    let traits: AccessibilityTraits = isActive ? [.isButton, .isSelected] : [.isButton]
                    let label = dataSource.chipLabel(rowId, value: option)
                    Button {
                        flipChip(rowId: rowId, options: options, value: option, selected: selected)
                    } label: {
                        Text(label)
                            .font(.system(size: 13, weight: isActive ? .bold : .medium))
                            .foregroundStyle(isActive ? Theme.Color.primaryInkStrong : Theme.Color.appTextSecondary)
                            .padding(.horizontal, Spacing.s3)
                            .padding(.vertical, 6)
                            .background(isActive ? Theme.Color.primary50 : Theme.Color.appSurfaceSunken)
                            .clipShape(Capsule())
                            .overlay(
                                Capsule()
                                    .stroke(isActive ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
                            )
                            .pointerLift(cornerRadius: Radii.pill)
                            // The capsule stays 29 pt tall; the tap area is the 44 pt minimum.
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .id(option)
                    .accessibilityIdentifier("groupedListChipOption_\(rowId)_\(option)")
                    .accessibilityLabel(label)
                    .accessibilityAddTraits(traits)
                }
            }
            .padding(.trailing, Spacing.s1)
        }
        .accessibilityIdentifier("groupedListChipStrip_\(rowId)")
        .opensOnChip(selected)
        .besideFold()
    }

    @ViewBuilder
    private func sliderControl(rowId: String, stops: [String], index: Int) -> some View {
        let count = max(stops.count, 2)
        let active = index.clamped(to: 0...(count - 1))
        VStack(alignment: .leading, spacing: Spacing.s0) {
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule()
                        .fill(Theme.Color.appBorder)
                        .frame(height: 4)
                    Capsule()
                        .fill(Theme.Color.primary600)
                        .frame(
                            width: proxy.size.width * CGFloat(active) / CGFloat(count - 1),
                            height: 4
                        )
                    ForEach(0..<count, id: \.self) { i in
                        Circle()
                            .fill(i <= active ? Theme.Color.primary600 : Theme.Color.appBorder)
                            .frame(width: 10, height: 10)
                            .offset(
                                x: proxy.size.width * CGFloat(i) / CGFloat(count - 1) - 5
                            )
                    }
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0)
                        .onEnded { value in
                            let fraction = max(0, min(1, value.location.x / proxy.size.width))
                            let newIndex = Int((fraction * CGFloat(count - 1)).rounded())
                            flipSlider(rowId: rowId, newIndex: newIndex, previousIndex: active, stops: stops)
                        }
                )
            }
            .frame(height: 26)
            HStack {
                ForEach(Array(stops.enumerated()), id: \.offset) { i, label in
                    Text(label)
                        .font(.system(size: 11, weight: i == active ? .bold : .medium))
                        .foregroundStyle(i == active ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    if i < stops.count - 1 { Spacer() }
                }
            }
            .padding(.top, 2)
        }
        .accessibilityIdentifier("groupedListSlider_\(rowId)")
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                Task { await dataSource.load() }
            } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("groupedListRetry")
        }
        .padding(Spacing.s5)
        // In the middle, beside the fold while the Duo is half folded.
        .centeredClearOfFold()
        .accessibilityIdentifier("groupedListError")
    }

    // MARK: - Interaction

    private func handleTap(rowId: String, control: RowControl, destructive: Bool, toggleEnabled: Bool) {
        switch control {
        case .chevron, .chipStatus:
            Task { await dataSource.tapRow(rowId) }
        case .radio:
            optimisticOverrides[rowId] = .radio(isSelected: true)
            Task { await dataSource.selectRadio(rowId) }
        case let .toggle(isOn):
            // The row's tap gesture takes taps on the switch itself, so a
            // tap anywhere on the row (or VoiceOver's activate on the
            // combined element) flips it; dragging the knob still works.
            if destructive {
                Task { await dataSource.tapRow(rowId) }
            } else if toggleEnabled {
                flipToggle(rowId: rowId, to: !isOn)
            }
        case .slider, .channelTriad, .chips:
            // Slider / channel chips / value chips already drive their own
            // callbacks. Chevron / chipStatus rows also handle taps for
            // navigation even when destructive.
            if destructive {
                Task { await dataSource.tapRow(rowId) }
            }
        }
    }

    private func flipToggle(rowId: String, to newValue: Bool) {
        optimisticOverrides[rowId] = .toggle(isOn: newValue)
        Task {
            await dataSource.toggleRow(rowId, isOn: newValue)
            // From here the row says what the data source says. A refusal or a failed save leaves its groups as they
            // were, so nothing else would put the switch back.
            if optimisticOverrides[rowId] == .toggle(isOn: newValue) { optimisticOverrides[rowId] = nil }
        }
    }

    private func flipSlider(rowId: String, newIndex: Int, previousIndex: Int, stops: [String]) {
        guard newIndex != previousIndex else { return }
        optimisticOverrides[rowId] = .slider(stops: stops, index: newIndex)
        Task { await dataSource.setSlider(rowId, index: newIndex) }
    }

    private func flipChip(rowId: String, options: [String], value: String, selected: String) {
        guard value != selected else { return }
        optimisticOverrides[rowId] = .chips(options: options, selected: value)
        Task { await dataSource.selectChip(rowId, value: value) }
    }

    private func flipChannel(rowId: String, control: RowControl, glyph: ChannelGlyph) {
        guard case let .channelTriad(p, e, s, locked) = control else { return }
        guard !locked.contains(glyph) else { return }
        var newP = p, newE = e, newS = s
        let newValue: Bool
        switch glyph {
        case .p:
            newP.toggle()
            newValue = newP
        case .e:
            newE.toggle()
            newValue = newE
        case .s:
            newS.toggle()
            newValue = newS
        }
        optimisticOverrides[rowId] = .channelTriad(p: newP, e: newE, s: newS, locked: locked)
        Task { await dataSource.toggleChannel(rowId, channel: glyph, isOn: newValue) }
    }

    private func flipFuzz(rowId: String, stop: FuzzStop) {
        // Fuzz state is owned by the data source (local + synchronous
        // here), so the re-render flows back from `setFuzz`; no optimistic
        // override is needed and `FuzzMap` animates its own ring.
        Task { await dataSource.setFuzz(rowId, stop: stop) }
    }

    private func leadingIconDisc(_ icon: PantopusIcon) -> some View {
        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(Theme.Color.primary50)
            .frame(width: 32, height: 32)
            .overlay(Icon(icon, size: 16, color: Theme.Color.primaryInk))
            .accessibilityHidden(true)
    }

    private func accessibilityLabel(_ row: GroupedListRow, control: RowControl) -> String {
        var parts = [row.label]
        if let subtext = row.subtext { parts.append(subtext) }
        switch control {
        case let .toggle(isOn):
            parts.append(isOn ? "on" : "off")
        case let .radio(isSelected):
            if isSelected { parts.append("selected") }
        case let .chipStatus(label, _, _):
            parts.append(label)
        case let .slider(stops, index):
            if stops.indices.contains(index) { parts.append("currently \(stops[index])") }
        case let .chips(_, selected):
            parts.append("currently \(dataSource.chipLabel(row.id, value: selected))")
        case let .channelTriad(p, e, s, locked):
            for (glyph, isOn) in [(ChannelGlyph.p, p), (.e, e), (.s, s)] {
                let word = locked.contains(glyph) ? "locked on" : (isOn ? "on" : "off")
                parts.append("\(glyph.fullName) \(word)")
            }
        case .chevron:
            break
        }
        return parts.joined(separator: ", ")
    }

    private func accessibilityTraits(control: RowControl) -> AccessibilityTraits {
        switch control {
        case .toggle, .radio: .isButton
        case .chevron, .chipStatus, .slider: .isButton
        case .channelTriad, .chips: []
        }
    }
}

private extension Comparable {
    func clamped(to range: ClosedRange<Self>) -> Self {
        min(max(self, range.lowerBound), range.upperBound)
    }
}

private extension View {
    /// Opens a chip strip with the chip whose id is `selected` in view: a later choice can start past the edge
    /// (12-hour labels are wider; "8:00 AM" does on a phone). With no anchor the strip scrolls only as far as
    /// that takes, so a strip that already shows its choice opens as it always did.
    func opensOnChip(_ selected: String) -> some View {
        ScrollViewReader { scroller in
            self.onAppear { scroller.scrollTo(selected) }
        }
    }
}

/// A grouped list with its groups in two columns on an iPad: the reading column leaves it the window's width where
/// two columns fit (`wideColumnsScreen()`). Elsewhere the screen keeps the column.
private struct GroupedListWidens: ViewModifier {
    let active: Bool

    func body(content: Content) -> some View {
        if active {
            content.wideColumnsScreen()
        } else {
            content
        }
    }
}

// MARK: - iPad: a screen of sections in two columns

extension View {
    /// The column this section goes in on an iPad window wide enough for two (`WideColumns`, through
    /// `PadSectionStack`); a phone and the closed iPhone Duo keep their one column untouched.
    @MainActor @ViewBuilder
    func padSectionColumn(_ column: PlaceColumn, order: Int, trimsTop: CGFloat = 0) -> some View {
        if WideLayout.mayBeBigScreen {
            placeColumn(column, order: order, trimsTop: trimsTop)
        } else {
            self
        }
    }

    /// The margins around `PadSectionStack`'s two columns on an iPad; none in one column (the sections carry their
    /// own), and a phone keeps its layout untouched.
    @MainActor @ViewBuilder
    func padWideMargins() -> some View {
        if WideLayout.mayBeBigScreen {
            wideColumnsMargins(Spacing.s0)
        } else {
            self
        }
    }

    /// On an iPad, the reading column leaves this screen of `PadSectionStack` sections the window's width where two
    /// columns fit; elsewhere nothing changes.
    @MainActor @ViewBuilder
    func padSectionScreen() -> some View {
        if WideLayout.mayBeBigScreen {
            wideColumnsScreen()
        } else {
            self
        }
    }
}

/// A screen's sections: on an iPad in `WideColumns` (two columns where the window holds them, else one in the written
/// order), on a phone and the closed iPhone Duo in the one stack they had. Each section names its column with
/// `padSectionColumn(_:order:)`.
struct PadSectionStack<Content: View>: View {
    var alignment: HorizontalAlignment = .leading
    @ViewBuilder let content: () -> Content

    var body: some View {
        if WideLayout.mayBeBigScreen {
            WideColumns(content: content)
        } else {
            VStack(alignment: alignment, spacing: Spacing.s0, content: content)
        }
    }
}

extension EnvironmentValues {
    /// The id of the row open beside a grouped list (`ListBesideDetail`): tinted and said as selected. Nil for none, and
    /// wherever a row opens a page of its own.
    @Entry var groupedListOpenRow: String?
}
