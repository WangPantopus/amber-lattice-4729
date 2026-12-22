//
//  GigsBrowseSections.swift
//  Pantopus
//
//  Sectioned browse surface for the Gigs feed (RN "BrowseFeed" parity).
//  Rendered by `GigsFeedView` when no search / filters / category narrow
//  the feed: Best matches → Urgent rail → New today → High paying rail →
//  Quick jobs → category cluster chips → "See all N tasks" footer.
//
//  On an iPad and the open iPhone Duo every section is a grid, three or four
//  cards across a 13" iPad and one each side of the Duo's fold, the two rails
//  too: nothing scrolls sideways out of sight, and no line ends with a hole.
//

import SwiftUI

/// Scrollable browse-mode body. Sections render only when non-empty.
struct GigsBrowseSectionsView: View {
    let content: GigsBrowseContent
    let onOpenGig: @MainActor (String) -> Void
    let onSeeAll: @MainActor (GigsSort) -> Void
    let onSeeAllQuickJobs: @MainActor () -> Void
    let onSelectCategory: @MainActor (GigsCategory) -> Void
    let onRefresh: @MainActor () async -> Void

    /// How many cards stand side by side on a big screen, the same in every section, for the keys.
    @State private var across = 1
    /// ↩ has just opened a task, whose page is still sliding in.
    @State private var isOpeningByKey = false

    var body: some View {
        ScrollView {
            ListKeySections(spacing: Spacing.s4) {
                if !content.bestMatches.isEmpty {
                    verticalSection(
                        title: "Best matches",
                        identifier: Self.bestMatches,
                        rows: content.bestMatches
                    ) { onSeeAll(.newest) }
                }
                if !content.urgentRail.isEmpty {
                    railSection(
                        title: "Urgent nearby",
                        identifier: Self.urgent,
                        cards: content.urgentRail
                    ) { onSeeAll(.urgency) }
                }
                if !content.newToday.isEmpty {
                    verticalSection(
                        title: "New today",
                        identifier: Self.newToday,
                        rows: content.newToday
                    ) { onSeeAll(.newest) }
                }
                if !content.highPayingRail.isEmpty {
                    railSection(
                        title: "High paying",
                        identifier: Self.highPaying,
                        cards: content.highPayingRail
                    ) { onSeeAll(.highestPay) }
                }
                if !content.quickJobs.isEmpty {
                    verticalSection(
                        title: "Quick jobs",
                        identifier: Self.quickJobs,
                        rows: content.quickJobs,
                        onSeeAll: onSeeAllQuickJobs
                    )
                }
                if !content.clusters.isEmpty {
                    clusterSection
                }
                if content.totalActive > 0 {
                    seeAllFooter
                }
                Spacer(minLength: 110)
            }
            .padding(.horizontal, GigsFeedMargin.cards)
            .padding(.top, Spacing.s1)
        }
        .refreshable { await onRefresh() }
        .accessibilityIdentifier("gigsBrowseFeed")
        .listKeys(lines: { _ in keyLines }, open: openByKey)
    }

    // MARK: - Keys

    /// A second ↩ still reaches this page while the task's slides in, as a second tap doesn't, and would open it twice.
    private func openByKey(_ key: String) {
        guard !isOpeningByKey, let gigId = key.split(separator: "/", maxSplits: 1).last else { return }
        isOpeningByKey = true
        onOpenGig(String(gigId))
        Task {
            try? await Task.sleep(for: .seconds(1))
            isOpeningByKey = false
        }
    }

    private static let bestMatches = "gigsBrowse.bestMatches"
    private static let urgent = "gigsBrowse.urgent"
    private static let newToday = "gigsBrowse.newToday"
    private static let highPaying = "gigsBrowse.highPaying"
    private static let quickJobs = "gigsBrowse.quickJobs"

    /// The tasks line by line, as the sections show them.
    private var keyLines: [[String]] {
        lines(of: content.bestMatches.map(\.id), in: Self.bestMatches)
            + railLines(of: content.urgentRail.map(\.id), in: Self.urgent)
            + lines(of: content.newToday.map(\.id), in: Self.newToday)
            + railLines(of: content.highPayingRail.map(\.id), in: Self.highPaying)
            + lines(of: content.quickJobs.map(\.id), in: Self.quickJobs)
    }

    private func lines(
        of gigIds: [String],
        in section: String,
        inOneColumn: Int = GigsFeedViewModel.phoneSectionRows
    ) -> [[String]] {
        let shown = GigsSectionLines.shown(of: gigIds.count, across: across, inOneColumn: inOneColumn)
        return gigIds.prefix(shown).map { Self.key(of: $0, in: section) }.inLines(of: across)
    }

    /// A rail's cards: in lines like the others in its grid, one line of them all while it is a strip (the closed Duo).
    private func railLines(of gigIds: [String], in section: String) -> [[String]] {
        guard WideLayout.isBigScreen else { return [gigIds.map { Self.key(of: $0, in: section) }] }
        return lines(of: gigIds, in: section, inOneColumn: gigIds.count)
    }

    /// A task's own in this section: it can stand in two.
    private static func key(of gigId: String, in section: String) -> String {
        "\(section)/\(gigId)"
    }

    // MARK: - Section scaffolding

    private func sectionHeader(_ title: String, onSeeAll: @escaping @MainActor () -> Void) -> some View {
        HStack {
            Text(title.uppercased())
                .font(.system(size: 11, weight: .bold))
                .kerning(1.2)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer()
            Button(action: onSeeAll) {
                HStack(spacing: 3) {
                    Text("See all")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Icon(.chevronRight, size: 12, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                }
                .frame(minHeight: 32)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, Spacing.s1)
    }

    private func verticalSection(
        title: String,
        identifier: String,
        rows: [GigCardContent],
        onSeeAll: @escaping @MainActor () -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionHeader(title, onSeeAll: onSeeAll)
            if WideLayout.mayBeBigScreen {
                GigsSectionGrid(available: rows.count, tells: $across) { shown in
                    gigRows(Array(rows.prefix(shown)), in: identifier, fillsHeight: true)
                }
            } else {
                gigRows(Array(rows.prefix(GigsFeedViewModel.phoneSectionRows)), in: identifier, fillsHeight: false)
            }
        }
        .accessibilityIdentifier(identifier)
    }

    private func gigRows(_ rows: [GigCardContent], in section: String, fillsHeight: Bool) -> some View {
        ForEach(rows) { row in
            let key = Self.key(of: row.id, in: section)
            Button {
                onOpenGig(row.id)
            } label: {
                GigRow(content: row, fillsHeight: fillsHeight)
                    .pointerCardHover(cornerRadius: Radii.xl)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigsRow_\(row.id)")
            .listKeyHighlight(key, cornerRadius: Radii.xl)
            .id(key)
        }
    }

    private func railSection(
        title: String,
        identifier: String,
        cards: [GigRailCardContent],
        onSeeAll: @escaping @MainActor () -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            sectionHeader(title, onSeeAll: onSeeAll)
            if WideLayout.isBigScreen {
                GigsSectionGrid(available: cards.count, inOneColumn: cards.count, tells: $across) { shown in
                    ForEach(cards.prefix(shown)) { railCard($0, in: identifier, fillsColumn: true) }
                }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s2) {
                        ForEach(cards) { railCard($0, in: identifier, fillsColumn: false) }
                    }
                    .padding(.horizontal, Spacing.s1)
                }
            }
        }
        .accessibilityIdentifier(identifier)
    }

    private func railCard(_ card: GigRailCardContent, in section: String, fillsColumn: Bool) -> some View {
        let key = Self.key(of: card.id, in: section)
        return GigRailCard(content: card, fillsColumn: fillsColumn) { onOpenGig(card.id) }
            .listKeyHighlight(key, cornerRadius: 14)
            .id(key)
    }

    // MARK: - Clusters

    private var clusterSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Browse by category".uppercased())
                .font(.system(size: 11, weight: .bold))
                .kerning(1.2)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s1)
            // As many across as fit on a big screen; the phone's two at the accessibility text sizes.
            FoldClearGrid(phone: 2, minimum: 150, spacing: Spacing.s2, alignment: .center) {
                ForEach(content.clusters) { cluster in
                    GigClusterChip(content: cluster) { onSelectCategory(cluster.category) }
                }
            }
        }
        .accessibilityIdentifier("gigsBrowse.clusters")
    }

    private var seeAllFooter: some View {
        Button {
            onSeeAll(.newest)
        } label: {
            Text("See all \(content.totalActive) tasks")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(Theme.Color.primary50)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .padBottomActionWidth()
        .besideFold()
        .accessibilityIdentifier("gigsBrowse.seeAllFooter")
    }
}

/// How many of a section's tasks show: whole lines, one where three or more stand across and two of two. "See all" has
/// the rest.
private enum GigsSectionLines {
    static func shown(of available: Int, across: Int, inOneColumn: Int) -> Int {
        switch across {
        case ...1: min(available, inOneColumn)
        case 2: min(available, 4)
        default: min(available, across)
        }
    }
}

/// A section's cards on a big screen: the same columns in every section, so they stand under each other down the page.
private struct GigsSectionGrid<Content: View>: View {
    /// How many cards the section has.
    let available: Int
    /// How many it shows one under the other: in a narrow window, on the closed Duo, at the accessibility text sizes.
    var inOneColumn = GigsFeedViewModel.phoneSectionRows
    /// Told how many stand across.
    var tells: Binding<Int>?
    /// Told how many to draw.
    @ViewBuilder let content: (Int) -> Content

    @State private var across = 1

    var body: some View {
        FoldClearGrid(phone: 1, minimum: 280, spacing: Spacing.s2, cardsAcross: $across) {
            content(GigsSectionLines.shown(of: available, across: across, inOneColumn: inOneColumn))
        }
        .onChange(of: across) { _, count in tells?.wrappedValue = count }
    }
}

/// Compact ~240pt rail card — category-colored leading tile, 2-line
/// title, price + distance. Mirrors the Tasks-map rail card geometry.
struct GigRailCard: View {
    let content: GigRailCardContent
    /// As wide as its column and as tall as its row in a big screen's grid, instead of a rail's 240 pt.
    var fillsColumn = false
    let onTap: @MainActor () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [content.category.color, content.category.color.opacity(0.8)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                    Icon(taskCategoryGlyph(content.category), size: 22, color: .white)
                    // P1.F follow-up — browse `first_image` thumbnail when
                    // the gig has one; the glyph tile shows while loading
                    // and stays as the no-photo fallback.
                    if let imageUrl = content.imageUrl, let url = URL(string: imageUrl) {
                        CachedAsyncImage(url: url) { image in
                            image.resizable().aspectRatio(contentMode: .fill)
                        } placeholder: {
                            Color.clear
                        }
                        .frame(width: 48, height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
                .frame(width: 48, height: 48)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(content.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    HStack(spacing: Spacing.s2) {
                        Text(content.price)
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(Theme.Color.primaryInk)
                        if let distance = content.distanceLabel {
                            Text("· \(distance)")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                }
            }
            .padding(Spacing.s3)
            .frame(width: fillsColumn ? nil : 240, alignment: .leading)
            .frame(maxWidth: fillsColumn ? .infinity : nil, maxHeight: fillsColumn ? .infinity : nil, alignment: .leading)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .pointerCardHover(cornerRadius: 14)
            .shadow(color: .black.opacity(0.04), radius: 2, x: 0, y: 2)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(content.title), \(content.price)")
        .accessibilityIdentifier("gigsBrowseRail_\(content.id)")
    }
}

/// One "Browse by category" cluster chip — category-tinted dot, label,
/// count, optional "From $X" hint.
struct GigClusterChip: View {
    let content: GigClusterChipContent
    let onTap: @MainActor () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 10) {
                ZStack {
                    Circle().fill(content.category.color.opacity(0.14))
                    Icon(taskCategoryGlyph(content.category), size: 15, color: content.category.color)
                }
                .frame(width: 32, height: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(content.category.label)
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    HStack(spacing: Spacing.s1) {
                        Text("\(content.count) \(content.count == 1 ? "task" : "tasks")")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        if let hint = content.priceHint {
                            Text("· \(hint)")
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(content.category.label), \(content.count) tasks")
        .accessibilityIdentifier("gigsBrowseCluster_\(content.id)")
    }
}

/// Browse-mode loading frame — stacked section skeletons mirroring the
/// loaded geometry (header shimmer + rows / rail tiles).
struct GigsBrowseSkeleton: View {
    /// What the server sends for most sections.
    private static let fullSection = 5

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                skeletonSection(rows: 2)
                railSkeleton
                skeletonSection(rows: 2)
            }
            .padding(.horizontal, GigsFeedMargin.cards)
            .padding(.vertical, Spacing.s3)
        }
        .accessibilityIdentifier("gigsBrowseLoading")
    }

    private func skeletonSection(rows: Int) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: 120, height: 12, cornerRadius: Radii.xs)
            if WideLayout.mayBeBigScreen {
                // The loaded sections' columns and lines.
                GigsSectionGrid(available: WideLayout.isBigScreen ? Self.fullSection : rows) { shown in
                    ForEach(0..<shown, id: \.self) { _ in
                        FeedSkeletonCard()
                    }
                }
            } else {
                ForEach(0..<rows, id: \.self) { _ in
                    FeedSkeletonCard()
                }
            }
        }
    }

    private var railSkeleton: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: 120, height: 12, cornerRadius: Radii.xs)
            if WideLayout.isBigScreen {
                GigsSectionGrid(available: Self.fullSection, inOneColumn: 4) { shown in
                    ForEach(0..<shown, id: \.self) { _ in
                        Shimmer(height: 76, cornerRadius: 14)
                    }
                }
            } else {
                HStack(spacing: Spacing.s2) {
                    Shimmer(width: 240, height: 76, cornerRadius: 14)
                    Shimmer(width: 240, height: 76, cornerRadius: 14)
                }
            }
        }
    }
}
