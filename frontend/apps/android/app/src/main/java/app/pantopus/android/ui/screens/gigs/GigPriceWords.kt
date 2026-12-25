@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs

import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.ui.screens.compose.gig.GigComposeCategory
import app.pantopus.android.ui.screens.compose.gig.GigComposeViewModel
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * The words for a task's price and the answers to it, shared by every task screen (docs/product/gigs-set-prices).
 * Which words apply follows the server's `price_style`; none, from an older server, reads as the older bidding.
 */

/** What an answer to the task is called: an offer on a posted price, a quote, or a bid under the older bidding. */
fun offerWord(
    priceStyle: String?,
    count: Int = 1,
    /** The kind of work, where it is known: "Get bids" and "Get quotes" are one kind of task, and it decides the word. */
    category: String? = null,
): String {
    val word =
        when (priceStyle) {
            GigPriceStyle.SET_PRICE, GigPriceStyle.NEED_NOW -> "offer"
            GigPriceStyle.QUOTES -> if (asksForBids(priceStyle, category)) "bid" else "quote"
            else -> "bid"
        }
    return if (count == 1) word else "${word}s"
}

/** "3 offers", "1 quote", "2 bids". */
fun offerCount(
    priceStyle: String?,
    count: Int,
    category: String? = null,
): String = "$count ${offerWord(priceStyle, count, category)}"

/** Each helper names a price, and the work needs no licence: "bids" while `gig_scope` is on, "quotes" as before while it is off. */
fun asksForBids(
    priceStyle: String?,
    category: String?,
): Boolean = DealSwitches.isScopeOn && priceStyle == GigPriceStyle.QUOTES && category != null && !isLicensedWork(category)

/** "$40", or "$40.50" when there are cents. */
fun gigMoney(amount: Double): String = if (amount % 1.0 == 0.0) "$${amount.toLong()}" else String.format(Locale.US, "$%.2f", amount)

/** A server time, which ends in `Z` or in an offset (`+00:00`); null when there is none to read. */
internal fun gigInstant(iso: String?): Instant? = iso?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

/** "Thu 9:40 PM", in the reader's own time; null when there is no readable time. */
fun pickByLabel(
    iso: String?,
    zone: ZoneId = ZoneId.systemDefault(),
): String? = gigInstant(iso)?.let { DateTimeFormatter.ofPattern("EEE h:mm a", Locale.US).withZone(zone).format(it) }

/** Work that needs a licence asks for quotes; every other task without a posted price asks for bids (`gig_scope`). */
fun isLicensedWork(category: String?): Boolean = GigComposeViewModel.isLicensed(GigComposeCategory.fromBackendCategory(category))
