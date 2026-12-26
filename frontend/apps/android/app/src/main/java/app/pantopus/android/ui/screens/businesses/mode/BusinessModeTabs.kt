package app.pantopus.android.ui.screens.businesses.mode

import app.pantopus.android.ui.components.NavigationDrawerAccess
import app.pantopus.android.ui.components.NavigationDrawerDestination
import app.pantopus.android.ui.theme.PantopusIcon

// Business Mode (nav simplification spec 3.2, BRIEF R5 and R7): the five tabs a business's team works in, and each
// tab's sub-tabs. Every sub-tab is a screen the app already had, shown on the same rule as its old side-menu row (the
// row's launch key, the server's permission and the business's own switches), so a tab shows only while one of its
// sub-tabs does: a counter-only member (orders.manage + catalog.view, no finance.view) never sees Money (NAV-5).

/** A Business Mode tab; [key] is its route segment. */
enum class BusinessTab(
    val key: String,
    val label: String,
    val icon: PantopusIcon,
) {
    Home("home", "Home", PantopusIcon.LayoutGrid),
    Orders("orders", "Orders", PantopusIcon.ShoppingBag),
    Catalog("catalog", "Catalog", PantopusIcon.Tag),
    Money("money", "Money", PantopusIcon.Wallet),
    Customers("customers", "Customers", PantopusIcon.Users),
    ;

    companion object {
        fun of(key: String?): BusinessTab? = entries.firstOrNull { it.key == key }
    }
}

/** A sub-tab inside a tab, with the old menu rows whose rule shows it (any one of them), and [permission] when it asks for more. */
enum class BusinessSub(
    val tab: BusinessTab,
    val key: String,
    val label: String,
    val rows: List<NavigationDrawerDestination>,
    val permission: String? = null,
) {
    // Orders · Bookings · Crew Days · Quotes · Inbox (R7).
    Orders(BusinessTab.Orders, "orders", "Orders", listOf(NavigationDrawerDestination.BusinessOrders)),
    Bookings(BusinessTab.Orders, "bookings", "Bookings", listOf(NavigationDrawerDestination.BusinessBookings)),
    CrewDays(BusinessTab.Orders, "crew-days", "Crew Days", listOf(NavigationDrawerDestination.BusinessCrewDays)),
    Quotes(BusinessTab.Orders, "quotes", "Quotes", listOf(NavigationDrawerDestination.BusinessQuotes)),
    Inbox(BusinessTab.Orders, "inbox", "Inbox", listOf(NavigationDrawerDestination.BusinessInbox)),

    // Items & stock · Hours & booking · Registers (R7).
    Items(BusinessTab.Catalog, "items", "Items & stock", listOf(NavigationDrawerDestination.BusinessCatalog)),
    Hours(
        BusinessTab.Catalog,
        "hours",
        "Hours & booking",
        listOf(NavigationDrawerDestination.BusinessLocations, NavigationDrawerDestination.BusinessBookingSetup),
    ),

    // The server lists a business's registers only to someone who may change its catalog, as the web shows them.
    Registers(
        BusinessTab.Catalog,
        "registers",
        "Registers",
        listOf(NavigationDrawerDestination.BusinessCatalog),
        permission = "catalog.edit",
    ),

    // Money: the Money hub while it is on, Invoices and Payments while it is off, as the menu had them.
    Money(BusinessTab.Money, "money", "Money", listOf(NavigationDrawerDestination.BusinessMoney)),
    Invoices(BusinessTab.Money, "invoices", "Invoices", listOf(NavigationDrawerDestination.BusinessInvoices)),
    Payments(BusinessTab.Money, "payments", "Payments", listOf(NavigationDrawerDestination.BusinessPayments)),

    // Customers · Reviews · Loyalty & Offers · Insights (R7).
    Customers(BusinessTab.Customers, "customers", "Customers", listOf(NavigationDrawerDestination.BusinessCustomers)),
    Reviews(BusinessTab.Customers, "reviews", "Reviews", listOf(NavigationDrawerDestination.BusinessReviews)),
    Loyalty(
        BusinessTab.Customers,
        "loyalty",
        "Loyalty & Offers",
        listOf(
            NavigationDrawerDestination.BusinessPunchCard,
            NavigationDrawerDestination.BusinessMailOffers,
            NavigationDrawerDestination.BusinessScanCoupon,
        ),
    ),
    Insights(BusinessTab.Customers, "insights", "Insights", listOf(NavigationDrawerDestination.BusinessInsights)),
    ;

    companion object {
        fun of(
            tab: BusinessTab,
            key: String?,
        ): BusinessSub? = entries.firstOrNull { it.tab == tab && it.key == key }
    }
}

/** A row shows in Business Mode as it showed in the menu: its launch key and its rule in this business. */
fun NavigationDrawerDestination.showsIn(access: NavigationDrawerAccess?): Boolean = isAvailableAtLaunch && isAllowedBy(access)

/** The sub-tabs [tab] shows for [access] (null until the menu's read answers: only what every member may open). */
fun BusinessTab.subs(access: NavigationDrawerAccess?): List<BusinessSub> =
    BusinessSub.entries.filter { sub ->
        sub.tab == this && sub.rows.any { it.showsIn(access) } && (sub.permission == null || access?.business(sub.permission) == true)
    }

/** The page a tab opens on: its first, except that Crew Days is opened only by asking for it, while there is another. */
fun List<BusinessSub>.landing(): BusinessSub? = firstOrNull { it != BusinessSub.CrewDays } ?: firstOrNull()

/** The tabs the bar shows: Home always, each other tab while one of its sub-tabs shows. */
fun businessTabs(access: NavigationDrawerAccess?): List<BusinessTab> =
    BusinessTab.entries.filter { tab -> tab == BusinessTab.Home || tab.subs(access).isNotEmpty() }

/** Words that make a business one with a menu, wherever they stand in a category ("Coffee shop", "Food & drink"). */
private val FOOD_WORDS =
    Regex(
        "food|baker|cafe|café|coffee|restaurant|catering|pizz|bistro|\\b(deli|bar|brewery|juice|dessert|ice cream)\\b",
        RegexOption.IGNORE_CASE,
    )

/**
 * The Catalog screen's title (R7): `Menu & Hours` for a food, bakery or cafe business, `Catalog & Services` otherwise;
 * the tab keeps its short label. "deli" and "bar" count as whole words only ("Delivery" and "Barber" have no menu).
 */
fun catalogTitle(categories: List<String>): String {
    val food = categories.any { FOOD_WORDS.containsMatchIn(it.replace('_', ' ').replace('-', ' ')) }
    return if (food) "Menu & Hours" else "Catalog & Services"
}
