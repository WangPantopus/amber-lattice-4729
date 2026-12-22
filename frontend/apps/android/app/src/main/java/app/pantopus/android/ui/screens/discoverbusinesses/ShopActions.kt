package app.pantopus.android.ui.screens.discoverbusinesses

import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoveryItem
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto

// What a row of "Order, book & shop" leads with, and which of the page's intents it fits (nav simplification spec 2.1b,
// founder 2026-12-20: never "View" while something better is known). Read only from what the search already says: the
// items the words matched, the kinds of its featured items, its categories, and whether it takes jobs. Web's
// `doorwayIntents.ts` and iOS go by the same words. "deli" and "market" are whole words: "Delivery & errands", "Marketing"
// and "Remodeling" have no menu.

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

private val ORDER_KINDS = setOf("menu_item", "product")
private val BOOK_KINDS = setOf("service", "class", "membership")
private val ORDER_WORDS =
    Regex("food|baker|cafe|café|coffee|restaurant|grocery|catering|\\bdeli\\b|pizza|\\b(?:super)?markets?\\b|goods|retail|shop|store")
private val BOOK_WORDS =
    Regex(
        "beauty|salon|barber|hair|nail|fitness|gym|yoga|massage|spa|tutor|lesson|photograph|pet|groom|child|clean|personal",
    )
private val QUOTE_WORDS =
    Regex(
        "plumb|electric|handyman|lawn|landscap|moving|mover|home services|roof|paint|repair|contractor|hvac|construction|" +
            "remodel|tech",
    )

private val BusinessDiscoveryItem.kinds: List<String>
    get() = matchedItems.orEmpty().mapNotNull { it.kind } + catalogPreview.mapNotNull { it.kind }

/** Its categories and type as plain words ("home_services" is "home services"). */
private val BusinessDiscoveryItem.saysOfItself: String
    get() = (categories + businessType.orEmpty()).joinToString(" ").lowercase().replace('_', ' ').replace('-', ' ')

private val BusinessDiscoveryItem.takesOrders: Boolean
    get() =
        matchedItems.orEmpty().any { it.isOrderable == true } || kinds.any { it in ORDER_KINDS } ||
            ORDER_WORDS.containsMatchIn(saysOfItself)

private val BusinessDiscoveryItem.takesBookings: Boolean
    get() =
        matchedItems.orEmpty().any { it.bookable == true } || kinds.any { it in BOOK_KINDS } ||
            BOOK_WORDS.containsMatchIn(saysOfItself)

private val BusinessDiscoveryItem.givesQuotes: Boolean
    get() = acceptsGigs || "service" in kinds || QUOTE_WORDS.containsMatchIn(saysOfItself)

internal fun BusinessDiscoveryItem.fits(intent: ShopIntent?): Boolean =
    when (intent) {
        ShopIntent.Order -> takesOrders
        ShopIntent.Book -> takesBookings
        ShopIntent.Quote -> givesQuotes
        null -> true
    }

/** The picked intent's action where it fits, else ordering, booking, a quote. */
internal fun BusinessDiscoveryItem.leadAction(intent: ShopIntent?): ShopAction? {
    val toOrder = matchedItems.orEmpty().filter { it.isOrderable == true }
    return when {
        intent == ShopIntent.Book && takesBookings -> ShopAction.Book
        intent == ShopIntent.Quote && givesQuotes -> ShopAction.AskQuote
        takesOrders && toOrder.isNotEmpty() && toOrder.all { it.inStock == false } -> ShopAction.SoldOut
        takesOrders -> ShopAction.Order
        takesBookings -> ShopAction.Book
        givesQuotes -> ShopAction.AskQuote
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
