package app.pantopus.android.ui.screens.marketplace

import app.pantopus.android.data.api.models.listings.ListingDto
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.roundToLong

/** What stands in the place of a price for something somebody is looking for, in the website's words. */
internal object LookedFor {
    const val WANTED = "WANTED"

    fun isIt(listing: ListingDto): Boolean = listing.isWanted == true || listing.listingType == "wanted_request"

    /** Beside [WANTED] on its page: "Budget up to $300". Null without a budget. */
    fun besideOnPage(listing: ListingDto): String? = budgetOf(listing)?.let { "Budget up to $it" }

    /** Both, for a screen reader. */
    fun spokenOnPage(listing: ListingDto): String? =
        "Wanted".takeIf { isIt(listing) }?.let { listOfNotNull(it, budgetOf(listing)?.let { most -> "budget up to $most" }).joinToString() }

    /** On a card or a row: "Budget: $300", or [WANTED]. Null for everything that is for sale. */
    fun onCard(listing: ListingDto): String? =
        WANTED.takeIf { isIt(listing) }?.let { budgetOf(listing)?.let { most -> "Budget: $most" } ?: it }

    /** On the map, as the website's pins. */
    fun onMap(listing: ListingDto): String? = WANTED.takeIf { isIt(listing) }

    /** What they would pay at most. Before this app's form asked for a budget, it saved that as the price. */
    fun amountOf(listing: ListingDto): Double? =
        listOf(listing.budgetMax, listing.price.takeIf { listing.isFree != true })
            .firstOrNull { it != null && it > 0 }
            .takeIf { isIt(listing) }

    /** In whole dollars: "$1,200". */
    private fun budgetOf(listing: ListingDto): String? =
        amountOf(listing)?.roundToLong()?.takeIf { it > 0 }?.let { "$" + NumberFormat.getIntegerInstance(Locale.US).format(it) }
}
