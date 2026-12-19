//
//  BusinessInsightsSections.swift
//  Pantopus
//
//  The cards of Business Insights (Wave F, spec §5.2), each drawn from one section of the server's answer. A section
//  that came back `null` shows a quiet line. Funnel steps are independent counts, never a conversion; the repeat rate
//  is a share of paying customers; all-time numbers say so; money is exact cents and only ever shown with
//  `finance.view`.
//

import SwiftUI

// MARK: - 1. Views over time and where people found you

@MainActor
struct BizInsightsViewsCard: View {
    let views: BusinessInsightsViewsDTO?
    let period: BusinessInsightsPeriod
    /// The IANA zone the server counted the days in.
    var timezone: String?

    var body: some View {
        BizInsightsCard(title: "Page views", caption: caption, identifier: "insights.card.views") {
            if let views {
                BizInsightsDailyBars(days: views.byDay, period: period)
                if !views.bySource.isEmpty {
                    Divider().overlay(Theme.Color.appBorderSubtle)
                    Text("Where people found you")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    BizInsightsSourceBars(sources: views.bySource)
                }
            } else {
                BizInsightsUnavailableLine()
            }
        }
    }
}

private extension BizInsightsViewsCard {
    /// "Each day of the last 7 days (Mountain Time)": the days are the server's, counted in the business's zone.
    var caption: String {
        let zone = timezone.flatMap(TimeZone.init(identifier:))?
            .localizedName(for: .generic, locale: Locale(identifier: "en_US"))
        return zone.map { "Each day of \(period.phrase) (\($0))" } ?? "Each day of \(period.phrase)"
    }
}

// MARK: - 2. Discovery

@MainActor
struct BizInsightsFunnelCard: View {
    let funnel: BusinessInsightsFunnelDTO?
    let views: BusinessInsightsViewsDTO?
    let showsMap: Bool
    let period: BusinessInsightsPeriod

    var body: some View {
        BizInsightsCard(
            title: "How people reach you",
            caption: "Each is counted on its own: someone can open your page without opening a map card, "
                + "so these aren\u{2019}t steps of one path.",
            identifier: "insights.card.funnel"
        ) {
            if let funnel {
                VStack(spacing: Spacing.s3) {
                    if showsMap, let opens = funnel.mapCardOpens {
                        BizInsightsLine(label: "Map card opens", value: BusinessInsightsFormat.count(opens))
                    }
                    if let pageViews = funnel.profileViews ?? views?.total {
                        BizInsightsLine(label: "Page views", value: BusinessInsightsFormat.count(pageViews))
                    }
                    if let taps = funnel.actionTaps {
                        BizInsightsLine(
                            label: "Action taps",
                            value: BusinessInsightsFormat.count(taps.total),
                            detail: "Call, Directions, Website, Message, Quote and Book"
                        )
                        breakdown(taps)
                    }
                }
            } else {
                BizInsightsUnavailableLine()
            }
        }
    }

    @ViewBuilder
    private func breakdown(_ taps: BusinessInsightsFunnelDTO.ActionTaps) -> some View {
        let parts: [(String, Int)] = [
            ("Directions", taps.directions), ("Call", taps.call), ("Message", taps.message),
            ("Quote", taps.quote), ("Website", taps.website), ("Book", taps.book)
        ]
        .filter { $0.1 > 0 }
        .sorted { $0.1 > $1.1 }
        if !parts.isEmpty {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(parts, id: \.0) { name, count in
                    Text("\(name) \(BusinessInsightsFormat.count(count))")
                        .scaledFont(12.5, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.business)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, Spacing.s1)
                        .background(Theme.Color.businessBg)
                        .clipShape(Capsule())
                        .accessibilityLabel("\(name): \(BusinessInsightsFormat.count(count, "tap"))")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - 3. Moments and Pulse (Wave B)

@MainActor
struct BizInsightsPresenceCard: View {
    let presence: BusinessInsightsPresenceDTO?
    let capabilities: BusinessInsightsCapabilities
    let period: BusinessInsightsPeriod
    var onShareMoment: (@MainActor () -> Void)?
    var onOpenAsks: (@MainActor () -> Void)?

    var body: some View {
        BizInsightsCard(title: "Moments and Pulse", caption: period.heading, identifier: "insights.card.presence") {
            if let presence {
                if capabilities.businessMomentsOn { moments(presence.moments) }
                if capabilities.businessMomentsOn, capabilities.businessPulseRepliesOn {
                    Divider().overlay(Theme.Color.appBorderSubtle)
                }
                if capabilities.businessPulseRepliesOn { pulse(presence.pulseReplies) }
            } else {
                BizInsightsUnavailableLine()
            }
        }
    }

    @ViewBuilder
    private func moments(_ moments: BusinessInsightsPresenceDTO.Moments?) -> some View {
        if let moments {
            BizInsightsLine(
                label: "Business Moments",
                value: BusinessInsightsFormat.count(moments.postedCount, "posted", "posted"),
                detail: [
                    BusinessInsightsFormat.count(moments.totalViews, "view"),
                    BusinessInsightsFormat.count(moments.actionTaps, "action chip tap"),
                    moments.liveNowCount > 0 ? "\(moments.liveNowCount) live now" : nil
                ].compactMap { $0 }.joined(separator: " \u{00B7} ")
            )
            if let top = moments.topMoment, let caption = top.caption, !caption.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Top Moment")
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text("\u{201C}\(caption)\u{201D}")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(3)
                    Text([
                        BusinessInsightsFormat.count(top.views, "view"),
                        BusinessInsightsFormat.count(top.actionTaps, "tap"),
                        top.actionLabel
                    ].compactMap { $0 }.joined(separator: " \u{00B7} "))
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.businessBg.opacity(0.6))
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityElement(children: .combine)
            }
        } else {
            BizInsightsUnavailableLine()
        }
        if let onShareMoment {
            BizInsightsCardButton(title: "Share a Moment", icon: .camera, identifier: "insights.shareMoment", action: onShareMoment)
        }
    }

    @ViewBuilder
    private func pulse(_ replies: BusinessInsightsPresenceDTO.PulseReplies?) -> some View {
        if let replies {
            BizInsightsLine(
                label: "Pulse replies",
                value: BusinessInsightsFormat.count(replies.repliesSent, "sent", "sent"),
                detail: [
                    "\(BusinessInsightsFormat.count(replies.helpfulCount)) marked Helpful",
                    replies.unsolicitedQuota.map {
                        "\($0.remaining) of \($0.limit) replies to posts that didn\u{2019}t ask for you left \u{00B7} rolling 7 days"
                    }
                ].compactMap { $0 }.joined(separator: " \u{00B7} ")
            )
            if replies.matchedAsksOpen > 0, let onOpenAsks {
                BizInsightsCardButton(
                    title: "View \(BusinessInsightsFormat.count(replies.matchedAsksOpen, "nearby ask"))",
                    icon: .messageSquare,
                    identifier: "insights.openAsks",
                    action: onOpenAsks
                )
            }
        } else {
            BizInsightsUnavailableLine()
        }
    }
}

// MARK: - 4. Quotes and bookings (Wave C)

@MainActor
struct BizInsightsServicesCard: View {
    let services: BusinessInsightsServicesDTO?
    let reviews: BusinessInsightsReviewsDTO?
    let showsBookings: Bool
    let period: BusinessInsightsPeriod

    var body: some View {
        BizInsightsCard(
            title: services?.hasOrders == true ? "Quotes, bookings and orders" : "Quotes and bookings",
            caption: period.heading,
            identifier: "insights.card.services"
        ) {
            if let services {
                VStack(spacing: Spacing.s3) {
                    BizInsightsLine(label: "Quote requests", value: BusinessInsightsFormat.count(services.quoteRequests))
                    BizInsightsLine(
                        label: "Quotes accepted",
                        value: services.quoteAcceptanceRate.map { "\($0)%" } ?? "\u{2014}",
                        detail: "\(BusinessInsightsFormat.count(services.quotesAccepted)) of "
                            + BusinessInsightsFormat.count(services.quotesSent, "quote") + " sent",
                        spoken: services.quoteAcceptanceRate.map {
                            "Quotes accepted: \($0) percent, \(services.quotesAccepted) of \(services.quotesSent) sent"
                        } ?? "No quotes sent in \(period.phrase)"
                    )
                    if let minutes = services.medianResponseMinutes {
                        BizInsightsLine(
                            label: "Typical first reply",
                            value: Self.duration(minutes),
                            detail: "Median time to answer a request"
                        )
                    }
                    if showsBookings {
                        BizInsightsLine(
                            label: "Bookings completed",
                            value: BusinessInsightsFormat.count(services.bookingsCompleted),
                            detail: services.bookingsCancelled > 0 ? "\(services.bookingsCancelled) cancelled" : nil
                        )
                    }
                    if services.hasOrders {
                        BizInsightsLine(
                            label: "Orders picked up",
                            value: BusinessInsightsFormat.count(services.ordersCompleted),
                            detail: services.orderAcceptanceRate.map { "\($0)% of orders accepted" }
                        )
                    }
                    reviewsLine
                }
            } else {
                BizInsightsUnavailableLine()
            }
        }
    }

    @ViewBuilder private var reviewsLine: some View {
        if let reviews {
            let allTime = Self.allTimeWords(reviews)
            if reviews.count >= 1, let average = reviews.averageRating {
                BizInsightsLine(
                    label: "New reviews",
                    value: "\(Self.stars(average))\u{2605}",
                    detail: ["Average of \(BusinessInsightsFormat.count(reviews.count, "new review"))", allTime]
                        .compactMap { $0 }.joined(separator: " \u{00B7} "),
                    spoken: "\(BusinessInsightsFormat.count(reviews.count, "new review")), averaging "
                        + "\(Self.stars(average)) stars" + (allTime.map { ". \($0)" } ?? "")
                )
            } else {
                BizInsightsLine(label: "New reviews", value: "0", detail: allTime)
            }
        }
    }

    /// One decimal, as the public page shows a rating.
    static func stars(_ rating: Double) -> String {
        String(format: "%.1f", rating)
    }

    /// "23 reviews all-time · 4.8★", as the public page counts them.
    static func allTimeWords(_ reviews: BusinessInsightsReviewsDTO) -> String? {
        guard let total = reviews.totalCount, total > 0 else { return nil }
        let rating = reviews.averageRatingAllTime.map { " \u{00B7} \(stars($0))\u{2605}" } ?? ""
        return "\(BusinessInsightsFormat.count(total, "review")) all-time\(rating)"
    }

    /// 18 → "18 min", 95 → "1 h 35 min", 2880 → "2 days".
    static func duration(_ minutes: Int) -> String {
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 24 * 60 {
            let rest = minutes % 60
            return rest == 0 ? "\(minutes / 60) h" : "\(minutes / 60) h \(rest) min"
        }
        let days = minutes / (24 * 60)
        return days == 1 ? "1 day" : "\(days) days"
    }
}

// MARK: - 5. Customers and retention

@MainActor
struct BizInsightsCustomersCard: View {
    let customers: BusinessInsightsCustomersDTO?
    let period: BusinessInsightsPeriod
    var onOpenCustomers: (@MainActor () -> Void)?

    var body: some View {
        BizInsightsCard(title: "Customers and retention", identifier: "insights.card.customers") {
            if let customers {
                VStack(spacing: Spacing.s3) {
                    BizInsightsLine(
                        label: "Customers",
                        value: BusinessInsightsFormat.count(customers.total),
                        detail: "All-time \u{00B7} \(BusinessInsightsFormat.count(customers.newInPeriod)) new in \(period.phrase)"
                    )
                    cameBackLine(customers)
                    if let sources = customers.bySource {
                        BizInsightsLine(
                            label: "Brought by Pantopus",
                            value: BusinessInsightsFormat.count(sources.pantopus),
                            detail: "All-time",
                            spoken: "Brought by Pantopus: \(BusinessInsightsFormat.count(sources.pantopus, "customer")), all-time"
                        )
                        BizInsightsLine(
                            label: "Your own customers",
                            value: BusinessInsightsFormat.count(sources.own),
                            detail: "All-time",
                            spoken: "Your own customers: \(sources.own), all-time"
                        )
                    }
                }
            } else {
                BizInsightsUnavailableLine()
            }
            if let onOpenCustomers {
                BizInsightsCardButton(
                    title: "Open People you know",
                    icon: .users,
                    identifier: "insights.openCustomers",
                    action: onOpenCustomers
                )
            }
        }
    }

    /// "Came back: 0 of 1 paying customers · 0%": of the people who paid, those who paid more than once.
    private func cameBackLine(_ customers: BusinessInsightsCustomersDTO) -> some View {
        let paying = BusinessInsightsFormat.count(customers.paidCustomers, "paying customer")
        return BizInsightsLine(
            label: "Came back",
            value: customers.repeatRate.map { "\(customers.repeatCustomers) of \(customers.paidCustomers) \u{00B7} \($0)%" } ?? "\u{2014}",
            detail: customers.repeatRate == nil ? "No paying customers yet" : "Paying customers who paid more than once",
            spoken: customers.repeatRate.map {
                "Came back: \(customers.repeatCustomers) of \(paying), \($0) percent, paid more than once"
            } ?? "Came back: no paying customers yet"
        )
    }
}

// MARK: - 6. Revenue (finance.view only)

@MainActor
struct BizInsightsRevenueCard: View {
    let revenue: BusinessInsightsRevenueDTO?
    let period: BusinessInsightsPeriod

    var body: some View {
        BizInsightsCard(
            title: "Revenue",
            caption: "\(period.heading) \u{00B7} the same figures as your monthly statement",
            identifier: "insights.card.revenue"
        ) {
            if let revenue {
                VStack(spacing: Spacing.s3) {
                    // The monthly statement's lines and words: paid, less refunds and fees, is yours.
                    BizInsightsLine(label: paidLabel(revenue), value: BusinessInsightsFormat.money(revenue.grossCents))
                    if let refunded = revenue.refundedCents, refunded > 0 {
                        BizInsightsLine(label: "Refunded", value: "\u{2212} \(BusinessInsightsFormat.money(refunded))")
                    }
                    if let fees = revenue.feesCents {
                        BizInsightsLine(label: "Fees", value: "\u{2212} \(BusinessInsightsFormat.money(fees))")
                    }
                    if let net = revenue.netCents {
                        BizInsightsLine(label: "Yours after refunds and fees", value: BusinessInsightsFormat.money(net))
                    }
                    if let tips = revenue.tipsCents, tips > 0 {
                        BizInsightsLine(label: "Tips", value: BusinessInsightsFormat.money(tips))
                    }
                    if let average = revenue.avgOrderCents {
                        BizInsightsLine(label: "Average payment", value: BusinessInsightsFormat.money(average))
                    }
                    if let basis = revenue.byBasis {
                        BizInsightsLine(
                            label: "From customers Pantopus brought",
                            value: BusinessInsightsFormat.money(basis.pantopusCents)
                        )
                        BizInsightsLine(label: "From your own customers", value: BusinessInsightsFormat.money(basis.ownCents))
                    }
                }
            } else {
                BizInsightsUnavailableLine()
            }
        }
    }

    /// "Paid by customers (1 payment)".
    private func paidLabel(_ revenue: BusinessInsightsRevenueDTO) -> String {
        revenue.paidTransactions.map { "Paid by customers (\(BusinessInsightsFormat.count($0, "payment")))" } ?? "Paid by customers"
    }
}

// MARK: - A row that wraps

/// Lays its children out left to right, wrapping to a new line when one doesn't fit (the tap breakdown).
struct BizInsightsFlowRow: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout Void) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var lineHeight: CGFloat = 0
        var widest: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                y += lineHeight + spacing
                x = 0
                lineHeight = 0
            }
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + lineHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout Void) {
        var x = bounds.minX
        var y = bounds.minY
        var lineHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                y += lineHeight + spacing
                x = bounds.minX
                lineHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
    }
}
