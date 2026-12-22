//
//  BusinessInsightsView.swift
//  Pantopus
//
//  Business Insights (Wave F, spec §5.2), a frame of the owner dashboard (A10.7) like its catalog and inbox: a
//  7d · 30d · 90d switcher, the headline tiles (views, actions, customers, and revenue with `finance.view`), then the
//  cards: page views by day and where people found you, how people reach you, Moments and Pulse, quotes and
//  bookings, customers and retention, revenue, and the verified homes near the business. A business with nothing yet
//  sees one warm card with three things to do, and the verified-homes card, which is useful from the first day.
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
    /// Drawn as Business Mode's Customers · Insights (2026-12-20): the tab's header replaces the bar.
    private var embedded = false
    private let shareText: String?
    private let onShareMoment: (@MainActor () -> Void)?
    private let onOpenAsks: (@MainActor () -> Void)?
    private let onOpenCustomers: (@MainActor () -> Void)?
    private let onSendMailer: (@MainActor () -> Void)?

    /// - Parameters:
    ///   - seed: an answer already read for `period` (the Owner Home's 7-day read), shown at once.
    ///   - shareText: "Share your page link"'s words; nil hides it.
    public init(
        businessId: String,
        period: BusinessInsightsPeriod = .week,
        seed: BusinessInsightsResponse? = nil,
        shareText: String? = nil,
        onBack: @escaping @MainActor () -> Void,
        onShareMoment: (@MainActor () -> Void)? = nil,
        onOpenAsks: (@MainActor () -> Void)? = nil,
        onOpenCustomers: (@MainActor () -> Void)? = nil,
        onSendMailer: (@MainActor () -> Void)? = nil,
        embedded: Bool = false
    ) {
        _viewModel = State(initialValue: BusinessInsightsViewModel(businessId: businessId, period: period, seed: seed))
        self.shareText = shareText
        self.onBack = onBack
        self.onShareMoment = onShareMoment
        self.onOpenAsks = onOpenAsks
        self.onOpenCustomers = onOpenCustomers
        self.onSendMailer = onSendMailer
        self.embedded = embedded
    }

    /// Test / preview seam.
    init(viewModel: BusinessInsightsViewModel, onBack: @escaping @MainActor () -> Void = {}) {
        _viewModel = State(initialValue: viewModel)
        shareText = nil
        self.onBack = onBack
        onShareMoment = nil
        onOpenAsks = nil
        onOpenCustomers = nil
        onSendMailer = nil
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
                        Text(option.label)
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
        let period = viewModel.period
        if let note = viewModel.staleNote {
            Text(note)
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("insights.staleNote")
        }
        let isEmpty = response.isWaveF && response.hasNoActivity
        if !isEmpty {
            Text("\(period.heading). Trends compare with the \(period.spoken) before.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            BizInsightsKPIGrid(tiles: response.kpis(for: period), period: period)
        }
        // On a wide window: traffic (views, how people reach you, Moments and Pulse) in one column, the business it
        // brings (quotes and bookings, customers, revenue, homes near you) beside it. Elsewhere one column, in this
        // order, as on a phone.
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if isEmpty {
                    // Nothing yet: one warm card, never a wall of zeros.
                    emptyCard
                } else {
                    trafficCards(response, period: period)
                }
            }
            .placeColumn(.leading, order: 0)
            if response.isWaveF {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if !isEmpty {
                        businessCards(response, period: period)
                    }
                    BizInsightsLocalPotentialCard(
                        potential: viewModel.localPotential,
                        radiusMiles: $viewModel.radiusMiles,
                        onSendMailer: onSendMailer
                    )
                }
                // In one column the gap between the two groups is the cards' own gap; beside the other column it is
                // left out.
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
        }
    }

    /// How people found the business: page views, how they reach you, Moments and Pulse.
    @ViewBuilder
    private func trafficCards(_ response: BusinessInsightsResponse, period: BusinessInsightsPeriod) -> some View {
        if response.views != nil || response.isWaveF {
            BizInsightsViewsCard(views: response.views, period: period, timezone: response.timezone)
        }
        if response.isWaveF, let capabilities = response.capabilities {
            BizInsightsFunnelCard(funnel: response.funnel, views: response.views, showsMap: capabilities.businessMapOn, period: period)
            if capabilities.businessMomentsOn || capabilities.businessPulseRepliesOn {
                BizInsightsPresenceCard(
                    presence: response.presence,
                    capabilities: capabilities,
                    period: period,
                    onShareMoment: onShareMoment,
                    onOpenAsks: onOpenAsks
                )
            }
        }
    }

    /// What it brought: quotes and bookings, customers, and revenue with `finance.view`.
    @ViewBuilder
    private func businessCards(_ response: BusinessInsightsResponse, period: BusinessInsightsPeriod) -> some View {
        if response.isWaveF, let capabilities = response.capabilities {
            BizInsightsServicesCard(
                services: response.services,
                reviews: response.reviews,
                showsBookings: capabilities.publicSchedulingOn || (response.services?.bookingsCompleted ?? 0) > 0,
                period: period
            )
            BizInsightsCustomersCard(customers: response.customers, period: period, onOpenCustomers: onOpenCustomers)
            if capabilities.canViewFinance {
                BizInsightsRevenueCard(revenue: response.revenue, period: period)
            }
        }
    }

    /// A business with nothing yet: one warm card and three things to do.
    private var emptyCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Icon(.sparkles, size: 22, color: Theme.Color.business)
                .accessibilityHidden(true)
            Text("Your Insights will fill in as people find your page")
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Text("Views, taps, quotes and customers show here as they happen.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let shareText {
                BizInsightsCardButton(title: "Share your page link", icon: .share, identifier: "insights.empty.share") {
                    sharing = BizInsightsShareText(text: shareText)
                }
                .systemShareSheet(item: $sharing) { [$0.text] }
            }
            if let onShareMoment {
                BizInsightsCardButton(
                    title: "Share a Business Moment",
                    icon: .camera,
                    identifier: "insights.empty.shareMoment",
                    action: onShareMoment
                )
            }
            if let onOpenAsks {
                BizInsightsCardButton(
                    title: "Check nearby Pulse asks",
                    icon: .messageSquare,
                    identifier: "insights.empty.asks",
                    action: onOpenAsks
                )
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("insights.empty")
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
        // The tiles' own rule (`BizInsightsKPIGrid`), inside the page's margins.
        let isWide = WideLayout.splits(width: width + 2 * Spacing.s4, dynamicTypeSize: typeSize)
        let columns = BizInsightsKPIGrid.columns(isWide ? 4 : 2, width: width, hinge: isWide ? hinge : nil)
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
