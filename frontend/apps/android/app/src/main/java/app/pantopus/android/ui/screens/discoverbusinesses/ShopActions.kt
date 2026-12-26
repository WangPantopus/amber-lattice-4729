package app.pantopus.android.ui.screens.discoverbusinesses

import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoveryItem
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto

// What a row of "Order, book & shop" leads with, and which of the page's intents it fits (nav simplification spec 2.1b,
// founder 2026-12-20). Read only from what the server says of the business: whether people can order from it, book it online
// or ask it for a quote, and the same for the items the words matched. What a business is called says none of that: a bakery
// that takes no orders is still a bakery. No answer is a no. Web's `doorwayIntents.ts` and iOS go by the same rule.

/** What the person came to do. One at a time, and a second tap shows everything again; "Open now" is a filter beside them. */
enum class ShopIntent(
    val id: String,
    val label: String,
    /** The nearby places not on Pantopus worth showing with it: what one takes isn't known, only what it is. */
    val groups: Set<String>,
) {
    Order("order", "Order pickup", setOf("food_drink", "coffee", "groceries", "shops")),
    Book("book", "Book a service", setOf("beauty", "fitness", "pets", "kids")),
    Quote("quote", "Ask for a quote", setOf("home_services")),
}

/** The action on a row; none is "View". */
enum class ShopAction(val words: String) {
    Order("Order"),
    SoldOut("Sold out"),
    Book("Book"),
    AskQuote("Ask quote"),
}

private val BusinessDiscoveryItem.canOrder: Boolean
    get() = takesOrders == true || matchedItems.orEmpty().any { it.isOrderable == true }

private val BusinessDiscoveryItem.canBook: Boolean
    get() = !bookingSlug.isNullOrBlank() || matchedItems.orEmpty().any { it.bookable == true }

private val BusinessDiscoveryItem.canQuote: Boolean
    get() = canAskQuote == true

internal fun BusinessDiscoveryItem.fits(intent: ShopIntent?): Boolean =
    when (intent) {
        ShopIntent.Order -> canOrder
        ShopIntent.Book -> canBook
        ShopIntent.Quote -> canQuote
        null -> true
    }

/** The picked intent's action where it fits, else ordering, booking, a quote. */
internal fun BusinessDiscoveryItem.leadAction(intent: ShopIntent?): ShopAction? {
    val toOrder = matchedItems.orEmpty().filter { it.isOrderable == true }
    return when {
        intent == ShopIntent.Book && canBook -> ShopAction.Book
        intent == ShopIntent.Quote && canQuote -> ShopAction.AskQuote
        canOrder && toOrder.isNotEmpty() && toOrder.all { it.inStock == false } -> ShopAction.SoldOut
        canOrder -> ShopAction.Order
        canBook -> ShopAction.Book
        canQuote -> ShopAction.AskQuote
        else -> null
    }
}

internal fun ItemSearchHitDto.fits(intent: ShopIntent?): Boolean =
    when (intent) {
        ShopIntent.Order -> isOrderable == true
        ShopIntent.Book -> bookable == true
        ShopIntent.Quote -> canAskQuote == true
        null -> true
    }

internal fun ItemSearchHitDto.leadAction(): ShopAction? =
    when {
        isOrderable == true -> if (inStock == false) ShopAction.SoldOut else ShopAction.Order
        bookable == true -> ShopAction.Book
        canAskQuote == true -> ShopAction.AskQuote
        else -> null
    }
