//
//  MarketplaceView.swift
//  Pantopus
//
//  T2.5 Marketplace. Bespoke 2-column image grid with search, 5
//  category chips, gradient-placeholder listing cards, and a
//  business-violet FAB.
//
//  On an iPad and the open iPhone Duo the listings take the window's width,
//  as many across as fit and on each side of the Duo's fold, with the search
//  and the chips in one row over them.
//

import SwiftUI

public struct MarketplaceView: View {
    @State private var viewModel: MarketplaceViewModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @FocusState private var searchFocused: Bool
    /// The room the search and the chips are offered, and the Duo's fold where it runs down them.
    @State private var barsWidth: CGFloat = 0
    @State private var hinge: PlaceHinge?
    /// How many of the cards lie side by side, for the arrow keys.
    @State private var cardsAcross = 2
    private let onOpenListing: @MainActor (String) -> Void
    private let onCompose: @MainActor () -> Void
    private let onBack: (@MainActor () -> Void)?

    init(
        viewModel: MarketplaceViewModel = MarketplaceViewModel(),
        onOpenListing: @escaping @MainActor (String) -> Void = { _ in },
        onCompose: @escaping @MainActor () -> Void = {},
        onBack: (@MainActor () -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpenListing = onOpenListing
        self.onCompose = onCompose
        self.onBack = onBack
    }

    /// Cold first load — per the A08 loading frame, the search bar and
    /// chip row shimmer alongside the grid. Later loads (chip taps,
    /// search) keep the chrome live and only the grid skeletons.
    private var isInitialLoading: Bool {
        if case .loading = viewModel.state { return !viewModel.hasLoadedOnce }
        return false
    }

    public var body: some View {
        ZStack(alignment: .bottomTrailing) {
            VStack(spacing: Spacing.s0) {
                topBar
                bars
                if !isInitialLoading, let search = viewModel.search, let area = viewModel.area {
                    SaveSearchRow(search: search, area: area, radiusMiles: viewModel.radiusMiles, searches: viewModel.savedSearches)
                }
                content
            }
            .background(Theme.Color.appBg)
            composeFAB
                .padding(.trailing, Spacing.s4)
                .padding(.bottom, Spacing.s10)
        }
        .overlay(alignment: .bottom) { toastOverlay }
        // The listings take the window's width, not the reading column's.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .onAppear {
            // Re-fires when a pushed screen (wizard, listing detail)
            // pops back — refresh so a just-posted listing appears.
            Task { await viewModel.refreshOnReturn() }
        }
        .accessibilityIdentifier("marketplace")
        .offersKeys(
            search: isInitialLoading ? nil : AppCommandAction(title: "Search Marketplace") { searchFocused = true },
            create: AppCommandAction(title: "Snap & Sell") { onCompose() }
        )
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack {
            if let onBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("marketplaceBackButton")
            }
            Text("Marketplace")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s1)
        // On an iPad the bar runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }

    // MARK: - Search

    /// The search and the chips stand beside each other.
    private var barsInRow: Bool {
        FoldClearRowRoom.fits(width: barsWidth, dynamicTypeSize: dynamicTypeSize)
    }

    private var bars: some View {
        Group {
            if isInitialLoading {
                MarketplaceChromeSkeleton(inRow: barsInRow, hinge: hinge)
            } else {
                FoldClearRow(inRow: barsInRow, hinge: hinge, widestLeading: FoldClearRowRoom.widestSearch) {
                    searchBar
                } trailing: {
                    categoryChipRow
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barsWidth = $0 }
        .readsPlaceHinge($hinge)
    }

    private var searchBar: some View {
        HStack(spacing: 10) {
            Icon(.search, size: 17, color: Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField("Search goods, rentals, free…", text: $viewModel.searchText)
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(Theme.Color.appText)
                .focused($searchFocused)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { Task { await viewModel.submitSearch() } }
            if !viewModel.searchText.isEmpty {
                Button {
                    viewModel.searchText = ""
                    Task { await viewModel.submitSearch() }
                } label: {
                    Icon(.x, size: 14, color: Theme.Color.appTextSecondary)
                        .pointerHighlight(outset: Spacing.s2)
                        .hitArea(horizontal: 8, vertical: 8)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .typesInFieldOnTap($searchFocused)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        // Level with the chips beside it.
        .padding(.top, barsInRow ? Spacing.s0 : Spacing.s2)
        .accessibilityIdentifier("marketplaceSearchBar")
    }

    // MARK: - Category chip row

    private var categoryChipRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                extrasChip
                ForEach(MarketplaceCategory.allCases, id: \.self) { category in
                    let active = category == viewModel.activeCategory
                    Button {
                        Task { await viewModel.selectCategory(category) }
                    } label: {
                        Text(category.label)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                            .padding(.horizontal, 14)
                            .frame(height: 28)
                            .background(active ? Theme.Color.primarySolid : Theme.Color.appSurface)
                            .overlay(
                                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                                    .stroke(active ? .clear : Theme.Color.appBorder, lineWidth: 1)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(category.label)
                    .accessibilityAddTraits(active ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("marketplaceChip_\(category.rawValue)")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
        .accessibilityIdentifier("marketplaceChipRow")
    }

    // MARK: - Compose FAB

    private var composeFAB: some View {
        Button(action: onCompose) {
            Icon(.camera, size: 22, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                .frame(width: 52, height: 52)
                .background(Theme.Color.businessSolid)
                .clipShape(Circle())
                .shadow(color: Theme.Color.business.opacity(0.36), radius: 12, x: 0, y: 8)
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Snap & sell")
        .accessibilityIdentifier("marketplaceComposeFAB")
    }

    // MARK: - Content frames

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading: loadingFrame
        case let .empty(empty): emptyFrame(empty)
        case let .loaded(rows): populatedFrame(rows)
        case let .error(message): errorFrame(message: message)
        }
    }

    private var loadingFrame: some View {
        ScrollView {
            FoldClearGrid(phone: 2, minimum: Self.narrowestCard, spacing: 10, alignment: .center) {
                ForEach(0..<(WideLayout.isBigScreen ? 12 : 6), id: \.self) { _ in
                    ListingSkeletonCard(photoHeight: photoHeight)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s1)
        }
        .accessibilityIdentifier("marketplaceLoading")
    }

    private func emptyFrame(_ empty: MarketplaceEmpty) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.shoppingBag, size: 32, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text("Nothing for sale nearby yet")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
            Text("Be the first to post. Tap the camera to snap and sell.")
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            Button(action: onCompose) {
                HStack(spacing: Spacing.s2) {
                    Icon(.camera, size: 15, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    Text("Snap & sell")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, 22)
                .frame(height: 44)
                .background(Theme.Color.primarySolid)
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("marketplaceEmptySnap")
            radiusHint(empty.radiusMiles)
                .padding(.top, Spacing.s4)
            Spacer()
        }
        .padding(Spacing.s5)
        .centeredClearOfFold()
        .accessibilityIdentifier("marketplaceEmpty")
    }

    private func radiusHint(_ miles: Double) -> some View {
        MarketplaceRadiusHint(miles: miles, canWiden: viewModel.canWidenRadius) {
            Task { await viewModel.widenRadius() }
        }
    }

    private func populatedFrame(_ rows: [MarketplaceCardContent]) -> some View {
        ScrollView {
            FoldClearGrid(phone: 2, minimum: Self.narrowestCard, spacing: 10, alignment: .center, cardsAcross: $cardsAcross) {
                ForEach(rows) { row in
                    Button {
                        onOpenListing(row.id)
                    } label: {
                        ListingCard(content: row, photoHeight: photoHeight)
                            .pointerCardHover(cornerRadius: 14)
                    }
                    .buttonStyle(.plain)
                    .listKeyHighlight(row.id, cornerRadius: 14)
                    .accessibilityIdentifier("marketplaceCard_\(row.id)")
                    .onAppear {
                        Task { await viewModel.loadMoreIfNeeded(currentId: row.id) }
                    }
                }
                if viewModel.isLoadingMore {
                    ListingSkeletonCard(photoHeight: photoHeight)
                    ListingSkeletonCard(photoHeight: photoHeight)
                }
                // A big screen may show the last cards the whole time: after a refresh they don't appear again.
                if WideLayout.isBigScreen, let last = rows.last {
                    Color.clear
                        .frame(height: 1)
                        .id("more-\(viewModel.pagesTaken)")
                        .onAppear { Task { await viewModel.loadMoreIfNeeded(currentId: last.id) } }
                        .accessibilityHidden(true)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s1)
            .padding(.bottom, 110)
        }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("marketplaceGrid")
        .listKeys(rows, across: cardsAcross) { onOpenListing($0.id) }
    }

    /// The narrowest a card gets on a big screen, a little wider than on a phone. A phone, a side of the Duo's fold and the
    /// accessibility text sizes keep two across.
    private static let narrowestCard: CGFloat = 190

    /// A phone's photo is 104 pt tall; a big screen's wider cards keep about its shape.
    private var photoHeight: CGFloat {
        WideLayout.isBigScreen ? 132 : 104
    }
}

private extension MarketplaceView {
    /// What only a saved search is narrowed by ("Furniture · Under $25"), before the category chips; a tap takes it off.
    @ViewBuilder var extrasChip: some View {
        let words = viewModel.extras.inWords.joined(separator: " · ")
        if !words.isEmpty {
            Button {
                Task { await viewModel.clearExtras() }
            } label: {
                HStack(spacing: 6) {
                    Text(words)
                        .font(.system(size: 12.5, weight: .semibold))
                    Icon(.x, size: 11, color: Theme.Color.appTextInverse)
                }
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, 14)
                .frame(height: 28)
                .background(Theme.Color.primarySolid)
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(words)
            .accessibilityHint("Removes this filter")
            .accessibilityIdentifier("marketplaceExtras")
        }
    }

    /// What was just saved or deleted; after a save, "View" opens Saved.
    @ViewBuilder var toastOverlay: some View {
        let searches = viewModel.savedSearches
        if let toast = searches.toast {
            ToastView(message: toast, action: searches.toastOpensSaved ? SavedDoor.toastAction("searches") : nil)
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: searches.toastOpensSaved ? 6 : 2.5) { searches.toast = nil }
                .accessibilityIdentifier("marketplaceToast")
        }
    }

    func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load Marketplace")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                Task { await viewModel.refresh() }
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
            .accessibilityIdentifier("marketplaceRetry")
            Spacer()
        }
        .padding(Spacing.s5)
        .centeredClearOfFold()
        .accessibilityIdentifier("marketplaceError")
    }
}

// MARK: - Chrome skeleton (A08 loading frame)

/// Cold-load stand-ins for the search bar + chip row — the design's
/// loading frame shimmers all three bands, not just the grid.
private struct MarketplaceChromeSkeleton: View {
    let inRow: Bool
    let hinge: PlaceHinge?

    var body: some View {
        FoldClearRow(inRow: inRow, hinge: hinge, widestLeading: FoldClearRowRoom.widestSearch) {
            Shimmer(height: 44, cornerRadius: Radii.lg)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, inRow ? Spacing.s0 : Spacing.s2)
        } trailing: {
            HStack(spacing: Spacing.s2) {
                ForEach(Array([50, 64, 76, 60, 84].enumerated()), id: \.offset) { _, width in
                    Shimmer(width: CGFloat(width), height: 28, cornerRadius: Radii.pill)
                }
                Spacer()
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Empty-state radius pill

/// "Showing within N mi" hint. Tapping widens the search radius to the
/// next step and refetches; at the widest step it renders inert.
private struct MarketplaceRadiusHint: View {
    let miles: Double
    let canWiden: Bool
    let onWiden: () -> Void

    var body: some View {
        Button(action: onWiden) {
            HStack(spacing: Spacing.s2) {
                Icon(.mapPin, size: 13, color: Theme.Color.appTextMuted)
                Group {
                    Text("Showing within ")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        + Text(Self.radiusLabel(miles))
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextStrong)
                        + Text(canWiden ? " · tap to widen" : " · max radius")
                        .font(.system(size: 11.5))
                        .foregroundStyle(canWiden ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(!canWiden)
        .accessibilityIdentifier("marketplaceWidenRadius")
        .accessibilityLabel(
            canWiden
                ? "Showing within \(Self.radiusLabel(miles)). Tap to widen the search radius."
                : "Showing within \(Self.radiusLabel(miles)), the widest radius."
        )
    }

    private static func radiusLabel(_ miles: Double) -> String {
        if miles.truncatingRemainder(dividingBy: 1) == 0 { return "\(Int(miles)) mi" }
        return String(format: "%.1f mi", miles)
    }
}

// MARK: - Skeleton card

private struct ListingSkeletonCard: View {
    let photoHeight: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Shimmer(height: photoHeight, cornerRadius: 0)
            VStack(alignment: .leading, spacing: 5) {
                Shimmer(height: 9, cornerRadius: Radii.xs)
                    .frame(maxWidth: .infinity)
                Shimmer(width: 100, height: 9, cornerRadius: Radii.xs)
                Shimmer(width: 48, height: 11, cornerRadius: Radii.xs)
                    .padding(.top, 3)
                Shimmer(width: 70, height: 8, cornerRadius: Radii.xs)
            }
            .padding(.horizontal, 10)
            .padding(.top, Spacing.s2)
            .padding(.bottom, 10)
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityHidden(true)
    }
}

#Preview {
    MarketplaceView()
}
