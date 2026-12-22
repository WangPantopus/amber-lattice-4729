@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.root

import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.data.api.models.transactions.TransactionDto
import app.pantopus.android.ui.components.NavigationDrawerSwitchTarget
import app.pantopus.android.ui.screens.contentdetail.InvoiceDetailViewModel
import app.pantopus.android.ui.screens.orders.ActivitySummary
import app.pantopus.android.ui.screens.place.today.NeedsYouLiveRow
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

// Needs you's live rows on Today (nav simplification spec 2.1), each only while there is something: new orders at a
// business the person works in, a pickup order ready, bills to pay, quotes to answer, an appointment today or tomorrow.
// One wording and one order on iOS, web and Android.

/** What the live rows open. */
class TodayLiveRowRoutes(
    /** A business's Orders tab, in Business Mode. */
    val onBusinessOrders: (NavigationDrawerSwitchTarget) -> Unit,
    /** A pickup order's pass, with its code. */
    val onOrder: (String) -> Unit,
    /** Orders, bookings & rewards on Active. */
    val onActive: () -> Unit,
    val onToPay: () -> Unit,
    val onBookings: () -> Unit,
)

/** More ready pickups than this share one row. */
private const val PICKUP_ROWS = 2

private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

/** [toPay] is the number the side menu shows; the bills' total joins it once [owed] lists the same ones. */
@Suppress("LongParameterList")
fun todayLiveRows(
    businesses: List<NavigationDrawerSwitchTarget>,
    newOrders: Map<String, Int>,
    summary: ActivitySummary?,
    toPay: Int,
    owed: List<BusinessInvoiceDto>,
    routes: TodayLiveRowRoutes,
    now: ZonedDateTime = ZonedDateTime.now(),
): List<NeedsYouLiveRow> =
    buildList {
        businesses.forEach { business ->
            val waiting = newOrders[business.id] ?: 0
            if (waiting > 0) {
                add(
                    NeedsYouLiveRow(
                        icon = PantopusIcon.Store,
                        title = "${business.title} · $waiting new order${if (waiting == 1) "" else "s"} waiting",
                        subtitle = "Open its orders",
                        tag = "needsYou.live.business.${business.id}",
                        onOpen = { routes.onBusinessOrders(business) },
                    ),
                )
            }
        }
        addAll(pickupRows(summary, routes))
        if (toPay > 0) {
            val total = InvoiceDetailViewModel.Projection.money(owed.sumOf { it.totalCents }).takeIf { owed.size == toPay }
            add(
                NeedsYouLiveRow(
                    icon = PantopusIcon.ReceiptText,
                    title = "$toPay bill${if (toPay == 1) "" else "s"} to pay" + total?.let { " ($it)" }.orEmpty(),
                    subtitle = owed.firstOrNull()?.askerName ?: "Pay & Wallet",
                    tag = "needsYou.live.toPay",
                    onOpen = routes.onToPay,
                ),
            )
        }
        // Quotes on a "What do you need?" request have their own row from the server's list.
        summary?.quotes?.size?.takeIf { it > 0 }?.let { waiting ->
            add(
                NeedsYouLiveRow(
                    icon = PantopusIcon.FileText,
                    title = if (waiting == 1) "1 quote waiting from a local pro" else "$waiting quotes waiting from local pros",
                    subtitle = summary.quotes.firstNotNullOfOrNull { it.business?.name?.takeIf(String::isNotBlank) },
                    tag = "needsYou.live.quotes",
                    onOpen = routes.onActive,
                ),
            )
        }
        appointmentRow(summary, routes, now)?.let(::add)
    }

private fun pickupRows(
    summary: ActivitySummary?,
    routes: TodayLiveRowRoutes,
): List<NeedsYouLiveRow> {
    val ready = summary?.readyPickups.orEmpty()
    if (ready.size > PICKUP_ROWS) {
        return listOf(
            NeedsYouLiveRow(
                icon = PantopusIcon.ShoppingBag,
                title = "${ready.size} pickup orders ready · Show codes",
                subtitle =
                    ready
                        .mapNotNull { it.business?.name?.takeIf(String::isNotBlank) }
                        .distinct()
                        .joinToString(" · ")
                        .ifBlank { null },
                tag = "needsYou.live.pickups",
                onOpen = routes.onActive,
            ),
        )
    }
    return ready.map { order ->
        NeedsYouLiveRow(
            icon = PantopusIcon.ShoppingBag,
            title = listOf("Pickup order", order.orderNumber, "ready").filter { it.isNotBlank() }.joinToString(" ") + " · Show code",
            subtitle = order.business?.name,
            tag = "needsYou.live.pickup.${order.id}",
            onOpen = { routes.onOrder(order.id) },
        )
    }
}

/** "Appointment tomorrow at 2:30 PM", with the service and who it is with; the soonest one of today and tomorrow. */
private fun appointmentRow(
    summary: ActivitySummary?,
    routes: TodayLiveRowRoutes,
    now: ZonedDateTime,
): NeedsYouLiveRow? {
    val (booking, start) =
        summary
            ?.upcomingBookings
            .orEmpty()
            .mapNotNull { booking -> booking.startIn(now)?.let { booking to it } }
            .filter { (_, start) -> !start.isBefore(now) && start.toLocalDate() <= now.toLocalDate().plusDays(1) }
            .minByOrNull { (_, start) -> start }
            ?: return null
    val day = if (start.toLocalDate() == now.toLocalDate()) "today" else "tomorrow"
    return NeedsYouLiveRow(
        icon = PantopusIcon.CalendarCheck,
        title = "Appointment $day at ${start.format(CLOCK)}",
        subtitle = listOfNotNull(booking.title, booking.business?.name).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { null },
        tag = "needsYou.live.booking",
        onOpen = routes.onBookings,
    )
}

/** When a booking starts, on [now]'s clock. */
private fun TransactionDto.startIn(now: ZonedDateTime): ZonedDateTime? =
    startsAt?.let { raw -> runCatching { Instant.parse(raw) }.getOrNull()?.atZone(now.zone) }
