//
//  DiscoverHubView.swift
//  Pantopus
//
//  A11.3 Discover magazine surface. The map compresses into a compact
//  context strip, while the sheet body stacks three grouped rails:
//  Tasks near you, Marketplace picks, and From your block. On a big screen
//  the map is a pane beside them (`DiscoverMapPane`) and the rails are grids.
//

// swiftlint:disable file_length

import SwiftUI

public struct DiscoverHubView: View {
    @State private var viewModel: DiscoverHubViewModel
    @Environment(\.dismiss) private var dismiss

    public init(viewModel: DiscoverHubViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        DiscoverHubMagazineContentView(
            state: viewModel.magazineState,
            selectedFilter: viewModel.selectedMagazineFilter,
            onBack: { dismiss() },
            onOpenMap: { viewModel.openMap() },
            onSelectFilter: { viewModel.selectMagazineFilter($0) },
            onSelectTask: { viewModel.selectTask($0) },
            onSelectMarketplace: { viewModel.selectMarketplaceItem($0) },
            onSelectPost: { viewModel.selectPost($0) },
            onSeeAllTasks: { viewModel.seeAllTasks() },
            onSeeAllMarketplace: { viewModel.seeAllMarketplace() },
            onSeeAllPosts: { viewModel.seeAllPosts() },
            onRetry: { Task { await viewModel.refreshMagazine() } },
            onNotify: { viewModel.seeAllPosts() }
        )
        .task { await viewModel.loadMagazine() }
        .accessibilityIdentifier("discoverHub")
    }
}

struct DiscoverHubMagazineContentView: View {
    let state: DiscoverHubMagazineState
    let selectedFilter: DiscoverHubMapKind?
    let onBack: () -> Void
    let onOpenMap: () -> Void
    let onSelectFilter: (DiscoverHubMapKind?) -> Void
    let onSelectTask: (String) -> Void
    let onSelectMarketplace: (String) -> Void
    let onSelectPost: (String) -> Void
    let onSeeAllTasks: () -> Void
    let onSeeAllMarketplace: () -> Void
    let onSeeAllPosts: () -> Void
    let onRetry: () -> Void
    let onNotify: () -> Void
    /// The map beside the cards, kept here so folding the Duo or turning it finds it where it was left.
    @State private var mapMemory = DiscoverMapMemory()

    private var mapPins: [DiscoverHubMapPin] {
        if case let .populated(content) = state {
            return content.pins
        }
        return []
    }

    private var mapCluster: DiscoverHubMapCluster? {
        if case let .populated(content) = state {
            return content.cluster
        }
        return nil
    }

    var body: some View {
        GeometryReader { proxy in
            BesidePanes(edge: .trailing, wideShare: 0.4) {
                mapPane(insets: proxy.safeAreaInsets)
            } page: { beside in
                page(beside: beside, insets: proxy.safeAreaInsets)
            }
            .background(Theme.Color.appSurface)
            .ignoresSafeArea(edges: .bottom)
        }
    }

    /// A big screen's map, with the "Expand map" a phone has over its strip.
    private func mapPane(insets: EdgeInsets) -> some View {
        DiscoverMapPane(
            insets: insets,
            memory: mapMemory,
            postsOnly: selectedFilter == .post,
            onPin: openPin,
            onOpenMap: onOpenMap
        )
        .overlay(alignment: .bottom) {
            expandMapButton
                .padding(.trailing, Spacing.s3)
                .padding(.bottom, insets.bottom + Spacing.s3)
        }
    }

    /// A pin's own page; a Home's has none to open, and the map itself says where it is.
    private func openPin(_ entity: ExploreEntity) {
        switch entity.kind {
        case .task: onSelectTask(entity.id)
        case .item: onSelectMarketplace(entity.id)
        case .post: onSelectPost(entity.id)
        case .spot: onOpenMap()
        case .home: break
        }
    }

    /// What "Pulse" says with no posts to show. Beside a map that has an area there is none to choose; while that map is
    /// looking for its area or its posts, or couldn't read them, the map says so itself.
    private func noPosts(beside: Bool) -> String? {
        let map = beside ? mapMemory.map : nil
        guard let map, !map.hasNoArea else { return "Choose an area in Pulse to browse local posts." }
        guard map.viewingCenter != nil, !map.isCheckingPosts, map.postsFailureMessage == nil else { return nil }
        return "No posts here yet. Choose another area in Pulse to browse more."
    }

    /// The cards: under the map strip on a phone, alone where the map is beside them. One view either way, so folding the
    /// Duo keeps what they are scrolled to.
    private func page(beside: Bool, insets: EdgeInsets) -> some View {
        ZStack(alignment: .top) {
            Theme.Color.appSurface
                .ignoresSafeArea()
            if !beside {
                DiscoverCompactMapPreview(
                    pins: mapPins,
                    cluster: mapCluster,
                    onOpenMap: onOpenMap
                )
                .frame(height: Self.mapHeight)
                .accessibilityIdentifier("discoverHubMapPreview")
                topPill
                    .padding(.horizontal, Spacing.s3)
                    // On an iPad the pill runs the window's width, Back in its top-left corner.
                    .topBarSpansWindow()
                    .padding(.top, max(insets.top, Spacing.s2))
                expandMapButton
                    .padding(.trailing, Spacing.s3)
                    .padding(.top, Self.mapHeight - Spacing.s10)
            }
            // A phone's cards end at the screen's edge, as before; a big screen's end over the tab bar.
            magazineSheet(beside: beside, bottomRoom: WideLayout.isBigScreen ? insets.bottom : 0)
                .padding(.top, beside ? 0 : Self.sheetTopOffset)
        }
    }

    /// The bar over a phone's map strip.
    private var topPill: some View {
        topBar
            .background(Theme.Color.appSurface.opacity(0.96))
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .clipShape(Capsule())
            .shadow(color: .black.opacity(0.10), radius: 8, x: 0, y: 4)
            .accessibilityIdentifier("discoverHubTopPill")
    }

    private var topBar: some View {
        HStack(spacing: Spacing.s0) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("discoverHubBack")

            Spacer(minLength: Spacing.s2)
            Text("Discover")
                .pantopusTextStyle(.small)
                .fontWeight(.bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)

            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s1)
        .frame(height: 52)
    }

    private var expandMapButton: some View {
        HStack {
            Spacer()
            Button(action: onOpenMap) {
                HStack(spacing: Spacing.s1) {
                    Icon(.map, size: 13, strokeWidth: 2.2, color: Theme.Color.appText)
                    Text("Expand map")
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface.opacity(0.96))
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .clipShape(Capsule())
                .shadow(color: .black.opacity(0.10), radius: 6, x: 0, y: 3)
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Expand map")
            .accessibilityIdentifier("discoverHubExpandMap")
        }
    }

    /// A sheet over the map strip, or beside the map the page itself.
    private func magazineSheet(beside: Bool, bottomRoom: CGFloat) -> some View {
        VStack(spacing: Spacing.s0) {
            if beside {
                // Back and the title over the cards: the map beside them has only its own.
                topBar
            } else {
                Capsule()
                    .fill(Theme.Color.appBorderStrong)
                    .frame(width: 40, height: 4)
                    .padding(.top, Spacing.s2)
                    .padding(.bottom, Spacing.s1)
                    .accessibilityHidden(true)
            }
            DiscoverEntityChipRow(
                selectedFilter: selectedFilter,
                onSelect: onSelectFilter
            )
            sheetBody(beside: beside, bottomRoom: bottomRoom)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: beside ? 0 : Radii.xl2, style: .continuous))
        .shadow(color: .black.opacity(beside ? 0 : 0.12), radius: 12, x: 0, y: -8)
        .accessibilityIdentifier("discoverHubSheet")
    }

    @ViewBuilder
    private func sheetBody(beside: Bool, bottomRoom: CGFloat) -> some View {
        switch state {
        case .loading:
            DiscoverHubLoadingBody(bottomRoom: bottomRoom)
        case .empty:
            DiscoverHubEmptyBody(bottomRoom: bottomRoom, onNotify: onNotify)
        case let .populated(content):
            DiscoverHubRailsBody(
                content: content,
                mapPosts: beside ? mapMemory.nearestPosts : [],
                noPosts: noPosts(beside: beside),
                selectedFilter: selectedFilter,
                bottomRoom: bottomRoom,
                onSelectTask: onSelectTask,
                onSelectMarketplace: onSelectMarketplace,
                onSelectPost: onSelectPost,
                onSeeAllTasks: onSeeAllTasks,
                onSeeAllMarketplace: onSeeAllMarketplace,
                onSeeAllPosts: onSeeAllPosts
            )
        case let .error(message):
            DiscoverHubErrorBody(message: message, onRetry: onRetry)
        }
    }

    private static let mapHeight: CGFloat = 190
    private static let sheetTopOffset: CGFloat = 172
}

// MARK: - Compact map

struct DiscoverCompactMapPreview: View {
    let pins: [DiscoverHubMapPin]
    let cluster: DiscoverHubMapCluster?
    let onOpenMap: () -> Void

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Theme.Color.appSurfaceSunken
                mapBlobs(size: geo.size)
                mapRoads(size: geo.size)
                ForEach(pins) { pin in
                    DiscoverMiniPin(pin: pin)
                        .position(x: geo.size.width * pin.x, y: geo.size.height * pin.y)
                }
                if let cluster, cluster.count >= 1 {
                    DiscoverMapClusterView(cluster: cluster)
                        .position(x: geo.size.width * cluster.x, y: geo.size.height * cluster.y)
                }
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: 0)
            .onTapGesture(perform: onOpenMap)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Open Explore Map")
            .accessibilityAddTraits(.isButton)
        }
        .clipped()
    }

    /// The parks and the water: a phone's strip as it was, a tall pane's (a big screen) larger and spread over it.
    private func mapBlobs(size: CGSize) -> some View {
        let isTall = size.height > 300
        let scale: CGFloat = isTall ? 1.8 : 1
        let spread: CGFloat = isTall ? size.height / 260 : 1
        return ZStack {
            Ellipse()
                .fill(Theme.Color.homeBg)
                .frame(width: 132 * scale, height: 88 * scale)
                .offset(x: -140, y: -28 * spread)
            Ellipse()
                .fill(Theme.Color.homeBg)
                .frame(width: 86 * scale, height: 60 * scale)
                .offset(x: 118, y: 58 * spread)
            Ellipse()
                .fill(Theme.Color.primary100)
                .frame(width: 158 * scale, height: 120 * scale)
                .offset(x: 160, y: -82 * spread)
        }
        .accessibilityHidden(true)
    }

    private func mapRoads(size: CGSize) -> some View {
        ZStack {
            road { path in
                path.move(to: CGPoint(x: 0, y: size.height * 0.32))
                path.addCurve(
                    to: CGPoint(x: size.width, y: size.height * 0.42),
                    control1: CGPoint(x: size.width * 0.28, y: size.height * 0.24),
                    control2: CGPoint(x: size.width * 0.60, y: size.height * 0.44)
                )
            }
            road(lineWidth: 4) { path in
                path.move(to: CGPoint(x: 0, y: size.height * 0.76))
                path.addCurve(
                    to: CGPoint(x: size.width, y: size.height * 0.84),
                    control1: CGPoint(x: size.width * 0.26, y: size.height * 0.88),
                    control2: CGPoint(x: size.width * 0.58, y: size.height * 0.72)
                )
            }
            road(lineWidth: 4) { path in
                path.move(to: CGPoint(x: size.width * 0.22, y: 0))
                path.addCurve(
                    to: CGPoint(x: size.width * 0.24, y: size.height),
                    control1: CGPoint(x: size.width * 0.26, y: size.height * 0.28),
                    control2: CGPoint(x: size.width * 0.16, y: size.height * 0.64)
                )
            }
            road { path in
                path.move(to: CGPoint(x: size.width * 0.50, y: 0))
                path.addCurve(
                    to: CGPoint(x: size.width * 0.50, y: size.height),
                    control1: CGPoint(x: size.width * 0.56, y: size.height * 0.32),
                    control2: CGPoint(x: size.width * 0.46, y: size.height * 0.58)
                )
            }
            road(lineWidth: 4) { path in
                path.move(to: CGPoint(x: size.width * 0.78, y: 0))
                path.addCurve(
                    to: CGPoint(x: size.width * 0.74, y: size.height),
                    control1: CGPoint(x: size.width * 0.72, y: size.height * 0.34),
                    control2: CGPoint(x: size.width * 0.84, y: size.height * 0.62)
                )
            }
        }
        .accessibilityHidden(true)
    }

    private func road(
        lineWidth: CGFloat = 6,
        build: @escaping (inout Path) -> Void
    ) -> some View {
        Path { path in build(&path) }
            .stroke(Theme.Color.appSurface, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
            .opacity(0.75)
    }
}

private struct DiscoverMiniPin: View {
    let pin: DiscoverHubMapPin
    @State private var pulse = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if pin.pulses && !reduceMotion {
                RoundedRectangle(cornerRadius: pin.kind == .item ? Radii.md : Radii.pill, style: .continuous)
                    .fill(pin.kind.color.opacity(0.25))
                    .frame(width: 42, height: 42)
                    .scaleEffect(pulse ? 1.25 : 0.70)
                    .opacity(pulse ? 0 : 1)
                    .animation(.easeOut(duration: 1.6).repeatForever(autoreverses: false), value: pulse)
            }
            RoundedRectangle(cornerRadius: pin.kind == .item ? Radii.sm : Radii.pill, style: .continuous)
                .fill(pin.kind.color)
                .frame(width: 24, height: 24)
                .overlay(
                    RoundedRectangle(
                        cornerRadius: pin.kind == .item ? Radii.sm : Radii.pill,
                        style: .continuous
                    )
                    .stroke(Theme.Color.appSurface, lineWidth: 2)
                )
                .shadow(color: .black.opacity(0.22), radius: 4, x: 0, y: 2)
            Icon(pin.kind.icon, size: 11, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
        }
        .accessibilityHidden(true)
        .onAppear {
            if pin.pulses {
                pulse = true
            }
        }
    }
}

private struct DiscoverMapClusterView: View {
    let cluster: DiscoverHubMapCluster

    var body: some View {
        Text("\(cluster.count)")
            .pantopusTextStyle(.caption)
            .fontWeight(.bold)
            .foregroundStyle(Theme.Color.appTextInverse)
            .frame(width: 34, height: 34)
            .background(Theme.Color.primarySolid)
            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 3))
            .clipShape(Circle())
            .shadow(color: .black.opacity(0.24), radius: 5, x: 0, y: 3)
            .accessibilityHidden(true)
    }
}

// MARK: - Chips

private struct DiscoverEntityChipRow: View {
    let selectedFilter: DiscoverHubMapKind?
    let onSelect: (DiscoverHubMapKind?) -> Void

    private var chips: [DiscoverEntityChip] {
        [DiscoverEntityChip(id: "all", label: "All", kind: nil)] +
            [DiscoverHubMapKind.task, .item, .post].map {
                DiscoverEntityChip(id: $0.rawValue, label: $0.pluralLabel, kind: $0)
            }
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(chips, id: \.id) { chip in
                    let active = chip.kind == selectedFilter
                    Button {
                        onSelect(chip.kind)
                    } label: {
                        HStack(spacing: Spacing.s1) {
                            if let kind = chip.kind {
                                RoundedRectangle(
                                    cornerRadius: kind == .item ? Radii.xs : Radii.pill,
                                    style: .continuous
                                )
                                .fill(active ? Theme.Color.appTextInverse : kind.color)
                                .frame(width: 7, height: 7)
                            }
                            Text(chip.label)
                                .pantopusTextStyle(.caption)
                                .fontWeight(.semibold)
                                .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .frame(height: 28)
                        .background {
                            // The picked filter stays dark under its white words in dark mode too (appText is near
                            // white there).
                            if active {
                                Theme.Color.appText.environment(\.colorScheme, .light)
                            } else {
                                Theme.Color.appSurface
                            }
                        }
                        .overlay(Capsule().stroke(active ? .clear : Theme.Color.appBorder, lineWidth: 1))
                        .clipShape(Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .frame(minHeight: 44)
                    .accessibilityLabel(chip.kind == nil ? "Show all discovery" : "Show \(chip.label)")
                    .accessibilityIdentifier("discoverHubChip_\(chip.id)")
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
        .padding(.vertical, Spacing.s1)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(height: 1)
        }
        .accessibilityIdentifier("discoverHubChips")
    }
}

private struct DiscoverEntityChip: Identifiable {
    let id: String
    let label: String
    let kind: DiscoverHubMapKind?
}

// MARK: - Rail body

private struct DiscoverHubRailsBody: View {
    let content: DiscoverHubMagazineContent
    /// The nearest posts on the map beside the cards; none where there is no map.
    let mapPosts: [ExploreEntity]
    /// Said where there are no posts at all; nil while the map beside the cards is still looking.
    let noPosts: String?
    let selectedFilter: DiscoverHubMapKind?
    let bottomRoom: CGFloat
    let onSelectTask: (String) -> Void
    let onSelectMarketplace: (String) -> Void
    let onSelectPost: (String) -> Void
    let onSeeAllTasks: () -> Void
    let onSeeAllMarketplace: () -> Void
    let onSeeAllPosts: () -> Void

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: Spacing.s0) {
                if selectedFilter == nil || selectedFilter == .task {
                    DiscoverRailSectionHeader(
                        icon: .hammer,
                        color: DiscoverHubMapKind.task.color,
                        title: "Latest tasks",
                        subcopy: "Open tasks",
                        onSeeAll: onSeeAllTasks,
                        identifier: "discoverHubTasksSeeAll"
                    )
                    DiscoverRail(items: content.tasks, cardWidth: 208) { item in
                        DiscoverTaskRailCard(item: item) {
                            onSelectTask(item.id)
                        }
                    }
                    .accessibilityIdentifier("discoverHubTasksRail")

                    if content.tasks.isEmpty {
                        Text("No tasks to show yet.")
                            .font(.subheadline)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.vertical, Spacing.s3)
                    }
                }
                if selectedFilter == nil || selectedFilter == .item {
                    DiscoverRailSectionHeader(
                        icon: .tag,
                        color: DiscoverHubMapKind.item.color,
                        title: "Marketplace picks",
                        subcopy: "Recent listings",
                        onSeeAll: onSeeAllMarketplace,
                        identifier: "discoverHubMarketplaceSeeAll"
                    )
                    DiscoverRail(items: content.marketplace, cardWidth: 148) { item in
                        DiscoverMarketplaceRailCard(item: item) {
                            onSelectMarketplace(item.id)
                        }
                    }
                    .accessibilityIdentifier("discoverHubMarketplaceRail")

                    if content.marketplace.isEmpty {
                        Text("No listings to show yet.")
                            .font(.subheadline)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.vertical, Spacing.s3)
                    }
                }
                if selectedFilter == nil || selectedFilter == .post {
                    DiscoverRailSectionHeader(
                        icon: .messageCircle,
                        color: DiscoverHubMapKind.post.color,
                        title: "Pulse",
                        subcopy: "Browse local posts",
                        onSeeAll: onSeeAllPosts,
                        identifier: "discoverHubPostsSeeAll"
                    )
                    DiscoverRail(items: content.posts, cardWidth: 264, bottomPadding: Spacing.s4) { item in
                        DiscoverPostRailCard(item: item) {
                            onSelectPost(item.id)
                        }
                    }
                    .accessibilityIdentifier("discoverHubPostsRail")
                    if content.posts.isEmpty, !mapPosts.isEmpty {
                        DiscoverRail(items: mapPosts, cardWidth: 264, bottomPadding: Spacing.s4) { post in
                            DiscoverMapPostCard(post: post) {
                                onSelectPost(post.id)
                            }
                        }
                        .accessibilityIdentifier("discoverHubMapPosts")
                    } else if content.posts.isEmpty, let noPosts {
                        Text(noPosts)
                            .font(.subheadline)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.vertical, Spacing.s3)
                    }
                }
            }
            .padding(.bottom, bottomRoom)
        }
        .accessibilityIdentifier("discoverHubRails")
    }
}

private extension EnvironmentValues {
    /// The cards are in a grid, whose columns give them their width.
    @Entry var discoverCardsFillColumns = false
}

/// A rail card's width: its own in a sideways scroller, its column's in a grid.
private struct DiscoverCardWidth: ViewModifier {
    let width: CGFloat
    let alignment: Alignment
    @Environment(\.discoverCardsFillColumns) private var fills

    func body(content: Content) -> some View {
        if fills {
            // As tall as the tallest in its row.
            content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
        } else {
            content.frame(width: width, alignment: alignment)
        }
    }
}

/// A rail of cards: a phone's sideways scroller, or on a big screen every card in a grid across the width, as many as
/// fit at their own size, a little wider to fill it. Where their side is narrow (an iPad mini upright), listings stand two
/// across and a task is a row of its own.
private struct DiscoverRail<Items: RandomAccessCollection, Card: View>: View where Items.Element: Identifiable {
    let items: Items
    let cardWidth: CGFloat
    var bottomPadding: CGFloat = 0
    @ViewBuilder let card: (Items.Element) -> Card
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0

    /// How many cards go across; nil keeps the sideways scroller: on a phone, in an iPad window narrower than one, and at
    /// the accessibility text sizes.
    private var across: Int? {
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize, width >= 360 else { return nil }
        let room = width - Spacing.s4 * 2
        let fit = Int((room + Spacing.s3) / (cardWidth + Spacing.s3))
        // Two across a few points under their own width, unless the text is large. Narrower than that, a task's price and
        // kind would break inside a word: one across.
        let pair = (room - Spacing.s3) / 2
        return max(fit, pair >= cardWidth - Spacing.s1 && typeSize < .xxLarge ? 2 : 1)
    }

    var body: some View {
        Group {
            if let across {
                LazyVGrid(
                    columns: Array(repeating: GridItem(.flexible(), spacing: Spacing.s3, alignment: .top), count: across),
                    alignment: .leading,
                    spacing: Spacing.s3
                ) {
                    ForEach(items) { card($0) }
                }
                .environment(\.discoverCardsFillColumns, true)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s1)
                .padding(.bottom, bottomPadding)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s3) {
                        ForEach(items) { card($0) }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s1)
                    .padding(.bottom, bottomPadding)
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}

private struct DiscoverRailSectionHeader: View {
    let icon: PantopusIcon
    let color: Color
    let title: String
    let subcopy: String
    let onSeeAll: () -> Void
    let identifier: String

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s2) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(color.opacity(0.12))
                Icon(icon, size: 13, strokeWidth: 2.4, color: color)
            }
            .frame(width: 24, height: 24)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .pantopusTextStyle(.small)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Color.appText)
                Text(subcopy)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Button(action: onSeeAll) {
                HStack(spacing: Spacing.s1) {
                    Text("See all")
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                    Icon(.chevronRight, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                }
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 44)
                .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier)
            .accessibilityLabel("See all \(title)")
        }
        .padding(.top, Spacing.s4)
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s1)
    }
}

private struct DiscoverTaskRailCard: View {
    let item: DiscoverHubTaskCard
    let onTap: () -> Void
    @Environment(\.discoverCardsFillColumns) private var inGrid

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .fill(DiscoverHubMapKind.task.color)
                    Icon(.hammer, size: 20, color: Theme.Color.appTextInverse)
                }
                .frame(width: 42, height: 42)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(item.title)
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        // In a grid the card can be narrower than a phone's: the same words in one more line.
                        .lineLimit(inGrid ? 3 : 2)
                        .multilineTextAlignment(.leading)
                    HStack(spacing: Spacing.s1) {
                        Text(item.price)
                            .pantopusTextStyle(.caption)
                            .fontWeight(.bold)
                            .foregroundStyle(Theme.Color.primaryInk)
                        Text("- \(item.distance)")
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s3)
            .modifier(DiscoverCardWidth(width: 208, alignment: .leading))
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .shadow(color: .black.opacity(0.04), radius: 2, x: 0, y: 2)
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(item.title), \(item.price), \(item.distance), \(item.bids)")
        .accessibilityIdentifier("discoverHubTaskCard_\(item.id)")
    }
}

private struct DiscoverMarketplaceRailCard: View {
    let item: DiscoverHubMarketplaceCard
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                ZStack(alignment: .topLeading) {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .fill(DiscoverHubMapKind.item.softColor)
                    Icon(item.icon, size: 32, strokeWidth: 1.7, color: DiscoverHubMapKind.item.color)
                    Text("Item", style: .overline)
                        .foregroundStyle(DiscoverHubMapKind.item.color)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 2)
                        .background(Theme.Color.appSurface)
                        .overlay(Capsule().stroke(DiscoverHubMapKind.item.color.opacity(0.22), lineWidth: 1))
                        .clipShape(Capsule())
                        .padding(Spacing.s2)
                }
                .frame(height: 104)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(item.title)
                        .pantopusTextStyle(.caption)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .frame(height: 34, alignment: .topLeading)
                    HStack {
                        Text(item.price)
                            .pantopusTextStyle(.caption)
                            .fontWeight(.bold)
                            .foregroundStyle(Theme.Color.primaryInk)
                        Spacer(minLength: Spacing.s2)
                        Text(item.distance)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .padding(Spacing.s2)
            }
            .modifier(DiscoverCardWidth(width: 148, alignment: .top))
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .shadow(color: .black.opacity(0.04), radius: 2, x: 0, y: 2)
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(item.title), \(item.price), \(item.distance)")
        .accessibilityIdentifier("discoverHubMarketplaceCard_\(item.id)")
    }
}

private struct DiscoverPostRailCard: View {
    let item: DiscoverHubPostCard
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s2) {
                    Text(item.intent, style: .overline)
                        .foregroundStyle(intentColor)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 2)
                        .background(intentBackground)
                        .clipShape(Capsule())
                    Text(item.author)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(item.title)
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Text(item.body)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                HStack(spacing: Spacing.s1) {
                    Icon(.messageSquare, size: 11, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                    Text("\(item.replies) replies")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .modifier(DiscoverCardWidth(width: 264, alignment: .topLeading))
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .shadow(color: .black.opacity(0.04), radius: 2, x: 0, y: 2)
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(item.intent), \(item.title), by \(item.author), \(item.replies) replies")
        .accessibilityIdentifier("discoverHubPostCard_\(item.id)")
    }

    private var intentColor: Color {
        item.intent == "Recommend" ? Theme.Color.home : Theme.Color.primary700
    }

    private var intentBackground: Color {
        item.intent == "Recommend" ? Theme.Color.homeBg : Theme.Color.primary50
    }
}

/// One of the nearest posts on the map beside the cards.
private struct DiscoverMapPostCard: View {
    let post: ExploreEntity
    let onTap: () -> Void

    /// A post without a title brings all its words.
    private var title: String {
        String(post.title.prefix(160))
    }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(title)
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Text("\(post.metaLead) · \(post.distanceLabel)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .padding(Spacing.s3)
            .modifier(DiscoverCardWidth(width: 264, alignment: .topLeading))
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .shadow(color: .black.opacity(0.04), radius: 2, x: 0, y: 2)
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("discoverHubMapPost_\(post.id)")
    }
}

// MARK: - Loading / empty / error

/// The rails while they load, as they will lie: sideways on a phone; on a big screen a rail's five cards in a grid, and no
/// blanks for Pulse, which answers with a sentence or the map's posts.
private struct DiscoverHubLoadingBody: View {
    let bottomRoom: CGFloat

    private struct Blank: Identifiable {
        let id: Int
    }

    var body: some View {
        let isBig = WideLayout.isBigScreen
        // On a phone the third card already runs off the screen.
        let blanks = (0..<(isBig ? 5 : 3)).map(Blank.init)
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: Spacing.s0) {
                ForEach(0..<(isBig ? 2 : 3), id: \.self) { index in
                    DiscoverSkeletonHeader(titleWidth: index == 1 ? 164 : 142)
                    DiscoverRail(items: blanks, cardWidth: index == 1 ? 148 : 208) { _ in
                        DiscoverRailSkeletonCard(height: index == 1 ? 164 : 72)
                    }
                }
            }
            .padding(.bottom, Spacing.s4 + bottomRoom)
        }
        .accessibilityLabel("Loading discovery")
        .accessibilityIdentifier("discoverHubLoading")
    }
}

private struct DiscoverHubEmptyBody: View {
    let bottomRoom: CGFloat
    let onNotify: () -> Void

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: Spacing.s0) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .fill(Theme.Color.primary50)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                                .stroke(Theme.Color.primary100, lineWidth: 1)
                        )
                    Icon(.sparkles, size: 22, strokeWidth: 1.9, color: Theme.Color.primaryInk)
                }
                .frame(width: 52, height: 52)
                .padding(.top, Spacing.s4)
                .padding(.bottom, Spacing.s3)
                .accessibilityHidden(true)

                Text("Nothing to discover yet")
                    .pantopusTextStyle(.small)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.bottom, Spacing.s1)
                Text("No tasks or listings to show yet. You can still browse local posts in Pulse.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 264)
                    .padding(.bottom, Spacing.s3)

                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(DiscoverHubSampleData.emptySkeletonRailTitles, id: \.self) { title in
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            Text(title, style: .overline)
                                .foregroundStyle(Theme.Color.appTextMuted)
                            HStack(spacing: Spacing.s2) {
                                ForEach(0..<3, id: \.self) { _ in
                                    DiscoverDiagonalSkeleton()
                                }
                            }
                        }
                    }
                }
                .frame(maxWidth: 280)
                .padding(.bottom, Spacing.s4)

                Button(action: onNotify) {
                    HStack(spacing: Spacing.s2) {
                        Icon(.messageCircle, size: 13, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
                        Text("Browse Pulse")
                            .pantopusTextStyle(.caption)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appTextStrong)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(Theme.Color.appSurface)
                    .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("discoverHubBrowsePulse")
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Spacing.s6)
            .padding(.bottom, Spacing.s5 + bottomRoom)
        }
        .accessibilityIdentifier("discoverHubEmpty")
    }
}

private struct DiscoverHubErrorBody: View {
    let message: String
    let onRetry: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.alertCircle, size: 28, color: Theme.Color.error)
            Text(message)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button(action: onRetry) {
                Text("Try again")
                    .pantopusTextStyle(.small)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s5)
                    .frame(minHeight: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("discoverHubRetry")
        }
        .padding(.horizontal, Spacing.s6)
        .padding(.top, Spacing.s8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .accessibilityIdentifier("discoverHubError")
    }
}

private struct DiscoverSkeletonHeader: View {
    let titleWidth: CGFloat

    var body: some View {
        HStack(spacing: Spacing.s2) {
            RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .frame(width: 24, height: 24)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(Theme.Color.appSurfaceSunken)
                    .frame(width: titleWidth, height: 14)
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(Theme.Color.appSurfaceSunken)
                    .frame(width: 128, height: 10)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.top, Spacing.s4)
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s1)
        .redacted(reason: .placeholder)
    }
}

private struct DiscoverRailSkeletonCard: View {
    let height: CGFloat

    var body: some View {
        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            .fill(Theme.Color.appSurface)
            .modifier(DiscoverCardWidth(width: height > 100 ? 148 : 208, alignment: .center))
            .frame(height: height)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .overlay {
                if height > 100 {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .fill(Theme.Color.appSurfaceSunken)
                            .frame(height: 92)
                        RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                            .fill(Theme.Color.appSurfaceSunken)
                            .frame(width: 104, height: 12)
                        RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                            .fill(Theme.Color.appSurfaceSunken)
                            .frame(width: 72, height: 10)
                    }
                    .padding(Spacing.s3)
                } else {
                    HStack(spacing: Spacing.s3) {
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .fill(Theme.Color.appSurfaceSunken)
                            .frame(width: 42, height: 42)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                                .fill(Theme.Color.appSurfaceSunken)
                                .frame(width: 112, height: 12)
                            RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                                .fill(Theme.Color.appSurfaceSunken)
                                .frame(width: 78, height: 10)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                    .padding(Spacing.s3)
                }
            }
            .redacted(reason: .placeholder)
            .accessibilityHidden(true)
    }
}

private struct DiscoverDiagonalSkeleton: View {
    var body: some View {
        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
            .fill(Theme.Color.appSurfaceSunken)
            .frame(maxWidth: .infinity, minHeight: 44)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
            )
            .accessibilityHidden(true)
    }
}

#Preview("Populated") {
    DiscoverHubView(viewModel: DiscoverHubViewModel(magazineScenario: .populated))
}

#Preview("Empty") {
    DiscoverHubView(viewModel: DiscoverHubViewModel(magazineScenario: .empty))
}
