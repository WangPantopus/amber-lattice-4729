//
//  BusinessOwnerViewModel+Insights.swift
//  Pantopus
//
//  The owner dashboard's "This week" tiles from `GET /:businessId/insights?period=7d` (pure; testable). Wave F's shape
//  gives Views · Actions · Customers with honest trend pills (`trend_pct` for views, none when the server sends none)
//  and the all-time customer count, then the week's orders or bookings, its revenue (with `finance.view`) and who came
//  back, each where there is one (spec 3.2 tab 1); an older server, or `business_insights_v2` off, keeps the tiles as they were.
//

import Foundation

extension BusinessOwnerViewModel {
    func insightTiles(from insights: BusinessInsightsResponse?) -> [OwnerInsightTile] {
        guard let insights else { return [] }
        guard insights.isWaveF else { return legacyTiles(from: insights) }
        // Wave F: the last 7 days' views and action taps against the 7 days before (no pill when there is no trend),
        // and the all-time customer count with this week's newcomers.
        let week = BusinessInsightsPeriod.week
        let views = insights.views
        let taps = insights.funnel?.actionTaps
        let customers = insights.customers
        return [
            OwnerInsightTile(
                id: "views",
                icon: .eye,
                value: views.map { formatCount($0.total) } ?? "\u{2014}",
                label: "Views",
                trend: BusinessTrendPill(views?.trendPct),
                spoken: views.map { tileSpoken("\(BusinessInsightsFormat.count($0.total, "page view")) in \(week.phrase)", $0.trendPct) }
                    ?? "Views aren\u{2019}t available right now"
            ),
            OwnerInsightTile(
                id: "actions",
                icon: .handPointer,
                value: taps.map { formatCount($0.total) } ?? "\u{2014}",
                label: "Button taps",
                trend: BusinessTrendPill(taps?.trend),
                spoken: taps.map { tileSpoken("\(BusinessInsightsFormat.count($0.total, "button tap")) in \(week.phrase)", $0.trend) }
                    ?? "Button taps aren\u{2019}t available right now"
            ),
            OwnerInsightTile(
                id: "customers",
                icon: .users,
                value: customers.map { formatCount($0.total) } ?? "\u{2014}",
                label: "Customers",
                note: customers.map { $0.newInPeriod > 0 ? "All-time \u{00B7} +\($0.newInPeriod) new" : "All-time" },
                spoken: customers.map {
                    "\(BusinessInsightsFormat.count($0.total, "customer")) all-time, \($0.newInPeriod) new in \(week.phrase)"
                } ?? "Customers aren\u{2019}t available right now"
            )
        ] + salesTiles(from: insights)
    }

    /// The last 7 days' orders (the bookings of a business that takes none) and revenue, and the paying customers who paid
    /// again, all-time: the words of web and Android.
    private func salesTiles(from insights: BusinessInsightsResponse) -> [OwnerInsightTile] {
        let week = BusinessInsightsPeriod.week
        var tiles: [OwnerInsightTile] = []
        if let services = insights.services, takesOrders || services.hasOrders || services.bookingsCompleted > 0 {
            let orders = takesOrders || services.hasOrders
            let done = orders ? services.ordersCompleted : services.bookingsCompleted
            tiles.append(OwnerInsightTile(
                id: orders ? "orders" : "bookings",
                icon: orders ? .shoppingBag : .calendarCheck,
                value: formatCount(done),
                label: orders ? "Orders done" : "Bookings done",
                spoken: "\(BusinessInsightsFormat.count(done, orders ? "order" : "booking")) completed in \(week.phrase)"
            ))
        }
        if let revenue = insights.visibleRevenue {
            // What customers paid, at pickup too; an older server counts the card payments alone.
            let money = BusinessInsightsFormat.money(revenue.salesCents ?? revenue.grossCents)
            let count = revenue.salesCount.map { BusinessInsightsFormat.count($0, "sale") }
                ?? revenue.paidTransactions.map { BusinessInsightsFormat.count($0, "payment") }
            let back = (revenue.refundedCents ?? 0) > 0 ? "\(BusinessInsightsFormat.money(revenue.refundedCents ?? 0)) given back" : nil
            let payments = [count, back].compactMap { $0 }
            let trend = revenue.salesCount == nil ? revenue.trend : revenue.salesTrend
            let paid = ([money + " paid by customers in " + week.phrase] + payments).joined(separator: ", ")
            tiles.append(OwnerInsightTile(
                id: "revenue",
                icon: .dollarSign,
                value: money,
                label: "Paid by customers",
                trend: BusinessTrendPill(trend),
                note: payments.isEmpty ? nil : payments.joined(separator: " \u{00B7} "),
                spoken: tileSpoken(paid, trend)
            ))
        }
        if let customers = insights.customers, let rate = customers.repeatRate {
            tiles.append(OwnerInsightTile(
                id: "cameBack",
                icon: .repeat2,
                value: formatCount(customers.repeatCustomers),
                label: "Came back",
                note: "All-time \u{00B7} \(rate)%",
                spoken: "\(customers.repeatCustomers) of \(customers.paidCustomers) paying customers came back, \(rate) percent"
            ))
        }
        return tiles
    }

    /// An older server, or `business_insights_v2` off: the tiles as they were.
    private func legacyTiles(from insights: BusinessInsightsResponse) -> [OwnerInsightTile] {
        [
            OwnerInsightTile(
                id: "views",
                icon: .eye,
                value: formatCount(insights.views?.total ?? 0),
                label: "Views",
                delta: trendLabel(insights.views?.legacyTrend)
            ),
            OwnerInsightTile(
                id: "followers",
                icon: .users,
                value: formatCount(insights.followers?.total ?? 0),
                label: "Followers",
                delta: trendLabel(insights.followers?.legacyTrend)
            ),
            OwnerInsightTile(
                id: "reviews",
                icon: .star,
                value: formatCount(insights.reviews?.count ?? 0),
                label: "Reviews",
                delta: trendLabel(insights.reviews?.legacyTrend)
            )
        ]
    }

    private func tileSpoken(_ base: String, _ trend: Int?) -> String {
        guard let pill = BusinessTrendPill(trend) else { return base }
        return "\(base), \(pill.spoken(comparedWith: .week))"
    }

    /// `1234 → "1.2k"`, `84 → "84"`.
    private func formatCount(_ value: Int) -> String {
        guard value >= 1000 else { return "\(value)" }
        let truncated = Double(value) / 1000
        return String(format: "%.1fk", truncated).replacingOccurrences(of: ".0k", with: "k")
    }

    /// Only positive trends render a pill — the tile draws a fixed up-arrow.
    private func trendLabel(_ trend: Int?) -> String? {
        guard let trend, trend > 0 else { return nil }
        return "\(trend)%"
    }
}
