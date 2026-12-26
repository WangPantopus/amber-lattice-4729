//
//  BusinessInsightsView.swift
//  Pantopus
//
//  Business Insights: Business Mode's Customers · Insights, and a frame of the owner dashboard (A10.7). A 7, 30 and 90
//  days switcher, then the page as the server wrote it for this reader (`BusinessInsightsPageDTO`): the headline tiles and
//  the cards, in one column on a phone and two on a wide window. Its words and numbers are the web's and Android's own.
//
//  Android twin: `BusinessInsightsScreen.kt`; web: `InsightsTab.tsx`.
//

import SwiftUI

@MainActor
public struct BusinessInsightsView: View {
    @State private var viewModel: BusinessInsightsViewModel
    @State private var sharing: BizInsightsShareText?
    /// The scroll view's height, for a message in the middle of a big screen.
    @State private var height: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    private let onBack: @MainActor () -> Void
    private let embedded: Bool
    private let shareText: String?
    private let actions: BizInsightsActions

    /// - Parameters:
    ///   - seed: an answer already read for `period` (the Owner Home's 7-day read), shown at once.
    ///   - shareText: "Share your page link"'s words; nil hides it.
    ///   - actions: what the page's buttons do here; one left out isn't drawn.
    init(
        businessId: String,
        period: BusinessInsightsPeriod = .week,
        seed: BusinessInsightsResponse? = nil,
        shareText: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        actions: BizInsightsActions = BizInsightsActions(),
        embedded: Bool = false
    ) {
        _viewModel = State(initialValue: BusinessInsightsViewModel(businessId: businessId, period: period, seed: seed))
        self.shareText = shareText
        self.onBack = onBack
        self.actions = actions
        self.embedded = embedded
    }

    /// Test / preview seam.
    init(viewModel: BusinessInsightsViewModel, onBack: @escaping @MainActor () -> Void = {}) {
        _viewModel = State(initialValue: viewModel)
        shareText = nil
        self.onBack = onBack
        actions = BizInsightsActions()
        embedded = false
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            if !embedded {
                ContentDetailTopBar(title: "Insights", onBack: onBack, action: nil)
            }
            periodBar
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    stateBody
                }
                // A wider margin around the two columns on a wide window (`WideColumns`); phones keep 16 pt.
                .wideColumnsMargins(Spacing.s4)
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s10)
            }
            // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
            .refreshable { await Task { await viewModel.refresh() }.value }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        }
        // No `.offlineBanner` here: `BusinessOwnerView` and `BusinessInsightsTab`, which draw this frame, carry it.
        .background(Theme.Color.appBg)
        // On a window that holds two columns the tiles and cards take the window's whole width (`WideColumns`), as Business
        // Mode's Customers · Insights too: each of its sub-tabs has a reading column of its own.
        .wideColumnsScreen()
        .accessibilityIdentifier("insights.screen")
        .task { await viewModel.load() }
    }

    // MARK: - The window

    /// The switcher and when the numbers were built; one above the other at the accessibility text sizes.
    private var periodBar: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(spacing: Spacing.s3))
        return layout {
            HStack(spacing: 2) {
                ForEach(BusinessInsightsPeriod.allCases) { option in
                    let isOn = viewModel.period == option
                    Button { Task { await viewModel.select(option) } } label: {
                        Text(option.spoken)
                            .scaledFont(13.5, weight: .semibold)
                            .lineLimit(1)
                            .fixedSize()
                            .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .padding(.horizontal, Spacing.s3)
                            .frame(minWidth: 52, minHeight: 34)
                            .background(isOn ? Theme.Color.businessSolid : Color.clear)
                            .clipShape(Capsule())
                            .pointerControl(filled: isOn, cornerRadius: Radii.pill)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(option.spoken)
                    .accessibilityAddTraits(isOn ? .isSelected : [])
                    .accessibilityIdentifier("insights.period.\(option.rawValue)")
                }
            }
            .padding(.horizontal, 3)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(Capsule())
            // "Updated 12 min ago" gives way, on two lines if it must, never the three choices.
            .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: false)
            if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s0) }
            // Re-read every 30 s so "Updated N min ago" appears (and counts up) while the screen stays open.
            TimelineView(.periodic(from: .now, by: 30)) { context in
                if let updated = updatedText(at: context.date) {
                    Text(updated)
                        .scaledFont(11.5)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
                        .accessibilityIdentifier("insights.updated")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // The page's own margins, so the switcher starts where the tiles do.
        .wideColumnsMargins(Spacing.s4)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.periods")
    }

    private func updatedText(at now: Date) -> String? {
        guard case let .loaded(response) = viewModel.state else { return nil }
        return BusinessInsightsFormat.updated(response.generatedAt, now: now)
    }

    // MARK: - States

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            BizInsightsSkeleton()
        case let .error(message):
            EmptyState(
                icon: .barChart3,
                headline: "Couldn\u{2019}t load Insights",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .padding(.top, WideLayout.isBigScreen ? Spacing.s0 : Spacing.s6)
            // In the middle of a big screen, inside the page's own padding.
            .centeredClearOfFold(minHeight: WideLayout.isBigScreen ? max(0, height - Spacing.s3 - Spacing.s10) : 0)
            .accessibilityIdentifier("insights.error")
        case let .loaded(response):
            loaded(response)
        }
    }

    @ViewBuilder
    private func loaded(_ response: BusinessInsightsResponse) -> some View {
        if let note = viewModel.staleNote {
            Text(note)
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("insights.staleNote")
        }
        if let page = response.page {
            if let intro = page.intro { BizInsightsWords.quiet(intro) }
            if !page.tiles.isEmpty { BizInsightsTiles(tiles: page.tiles) { actions.run($0) } }
            // The server's order is a phone's; on a wide window each card stands in the column it names.
            let firstTrailing = page.cards.firstIndex(where: \.isTrailing)
            WideColumns {
                ForEach(Array(page.cards.enumerated()), id: \.element.id) { index, card in
                    cardView(card, response)
                        // The gap to the card above; the first of the other column has none.
                        .padding(.top, index == 0 ? Spacing.s0 : Spacing.s3)
                        .placeColumn(
                            card.isTrailing ? .trailing : .leading,
                            order: index,
                            trimsTop: index == firstTrailing ? Spacing.s3 : Spacing.s0
                        )
                }
            }
            if let foot = page.foot { BizInsightsWords.quiet(foot) }
        } else {
            // An older server: its counts, plainly.
            BizInsightsCard(title: "Your page", identifier: "insights.card.legacy") {
                BizInsightsWords.strong(BusinessInsightsFormat.count(response.views?.total ?? 0, "page view"))
                BizInsightsWords.quiet(BusinessInsightsFormat.count(response.followers?.total ?? 0, "follower") + " all time")
            }
        }
    }

    private func cardView(_ card: BusinessInsightsPageDTO.Card, _ response: BusinessInsightsResponse) -> some View {
        BizInsightsPageCard(card: card) { way in
            if way.action == .sharePage { return shareText.map { text in { sharing = BizInsightsShareText(text: text) } } }
            return actions.run(way.action, itemId: way.itemId)
        } views: {
            if let views = response.views {
                BizInsightsDailyBars(days: views.byDay, period: viewModel.period, timezone: response.timezone)
            }
        } homes: { canSend in
            BizInsightsNearbyHomes(
                potential: viewModel.localPotential,
                radiusMiles: $viewModel.radiusMiles,
                canSend: canSend,
                onSendMailer: actions.sendMailer
            )
        }
        .systemShareSheet(item: card.key == "empty" ? $sharing : .constant(nil)) { [$0.text] }
    }
}

/// The page link handed to the share sheet.
struct BizInsightsShareText: Identifiable {
    let id = UUID()
    let text: String
}

/// The loading frame: the tiles and the first cards' shapes, where they come. A wide window has the tiles in one row and
/// cards on both sides.
@MainActor
private struct BizInsightsSkeleton: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    var body: some View {
        // The tiles' own rule (`BizInsightsTiles`), inside the page's margins.
        let isWide = WideLayout.splits(width: width + 2 * Spacing.s4, dynamicTypeSize: typeSize)
        let columns = BizInsightsTiles.columns(isWide ? 4 : 2, width: width, hinge: isWide ? hinge : nil)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 220, height: 14, cornerRadius: Radii.sm)
            LazyVGrid(columns: columns, spacing: Spacing.s3) {
                ForEach(0..<4, id: \.self) { _ in Shimmer(height: 92, cornerRadius: Radii.lg) }
            }
            WideColumns {
                VStack(spacing: Spacing.s3) {
                    Shimmer(height: 220, cornerRadius: Radii.lg)
                    Shimmer(height: 160, cornerRadius: Radii.lg)
                }
                .placeColumn(.leading, order: 0)
                BizInsightsBesideSkeleton()
                    .placeColumn(.trailing, order: 1)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading Insights")
        .accessibilityIdentifier("insights.loading")
    }
}

/// The other side's cards, where there is one.
@MainActor
private struct BizInsightsBesideSkeleton: View {
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside {
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 150, cornerRadius: Radii.lg)
                Shimmer(height: 230, cornerRadius: Radii.lg)
            }
        }
    }
}
