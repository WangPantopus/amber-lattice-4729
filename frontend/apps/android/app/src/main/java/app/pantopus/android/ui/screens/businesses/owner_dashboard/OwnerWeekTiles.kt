@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.owner_dashboard

import app.pantopus.android.data.api.models.businesses.BusinessInsightsResponse
import app.pantopus.android.ui.screens.businesses.insights.InsightsPeriod
import app.pantopus.android.ui.screens.businesses.insights.InsightsReport
import app.pantopus.android.ui.screens.businesses.insights.InsightsTrend
import app.pantopus.android.ui.screens.businesses.insights.TrendDirection
import app.pantopus.android.ui.theme.PantopusIcon

/**
 * The rest of Home's week (nav simplification spec 3.2, tab 1), from the same 7-day answer as the tiles above it and
 * with the Insights screen's own figures and words: orders completed (a business that takes none says its bookings, once
 * it has any), what customers paid (only with `finance.view`), and the customers who paid more than once, all-time (once
 * anyone has paid, so a new business reads no 0 here).
 * A part that didn't load is left out.
 */
internal fun weekTiles(
    insights: BusinessInsightsResponse,
    orderingOn: Boolean,
): List<OwnerInsightTile> = listOfNotNull(doneTile(insights, orderingOn), revenueTile(insights), cameBackTile(insights))

private fun doneTile(
    insights: BusinessInsightsResponse,
    orderingOn: Boolean,
): OwnerInsightTile? {
    val services = insights.services ?: return null
    val orders = services.ordersCompleted
    return when {
        orders != null && (orders > 0 || orderingOn) ->
            OwnerInsightTile(
                id = "orders",
                icon = PantopusIcon.ShoppingBag,
                value = InsightsReport.count(orders),
                label = "Orders done",
                spoken = InsightsReport.spokenCount(orders, "order", "orders") + " completed in the last 7 days",
            )
        services.bookingsCompleted > 0 ->
            OwnerInsightTile(
                id = "bookings",
                icon = PantopusIcon.Calendar,
                value = InsightsReport.count(services.bookingsCompleted),
                label = "Bookings done",
                spoken = InsightsReport.spokenCount(services.bookingsCompleted, "booking", "bookings") + " completed in the last 7 days",
            )
        else -> null
    }
}

private fun revenueTile(insights: BusinessInsightsResponse): OwnerInsightTile? {
    val revenue = insights.revenue?.takeIf { insights.capabilities?.canViewFinance == true } ?: return null
    // What customers paid, at pickup too; an older server counts the card payments alone.
    val sales = revenue.salesCount
    val money = InsightsReport.money(revenue.salesCents ?: revenue.grossCents)
    val back = if (revenue.refundedCents > 0) " · ${InsightsReport.money(revenue.refundedCents)} given back" else ""
    val payments =
        if (sales != null) {
            InsightsReport.spokenCount(sales, "sale", "sales") + back
        } else {
            InsightsReport.spokenCount(revenue.paidTransactions, "payment", "payments") + back
        }
    val trend = InsightsTrend.of(if (sales != null) revenue.salesTrend else revenue.trend)
    return OwnerInsightTile(
        id = "revenue",
        icon = PantopusIcon.Wallet,
        value = money,
        label = "Paid by customers",
        delta = trend?.text,
        deltaDirection = trend?.direction ?: TrendDirection.Flat,
        note = payments,
        spoken = "$money paid by customers in the last 7 days, $payments" + trend?.let { ", " + it.spoken(InsightsPeriod.Week) }.orEmpty(),
    )
}

private fun cameBackTile(insights: BusinessInsightsResponse): OwnerInsightTile? {
    val customers = insights.customers ?: return null
    val rate = customers.repeatRate?.takeIf { customers.paidCustomers > 0 } ?: return null
    val people = InsightsReport.spokenCount(customers.repeatCustomers, "customer", "customers")
    return OwnerInsightTile(
        id = "repeat",
        icon = PantopusIcon.RefreshCw,
        value = InsightsReport.count(customers.repeatCustomers),
        label = "Came back",
        note = "All-time · $rate%",
        spoken = "$people paid more than once, $rate percent, all-time",
    )
}
