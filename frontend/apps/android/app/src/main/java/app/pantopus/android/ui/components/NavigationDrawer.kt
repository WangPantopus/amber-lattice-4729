@file:Suppress("MagicNumber", "LongMethod", "UnusedPrivateMember", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.components

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.screens.place.taxappeal.TAX_APPEAL_TAGLINE
import app.pantopus.android.ui.screens.place.taxappeal.TAX_APPEAL_TITLE
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTheme
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// §1C-b — Context-aware navigation drawer (LAUNCHER variant / Option A).
// Design: docs/design/new/Navigation Drawer - Launcher.html
//         (+ nav-drawer-launcher-frames.jsx)
//
// A Material 3 ModalNavigationDrawer body. The context pill drops down the
// switcher (founder, 2026-12-03; the original design's "Switcher expanded"
// frame in docs/design/new/nav-drawer-frames.jsx): Personal, each of the
// person's Homes and Businesses, then "Add a home" / "List a business". The body rows dispatch semantic destinations the host
// (RootTabScreen) maps to existing routes, for the context picked.

// MARK: - Models

/** The active hub context the drawer renders for. */
sealed interface NavigationDrawerContext {
    data class Personal(val name: String) : NavigationDrawerContext

    data class Home(val id: String, val title: String, val subtitle: String) : NavigationDrawerContext

    data class Business(val id: String, val title: String, val subtitle: String) : NavigationDrawerContext
}

/** Identity pillar tint applied to the context header. */
enum class NavigationDrawerPillar { Personal, Home, Business }

/**
 * A semantic destination dispatched when a row is tapped. The host maps each
 * onto an existing route; every row opens a built screen. Home / Business
 * destinations read the active id from [NavigationDrawerContext]: one row per
 * screen of the Home or Business picked in the switcher (founder, 2026-12-04).
 */
enum class NavigationDrawerDestination {
    // Personal. ToPay: what the person owes, invoices from businesses and requests from people (money loop, Dec 3).
    ToPay,

    /** What Pantopus does for the person (`taken_care_of`, 2026-12-24): the "Taken care of" page. */
    TakenCareOf,

    /** What the person booked (founder, 2026-12-08), while online booking is on. */
    MyBookings,

    /** Everything the person has with businesses: orders, bookings, quotes and their receipts. */
    MyOrders,

    /** Your Crew Days: one crew serving several homes on a street, each booked and paid on its own. */
    CrewDays,

    /** Wave D: the person's pickup orders, each with its code. */
    PickupOrders,

    /** Wave 1: the person's punch cards and gift cards. */
    Rewards,

    /** Nav simplification (spec 2.1b): the Order, book & shop doorway (the business map and search behind it). */
    OrderBookShop,

    /** What people sell themselves, and the open tasks (founder, 2026-12-27), each while its launch key is on. */
    Marketplace,
    OpenTasks,

    /** Nav simplification (spec 2.1): the Create or ask sheet, the same as the `+` on Today and Pulse. */
    PostOrAsk,

    /** The assistant's own thread, the one the list of chats opens (founder, 2027-01-01). */
    AskPantopus,
    MyHomes,
    MyBusinesses,
    Connections,
    Mailbox,
    ProfileAndPrivacy,
    BeaconUpdates,
    Search,
    DiscoverNeighbors,

    /** The business map (founder, 2026-12-09): shown only while the server switch `business_map` is on for the person. */
    DiscoverBusinesses,
    MyBeacon,
    MyListings,
    MyPulse,
    Scheduling,
    SupportTrains,
    MyTasks,
    MyBids,
    OffersAndBids,
    PostTask,
    WalletAndPayments,

    /** Whether the county values a home too high, and what its owner can do (founder, 2026-12-26). */
    TaxAppeal,
    Settings,
    HelpSupport,

    // Home
    HomeProperty,
    HomeOverview,

    /** "Your home's record": what the county's records and federal maps hold. */
    HomeRecord,
    HomeTasks,
    HomeIssues,

    /** The maintenance log (`GET /api/homes/:id/maintenance`), apart from Issues. */
    HomeMaintenance,
    HomeBills,
    HomeMembers,
    HomeOwners,
    HomeMailbox,
    HomePackages,
    HomeDocuments,
    HomeEmergency,
    HomeAccessCodes,
    HomeGuestPasses,
    HomePets,
    HomeCalendar,
    HomePolls,
    HomeSettings,

    // Business
    BusinessOverview,
    BusinessProfileRow,

    /** "Your business file" (`business_file`). */
    BusinessFile,
    BusinessLocations,
    BusinessCatalog,

    /** Wave D: the business's live order queue, for a person with `orders.manage`. */
    BusinessOrders,

    /** The business's Crew Days, for anyone on its team: the server says what each may do on a day. */
    BusinessCrewDays,

    /** Wave 1: the business's punch card. */
    BusinessPunchCard,
    BusinessPages,

    /** The business's inbox: its conversations and the posts that mention it. */
    BusinessInbox,

    /** The bookings of the business the menu is on (founder, 2026-12-08), while online booking is on. */
    BusinessBookings,

    /** How it is booked: its services, its team's hours, packages and booking rules, while online booking is on. */
    BusinessBookingSetup,

    /** Business Insights. */
    BusinessInsights,

    /** People you know: everyone who has paid, booked or asked for a quote. */
    BusinessCustomers,

    /** Mail campaigns, and the coupon scanner, while `business_mail_campaigns` is on. */
    BusinessMailOffers,
    BusinessScanCoupon,
    BusinessReviews,

    /** Every quote the business sent, by where it stands. */
    BusinessQuotes,

    /** Who on the team did what. */
    BusinessActivity,
    BusinessPostTask,
    BusinessTeam,

    /** The Money hub, while one of its switches is on (it gathers invoices, the statement and payouts). */
    BusinessMoney,
    BusinessInvoices,
    BusinessPayments,
    BusinessLegal,

    /** The page editor: the profile's fields, publishing and closing the business. */
    BusinessSettings,

    /** The switcher's "Add a business": the create-a-business flow. */
    CreateBusiness,
    ;

    /**
     * Launch cut (2026-09-27): false when the row opens a feature hidden for
     * the first launch; a row serving two cut features needs both on.
     */
    val isAvailableAtLaunch: Boolean
        get() =
            when (this) {
                // Launch cut #1 (Beacon); the owner's Beacon is #2 (Personas) too.
                BeaconUpdates -> LaunchFeatures.beacon
                MyBeacon -> LaunchFeatures.beacon && LaunchFeatures.personas
                // Launch cut #3 (Marketplace).
                MyListings, Marketplace -> LaunchFeatures.marketplace
                // Launch cut #4 (Open Gigs): bids, gig offers and open task posting. My Tasks (the gigs
                // you posted) is off in the menu too (founder, 2026-11-17); the home's own Tasks row stays.
                OpenTasks, MyTasks, MyBids, OffersAndBids, PostTask, BusinessPostTask -> LaunchFeatures.openGigs
                // Launch cuts #6/#4/#3: the Discover hub browses businesses, open tasks and listings.
                DiscoverNeighbors -> LaunchFeatures.businessDirectory && LaunchFeatures.openGigs && LaunchFeatures.marketplace
                // Launch cut #7 (Household extras): bills, package tracking, pets and polls.
                HomeBills, HomePackages, HomePets, HomePolls -> LaunchFeatures.householdExtras
                // Launch cut #5 (Public scheduling).
                MyBookings, Scheduling, BusinessBookings, BusinessBookingSetup -> LaunchFeatures.publicScheduling
                // Launch cuts #7 + #5: the home calendar carries scheduling tools (its route needs both).
                HomeCalendar -> LaunchFeatures.householdExtras && LaunchFeatures.publicScheduling
                // Launch cut #10 (Mailbox): the personal and home mailbox rows.
                Mailbox, HomeMailbox -> LaunchFeatures.mailbox
                else -> true
            }

    /**
     * The person may open this row's screen in the Home or Business the menu is on: the web sidebar's rule for it,
     * read from [access] (null until the menu has read it, which shows only the rows every member may open).
     */
    fun isAllowedBy(access: NavigationDrawerAccess?): Boolean {
        homePermissions[this]?.let { anyOf -> return anyOf.any { access?.home(it) == true } }
        if (access != null && !isSwitchedOn(access)) return false
        businessPermissions[this]?.let { anyOf -> return anyOf.any { access?.business(it) == true } }
        return when (this) {
            HomeRecord -> access?.hasAccess == true
            BusinessPayments -> access?.hasAccess == true && access.isOwner
            // Personal rows, the overviews, Home Settings (it offers each member what they may change), and the
            // business rows every member may open.
            else -> true
        }
    }

    /** The server's own switches for a Business row's screen. */
    private fun isSwitchedOn(known: NavigationDrawerAccess): Boolean =
        when (this) {
            BusinessFile -> known.businessFileOn
            // Money gathers invoices and payouts while it is on; Invoices and Payments give way to it.
            BusinessMoney -> known.moneyHubOn
            BusinessInvoices, BusinessPayments -> !known.moneyHubOn
            BusinessInsights, BusinessCustomers -> known.insightsOn
            BusinessMailOffers, BusinessScanCoupon -> known.mailOffersOn
            BusinessOrders -> known.takesOrders
            BusinessPunchCard -> known.punchCardOn
            else -> true
        }
}

/** The Home rows a verified member sees while holding any one of these (the web's `shared && can(…)`). */
private val homePermissions: Map<NavigationDrawerDestination, List<String>> =
    mapOf(
        NavigationDrawerDestination.HomeProperty to listOf("home.view"),
        NavigationDrawerDestination.HomeTasks to listOf("tasks.view"),
        NavigationDrawerDestination.HomeIssues to listOf("maintenance.view"),
        NavigationDrawerDestination.HomeMaintenance to listOf("maintenance.view"),
        NavigationDrawerDestination.HomeBills to listOf("finance.view"),
        NavigationDrawerDestination.HomeMembers to listOf("members.view"),
        NavigationDrawerDestination.HomeOwners to listOf("ownership.view"),
        NavigationDrawerDestination.HomeMailbox to listOf("mailbox.view"),
        NavigationDrawerDestination.HomePackages to listOf("packages.view"),
        NavigationDrawerDestination.HomeDocuments to listOf("docs.view"),
        NavigationDrawerDestination.HomeEmergency to listOf("emergency.view"),
        NavigationDrawerDestination.HomeAccessCodes to listOf("access.view_wifi", "access.view_codes"),
        NavigationDrawerDestination.HomeGuestPasses to listOf("members.manage"),
        NavigationDrawerDestination.HomePets to listOf("home.view"),
        NavigationDrawerDestination.HomeCalendar to listOf("calendar.view"),
        NavigationDrawerDestination.HomePolls to listOf("home.view"),
    )

/** The Business rows shown for any one of these (the owner holds all). */
private val businessPermissions: Map<NavigationDrawerDestination, List<String>> =
    mapOf(
        // The inbox's rooms answer only people who may answer for the business. The server lists `inbox.reply` for
        // exactly those (`GET /api/businesses/:id/me`), so the row never opens on a refusal.
        NavigationDrawerDestination.BusinessInbox to listOf("inbox.reply"),
        NavigationDrawerDestination.BusinessOrders to listOf("orders.manage"),
        NavigationDrawerDestination.BusinessPunchCard to listOf("catalog.view", "orders.manage"),
        NavigationDrawerDestination.BusinessPostTask to listOf("gigs.post"),
        NavigationDrawerDestination.BusinessTeam to listOf("team.view"),
        NavigationDrawerDestination.BusinessLegal to listOf("sensitive.view"),
        NavigationDrawerDestination.BusinessSettings to listOf("profile.edit"),
        NavigationDrawerDestination.BusinessBookingSetup to listOf("bookings.manage"),
        NavigationDrawerDestination.BusinessReviews to listOf("reviews.view", "reviews.respond"),
        NavigationDrawerDestination.BusinessQuotes to listOf("quotes.manage", "finance.view"),
        NavigationDrawerDestination.BusinessActivity to listOf("team.manage"),
        NavigationDrawerDestination.BusinessFile to listOf("profile.edit"),
        NavigationDrawerDestination.BusinessMoney to listOf("finance.view"),
        NavigationDrawerDestination.BusinessInvoices to listOf("finance.view"),
        NavigationDrawerDestination.BusinessInsights to listOf("insights.view"),
        NavigationDrawerDestination.BusinessCustomers to listOf("insights.view"),
        NavigationDrawerDestination.BusinessMailOffers to listOf("ads.view"),
        // Who may redeem a mail coupon at the counter, as the server lists them.
        NavigationDrawerDestination.BusinessScanCoupon to listOf("ads.view", "finance.view", "inbox.reply"),
    )

/** A Home or Business the switcher lists. */
data class NavigationDrawerSwitchTarget(
    val id: String,
    val title: String,
    val subtitle: String,
    /** A business's categories (Business Mode's Catalog title: `Menu & Hours` or `Catalog & Services`). */
    val categories: List<String> = emptyList(),
    /** A business's logo; null: its initials. */
    val pictureUrl: String? = null,
    /** A business's page is live; null when the server doesn't say. */
    val isPublished: Boolean? = null,
) {
    companion object {
        /** A business that a link opened before the person's businesses could be read; its name follows with them. */
        fun unread(businessId: String) = NavigationDrawerSwitchTarget(id = businessId, title = "Your business", subtitle = "Business")
    }
}

/** What a tap in the switcher asks the host for. */
sealed interface NavigationDrawerSwitchChoice {
    data object Personal : NavigationDrawerSwitchChoice

    data class Home(val target: NavigationDrawerSwitchTarget) : NavigationDrawerSwitchChoice

    data class Business(val target: NavigationDrawerSwitchTarget) : NavigationDrawerSwitchChoice

    data object AddHome : NavigationDrawerSwitchChoice

    data object AddBusiness : NavigationDrawerSwitchChoice
}

/** `navDrawer.switch.<slug>`: personal, home-<id>, business-<id>, add-home, add-business (iOS's identifiers match). */
fun NavigationDrawerSwitchChoice.slug(): String =
    when (this) {
        NavigationDrawerSwitchChoice.Personal -> "personal"
        is NavigationDrawerSwitchChoice.Home -> "home-${target.id}"
        is NavigationDrawerSwitchChoice.Business -> "business-${target.id}"
        NavigationDrawerSwitchChoice.AddHome -> "add-home"
        NavigationDrawerSwitchChoice.AddBusiness -> "add-business"
    }

/** The switcher's rows: is this the context the menu is on? */
fun NavigationDrawerContext.isPicked(choice: NavigationDrawerSwitchChoice): Boolean =
    when (choice) {
        NavigationDrawerSwitchChoice.Personal -> this is NavigationDrawerContext.Personal
        is NavigationDrawerSwitchChoice.Home -> this is NavigationDrawerContext.Home && id == choice.target.id
        is NavigationDrawerSwitchChoice.Business -> this is NavigationDrawerContext.Business && id == choice.target.id
        else -> false
    }

/**
 * A full-width menu row. [slug] drives the `navDrawer.item.<slug>` test tag; [count], when above zero, is drawn beside
 * the label (`navDrawer.item.<slug>.count`).
 */
data class NavigationDrawerItem(
    val slug: String,
    val icon: PantopusIcon,
    val label: String,
    val isActive: Boolean,
    val destination: NavigationDrawerDestination,
    val count: Int = 0,
    /**
     * Rows one tap opens under this one (Business Mode's setup rows that hold two screens, R7); each keeps its own
     * gate. With one left it opens directly; with none the row isn't drawn.
     */
    val children: List<NavigationDrawerItem> = emptyList(),
    /** What the row is for, on a line under its name. */
    val hint: String? = null,
)

/**
 * A labelled group of rows. `overline == null` renders the leading group. [folded]: drawn inside the personal menu's
 * collapsed More group (BRIEF R3) instead of under its own overline.
 */
data class NavigationDrawerSection(
    val id: String,
    val overline: String?,
    val items: List<NavigationDrawerItem>,
    val folded: Boolean = false,
)

/**
 * The personal menu's sections that fold into More (nav simplification, BRIEF R3): every row the spec's DO / ACTIVITY /
 * MY PLACES table doesn't name keeps its gate and is one tap away there.
 */
private val PERSONAL_MORE_SECTIONS = setOf("discover", "your-stuff")

/** The person's own counts the personal menu reads (null: not read yet, the rows keep their usual words). */
data class NavigationDrawerPersonalCounts(
    /** Orders on their way and rewards ready, beside "Orders, bookings & rewards". */
    val activity: Int = 0,
    /** The person's Homes: "Add your home" at zero. */
    val homes: Int? = null,
    /** The person's Businesses: "List your business" at zero. */
    val businesses: Int? = null,
    /** What Pantopus is taking care of, beside "Taken care of"; null leaves the row out (`taken_care_of` is off). */
    val takenCare: Int? = null,
    /** The person has a Support Train going: its row shows under Activity instead of in More (BRIEF R3). */
    val supportTrainActive: Boolean = false,
)

// MARK: - Projection (pure — mirrors iOS NavigationDrawerViewModel)

/**
 * Kebab-cases a label into the `navDrawer.item.<slug>` suffix. Mirrors the iOS
 * `NavigationDrawerViewModel.slug` helper verbatim so the tag contract matches.
 */
fun navDrawerSlug(label: String): String =
    label
        .replace("&", "and")
        .lowercase()
        .split(Regex("[^a-z0-9]+"))
        .filter { it.isNotEmpty() }
        .joinToString("-")

fun NavigationDrawerContext.pillar(): NavigationDrawerPillar =
    when (this) {
        is NavigationDrawerContext.Personal -> NavigationDrawerPillar.Personal
        is NavigationDrawerContext.Home -> NavigationDrawerPillar.Home
        is NavigationDrawerContext.Business -> NavigationDrawerPillar.Business
    }

fun NavigationDrawerContext.headerTitle(): String =
    when (this) {
        is NavigationDrawerContext.Personal -> "Personal"
        is NavigationDrawerContext.Home -> title
        is NavigationDrawerContext.Business -> title
    }

fun NavigationDrawerContext.headerSubtitle(): String =
    when (this) {
        is NavigationDrawerContext.Personal -> name.ifBlank { "You" }
        is NavigationDrawerContext.Home -> subtitle
        is NavigationDrawerContext.Business -> subtitle
    }

fun NavigationDrawerContext.showsBackToHub(): Boolean = this !is NavigationDrawerContext.Personal

private fun item(
    icon: PantopusIcon,
    label: String,
    destination: NavigationDrawerDestination,
    active: Boolean = false,
): NavigationDrawerItem =
    NavigationDrawerItem(
        slug = navDrawerSlug(label),
        icon = icon,
        label = label,
        isActive = active,
        destination = destination,
    )

/**
 * [toPayCount]: how many requests the person has not paid yet, drawn beside "To pay" when above zero. [access]: what
 * the person may open in the Home or Business the menu is on (null until read).
 */
fun NavigationDrawerContext.sections(
    toPayCount: Int = 0,
    access: NavigationDrawerAccess? = null,
    businessMap: Boolean = false,
    rewards: Boolean = false,
    counts: NavigationDrawerPersonalCounts = NavigationDrawerPersonalCounts(),
): List<NavigationDrawerSection> {
    val personal = this is NavigationDrawerContext.Personal
    return when (this) {
        is NavigationDrawerContext.Personal -> personalSections
        is NavigationDrawerContext.Home -> homeSections
        is NavigationDrawerContext.Business -> businessSections
    }.mapNotNull { section ->
        // Launch cut (2026-09-27): rows into hidden features are dropped, and so are rows the person may not open in
        // this Home or Business; a section left without rows goes too.
        section.items
            .mapNotNull { it.withShownChildren(access) }
            .filter { it.children.isNotEmpty() || (it.destination.isAvailableAtLaunch && it.destination.isAllowedBy(access)) }
            // The business map's row follows its server switch, whatever the build key `business_directory` says.
            .filter { it.destination != NavigationDrawerDestination.DiscoverBusinesses || businessMap }
            // "Taken care of": only while its server switch is on for the person.
            .filter { it.destination != NavigationDrawerDestination.TakenCareOf || counts.takenCare != null }
            // Punch cards and gift cards: only from a server that has them.
            .filter { it.destination != NavigationDrawerDestination.Rewards || rewards }
            .map { it.counted(toPayCount, counts) }
            .let { items -> if (personal) items.supportTrainPlaced(section.id, counts.supportTrainActive) else items }
            .takeIf { it.isNotEmpty() }
            ?.let { items -> section.copy(items = items, folded = personal && section.id in PERSONAL_MORE_SECTIONS) }
    }
}

/** A row's children filtered by their own gates: none left drops the row, one left becomes the row's destination. */
private fun NavigationDrawerItem.withShownChildren(access: NavigationDrawerAccess?): NavigationDrawerItem? {
    if (children.isEmpty()) return this
    val shown = children.filter { it.destination.isAvailableAtLaunch && it.destination.isAllowedBy(access) }
    return when (shown.size) {
        0 -> null
        1 -> copy(destination = shown.single().destination, children = emptyList())
        else -> copy(children = shown)
    }
}

/** Support Trains: under Activity while the person has one going, else in More with the other rows (BRIEF R3). */
private fun List<NavigationDrawerItem>.supportTrainPlaced(
    sectionId: String,
    active: Boolean,
): List<NavigationDrawerItem> =
    when {
        sectionId == "activity" && active -> this + item(PantopusIcon.Utensils, "Support Trains", NavigationDrawerDestination.SupportTrains)
        sectionId == "your-stuff" && active -> filterNot { it.destination == NavigationDrawerDestination.SupportTrains }
        else -> this
    }

/** A personal row's number and, for My Homes and My Businesses at zero, the words that start one (spec 2.2). */
private fun NavigationDrawerItem.counted(
    toPayCount: Int,
    counts: NavigationDrawerPersonalCounts,
): NavigationDrawerItem =
    when (destination) {
        // What the person owes is in Pay & Wallet now (its To pay card), so the number is there.
        NavigationDrawerDestination.ToPay, NavigationDrawerDestination.WalletAndPayments -> copy(count = toPayCount.coerceAtLeast(0))
        NavigationDrawerDestination.TakenCareOf -> copy(count = (counts.takenCare ?: 0).coerceAtLeast(0))
        NavigationDrawerDestination.MyOrders -> copy(count = counts.activity.coerceAtLeast(0))
        NavigationDrawerDestination.MyHomes -> if (counts.homes == 0) relabel("Add your home") else this
        NavigationDrawerDestination.MyBusinesses -> if (counts.businesses == 0) relabel("List your business") else this
        else -> this
    }

private fun NavigationDrawerItem.relabel(label: String): NavigationDrawerItem = copy(label = label, slug = navDrawerSlug(label))

// Nav simplification (spec 2.2, the founder's exact order): what a person can do right now leads (NAV-1), then the one
// Activity hub, then their places; every other row folds into More (BRIEF R3), above the Settings | Help footer.
// To pay, My Orders, Rewards, Orders & receipts and My bookings are segments of "Orders, bookings & rewards" (and To
// pay is Pay & Wallet's card); Mailbox and Profile & Privacy are bottom tabs (NAV-3), Privacy also in Settings.
private val personalSections: List<NavigationDrawerSection> =
    listOf(
        NavigationDrawerSection(
            id = "do",
            overline = "Do",
            items =
                listOf(
                    item(PantopusIcon.Store, "Order, book & shop", NavigationDrawerDestination.OrderBookShop),
                    item(PantopusIcon.Tag, "Marketplace", NavigationDrawerDestination.Marketplace),
                    item(PantopusIcon.Briefcase, "Tasks", NavigationDrawerDestination.OpenTasks),
                    item(PantopusIcon.PlusCircle, "Post or ask", NavigationDrawerDestination.PostOrAsk),
                    item(PantopusIcon.Sparkles, "Ask Pantopus", NavigationDrawerDestination.AskPantopus),
                    item(PantopusIcon.Wallet, "Pay & Wallet", NavigationDrawerDestination.WalletAndPayments),
                    item(PantopusIcon.Scale, TAX_APPEAL_TITLE, NavigationDrawerDestination.TaxAppeal).copy(hint = TAX_APPEAL_TAGLINE),
                ),
        ),
        NavigationDrawerSection(
            id = "activity",
            overline = "Activity",
            items =
                listOf(
                    // First in Activity while `taken_care_of` is on (founder, 2026-12-24).
                    item(PantopusIcon.Sparkles, "Taken care of", NavigationDrawerDestination.TakenCareOf),
                    item(PantopusIcon.ShoppingBag, "Orders, bookings & rewards", NavigationDrawerDestination.MyOrders),
                    item(PantopusIcon.CalendarDays, "Crew Days", NavigationDrawerDestination.CrewDays),
                ),
        ),
        NavigationDrawerSection(
            id = "my-places",
            overline = "My places",
            items =
                listOf(
                    item(PantopusIcon.Home, "My Homes", NavigationDrawerDestination.MyHomes),
                    item(PantopusIcon.Building2, "My Businesses", NavigationDrawerDestination.MyBusinesses),
                    item(PantopusIcon.Users, "Connections", NavigationDrawerDestination.Connections),
                ),
        ),
        NavigationDrawerSection(
            id = "discover",
            overline = "Discover",
            items =
                listOf(
                    item(PantopusIcon.Rss, "Beacon Updates", NavigationDrawerDestination.BeaconUpdates),
                    item(PantopusIcon.Search, "Search", NavigationDrawerDestination.Search),
                    item(PantopusIcon.Compass, "Discover people", NavigationDrawerDestination.DiscoverNeighbors),
                ),
        ),
        NavigationDrawerSection(
            id = "your-stuff",
            overline = "Your Stuff",
            items =
                listOf(
                    item(PantopusIcon.Radio, "My Beacon", NavigationDrawerDestination.MyBeacon),
                    item(PantopusIcon.Tag, "My Listings", NavigationDrawerDestination.MyListings),
                    item(PantopusIcon.CalendarClock, "Scheduling", NavigationDrawerDestination.Scheduling),
                    item(PantopusIcon.FileText, "My Pulse", NavigationDrawerDestination.MyPulse),
                    item(PantopusIcon.Utensils, "Support Trains", NavigationDrawerDestination.SupportTrains),
                    item(PantopusIcon.ListChecks, "My Tasks", NavigationDrawerDestination.MyTasks),
                    item(PantopusIcon.Hand, "My Bids", NavigationDrawerDestination.MyBids),
                    item(PantopusIcon.Gavel, "Offers & Bids", NavigationDrawerDestination.OffersAndBids),
                    item(PantopusIcon.PlusCircle, "Post Task", NavigationDrawerDestination.PostTask),
                ),
        ),
    )

private val homeSections: List<NavigationDrawerSection> =
    listOf(
        NavigationDrawerSection(
            id = "home",
            overline = null,
            items =
                listOf(
                    item(PantopusIcon.Info, "Property Details", NavigationDrawerDestination.HomeProperty),
                    item(PantopusIcon.BarChart3, "Overview", NavigationDrawerDestination.HomeOverview, active = true),
                    item(PantopusIcon.Landmark, "Home Record", NavigationDrawerDestination.HomeRecord),
                    item(PantopusIcon.CheckCircle, "Tasks", NavigationDrawerDestination.HomeTasks),
                    item(PantopusIcon.Wrench, "Issues", NavigationDrawerDestination.HomeIssues),
                    item(PantopusIcon.Hammer, "Maintenance", NavigationDrawerDestination.HomeMaintenance),
                    item(PantopusIcon.CreditCard, "Bills", NavigationDrawerDestination.HomeBills),
                    item(PantopusIcon.Users, "Members", NavigationDrawerDestination.HomeMembers),
                    item(PantopusIcon.UserCheck, "Owners", NavigationDrawerDestination.HomeOwners),
                    item(PantopusIcon.Mail, "Mailbox", NavigationDrawerDestination.HomeMailbox),
                ),
        ),
        NavigationDrawerSection(
            id = "more",
            overline = "More",
            items =
                listOf(
                    item(PantopusIcon.Package, "Packages", NavigationDrawerDestination.HomePackages),
                    item(PantopusIcon.FileText, "Documents", NavigationDrawerDestination.HomeDocuments),
                    item(PantopusIcon.AlertTriangle, "Emergency", NavigationDrawerDestination.HomeEmergency),
                    item(PantopusIcon.KeyRound, "Access Codes", NavigationDrawerDestination.HomeAccessCodes),
                    item(PantopusIcon.Ticket, "Guest Passes", NavigationDrawerDestination.HomeGuestPasses),
                    item(PantopusIcon.PawPrint, "Pets", NavigationDrawerDestination.HomePets),
                    item(PantopusIcon.CalendarDays, "Calendar", NavigationDrawerDestination.HomeCalendar),
                    item(PantopusIcon.Vote, "Polls", NavigationDrawerDestination.HomePolls),
                ),
        ),
        NavigationDrawerSection(
            id = "settings",
            overline = "Settings",
            items =
                listOf(
                    item(PantopusIcon.SlidersHorizontal, "Home Settings", NavigationDrawerDestination.HomeSettings),
                ),
        ),
    )

// Business Mode (nav simplification spec 3.3, R7): the business's daily work is in its five tabs, so its menu is the
// setup: `← Back to Personal` on top, then these rows. Every row of the old business menu is in a tab or here.
private val businessSections: List<NavigationDrawerSection> =
    listOf(
        NavigationDrawerSection(
            id = "setup",
            overline = "Business setup",
            items =
                listOf(
                    item(PantopusIcon.UserRound, "Public page & profile", NavigationDrawerDestination.BusinessProfileRow).copy(
                        children =
                            listOf(
                                item(PantopusIcon.ExternalLink, "View public page", NavigationDrawerDestination.BusinessProfileRow),
                                item(PantopusIcon.File, "Pages", NavigationDrawerDestination.BusinessPages),
                            ),
                    ),
                    item(PantopusIcon.MapPin, "Locations & hours", NavigationDrawerDestination.BusinessLocations),
                    item(PantopusIcon.FileSearch, "Licenses & business file", NavigationDrawerDestination.BusinessFile),
                    item(PantopusIcon.Users, "Team & permissions", NavigationDrawerDestination.BusinessTeam),
                    item(PantopusIcon.History, "Activity & legal", NavigationDrawerDestination.BusinessActivity).copy(
                        children =
                            listOf(
                                item(PantopusIcon.History, "Activity log", NavigationDrawerDestination.BusinessActivity),
                                item(PantopusIcon.Scale, "Legal & verification", NavigationDrawerDestination.BusinessLegal),
                            ),
                    ),
                    item(PantopusIcon.SlidersHorizontal, "Business settings", NavigationDrawerDestination.BusinessSettings),
                    // Open task posting is a launch cut (#4): this row shows only where it is on.
                    item(PantopusIcon.PlusCircle, "Post a task", NavigationDrawerDestination.BusinessPostTask),
                ),
        ),
    )

// MARK: - Pillar tints

internal fun NavigationDrawerPillar.tint(): Color =
    when (this) {
        NavigationDrawerPillar.Personal -> PantopusColors.primary600
        NavigationDrawerPillar.Home -> PantopusColors.home
        NavigationDrawerPillar.Business -> PantopusColors.business
    }

internal fun NavigationDrawerPillar.tintBackground(): Color =
    when (this) {
        NavigationDrawerPillar.Personal -> PantopusColors.personalBg
        NavigationDrawerPillar.Home -> PantopusColors.homeBg
        NavigationDrawerPillar.Business -> PantopusColors.businessBg
    }

internal fun NavigationDrawerPillar.icon(): PantopusIcon =
    when (this) {
        NavigationDrawerPillar.Personal -> PantopusIcon.User
        NavigationDrawerPillar.Home -> PantopusIcon.Home
        NavigationDrawerPillar.Business -> PantopusIcon.Building2
    }

// MARK: - Composable

@Suppress("LongParameterList")
@Composable
fun NavigationDrawer(
    context: NavigationDrawerContext,
    onSelect: (NavigationDrawerDestination) -> Unit,
    onSwitch: (NavigationDrawerSwitchChoice) -> Unit,
    onBackToHub: () -> Unit,
    modifier: Modifier = Modifier,
    /**
     * `← Back to Personal` right under the pill, in a business's menu (spec 3.1, R6) and a Home's (December 26); null
     * keeps the old "Back to Place" row at the bottom.
     */
    onBackToPersonal: (() -> Unit)? = null,
    /** The pill's switcher: whether it is dropped down, and the person's Homes and Businesses. */
    switcher: NavigationDrawerSwitcher = NavigationDrawerSwitcher(),
    /** A row above the first section, in the personal menu only (TABCARD §2d: Send a Christmas card); null: none. */
    personalLeadingRow: (@Composable () -> Unit)? = null,
    /** Unpaid requests, beside the personal menu's "To pay" row (none drawn at zero). */
    toPayCount: Int = 0,
    /** What the person may open in the Home or Business the menu is on (null until read). */
    access: NavigationDrawerAccess? = null,
    /** The server switch `business_map` is on for the person: the Discover businesses row shows. */
    businessMap: Boolean = false,
    /** The server has punch cards: the Rewards row shows. */
    rewards: Boolean = false,
    /** The personal menu's own counts: Activity's number, and the words of My Homes and My Businesses at zero. */
    counts: NavigationDrawerPersonalCounts = NavigationDrawerPersonalCounts(),
    /** "Open <Business>" right under the pill (spec 2.2, NAV-4), in the personal menu; null: the person has none. */
    ownerChip: NavigationDrawerOwnerChip? = null,
    /** "Active now" (spec 2.2), only while something is open; null draws nothing at all. */
    activeNow: NavigationDrawerActiveNow? = null,
    /** In a business's menu: whether it takes orders now, and its public page (spec 3.3); null: not known yet. */
    business: NavigationDrawerBusinessState? = null,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth(0.82f)
                .fillMaxHeight()
                .clip(RoundedCornerShape(topEnd = Radii.xl2, bottomEnd = Radii.xl2))
                .background(PantopusColors.appSurface)
                .statusBarsPadding()
                .testTag("navDrawer"),
    ) {
        ContextCard(
            context = context,
            pictureUrl = switcher.pictureOf(context),
            open = switcher.open,
            business = business,
            onToggle = { switcher.onOpenChange(!switcher.open) },
        )
        val scroll = rememberScrollState()
        Box(Modifier.weight(1f)) {
            Column(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(scroll),
            ) {
                if (switcher.open) {
                    SwitcherList(context = context, switcher = switcher, onSwitch = onSwitch)
                } else {
                    val personal = context is NavigationDrawerContext.Personal
                    if (personal) ownerChip?.let { OwnerChipRow(it) }
                    if (!personal) onBackToPersonal?.let { BackToPersonalRow(it) }
                    if (personal && personalLeadingRow != null) {
                        Spacer(Modifier.height(Spacing.s1))
                        personalLeadingRow()
                    }
                    if (personal) activeNow?.takeIf { it.total > 0 }?.let { ActiveNowRow(it) }
                    val sections = context.sections(toPayCount, access, businessMap, rewards, counts)
                    sections.filterNot { it.folded }.forEach { section ->
                        DrawerSection(section = section, onSelect = onSelect)
                    }
                    sections.filter { it.folded }.flatMap { it.items }.takeIf { it.isNotEmpty() }?.let { more ->
                        MoreGroup(items = more, onSelect = onSelect)
                    }
                    if (context.showsBackToHub() && onBackToPersonal == null) {
                        BackToHubRow(onClick = onBackToHub)
                    }
                }
                Spacer(Modifier.height(Spacing.s4))
            }
            MoreBelow(scroll, Modifier.align(Alignment.BottomCenter))
        }
        // Settings | Help (spec 2.2's footer, BRIEF R7): one line pinned under the personal menu, so Help and the
        // in-app Send feedback behind it stay one tap from the menu (Google Play's child-safety contact, Dec 3).
        // A Home's menu has it too: its rows are more than a screen, and the way to the person's own settings with them.
        if (context !is NavigationDrawerContext.Business && !switcher.open) {
            SettingsHelpFooter(onSelect = onSelect)
        }
    }
}

/** The rows fade out at the bottom while there are more below, so that it is plain the menu goes on (as on the web). */
@Composable
private fun MoreBelow(
    scroll: ScrollState,
    modifier: Modifier,
) {
    // The empty room after the last row isn't more to see.
    val room = with(LocalDensity.current) { Spacing.s5.roundToPx() }
    val more by remember(scroll, room) { derivedStateOf { scroll.maxValue - scroll.value > room } }
    if (!more) return
    Box(
        modifier
            .fillMaxWidth()
            .height(Spacing.s12)
            .background(Brush.verticalGradient(listOf(PantopusColors.appSurface.copy(alpha = 0f), PantopusColors.appSurface))),
    )
}

/** "Open Sunrise Bakery · 2 new": one tap into the business (or the switcher, for "2 businesses"). */
data class NavigationDrawerOwnerChip(
    val title: String,
    /** New orders waiting, drawn as "N new" while above zero. */
    val pending: Int = 0,
    val onClick: () -> Unit,
)

/** "Active now": what is open, in words ("1 pickup order ready · 1 bill to pay"), and its total. */
data class NavigationDrawerActiveNow(
    val summary: String,
    val total: Int,
    val onClick: () -> Unit,
)

@Composable
private fun OwnerChipRow(chip: NavigationDrawerOwnerChip) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .padding(bottom = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .clickable(role = Role.Button, onClick = chip.onClick)
                .defaultMinSize(minHeight = 48.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("navDrawer.ownerChip"),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Store,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.business,
        )
        Text(
            text = chip.title,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.business,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (chip.pending > 0) NewOrdersPill(chip.pending, "navDrawer.ownerChip.pending")
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.business,
        )
    }
}

@Composable
private fun ActiveNowRow(active: NavigationDrawerActiveNow) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .padding(top = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClickLabel = "Open Orders, bookings and rewards", onClick = active.onClick)
                .defaultMinSize(minHeight = 48.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("navDrawer.activeNow"),
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(PantopusColors.star))
        Text(
            text = active.summary,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.warningStrong,
        )
    }
}

/** More (BRIEF R3): every other row, under its gate, folded until tapped. */
@Composable
private fun MoreGroup(
    items: List<NavigationDrawerItem>,
    onSelect: (NavigationDrawerDestination) -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier =
            Modifier
                .padding(horizontal = Spacing.s2)
                .padding(top = Spacing.s3)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClickLabel = if (open) "Hide more" else "Show more") { open = !open }
                .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
                .defaultMinSize(minHeight = 44.dp)
                .padding(horizontal = Spacing.s3)
                .testTag("navDrawer.more"),
    ) {
        Text(
            text = "MORE",
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.9.sp,
            color = PantopusColors.appTextMuted,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.appTextMuted,
        )
    }
    if (open) items.forEach { row -> DrawerRow(item = row, onSelect = onSelect) }
}

/**
 * `[⚙ Settings]  [? Help]`: one compact line under the menu; one above the other at the largest text sizes, where half
 * the menu's width would break "Settings" in two.
 */
@Composable
private fun SettingsHelpFooter(onSelect: (NavigationDrawerDestination) -> Unit) {
    val settings: @Composable (Modifier) -> Unit = { modifier ->
        FooterButton(PantopusIcon.SlidersHorizontal, "Settings", "navDrawer.item.settings", modifier) {
            onSelect(NavigationDrawerDestination.Settings)
        }
    }
    val help: @Composable (Modifier) -> Unit = { modifier ->
        FooterButton(PantopusIcon.HelpCircle, "Help", "navDrawer.item.help", modifier) {
            onSelect(NavigationDrawerDestination.HelpSupport)
        }
    }
    val frame = Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = Spacing.s3, vertical = Spacing.s2)
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
    if (LocalDensity.current.fontScale <= FOOTER_ONE_LINE_TEXT) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = frame) {
            settings(Modifier.weight(1f))
            help(Modifier.weight(1f))
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = frame) {
            settings(Modifier.fillMaxWidth())
            help(Modifier.fillMaxWidth())
        }
    }
}

/** Up to this text size "Settings" fits beside "Help" on a narrow phone. */
private const val FOOTER_ONE_LINE_TEXT = 1.4f

@Composable
private fun FooterButton(
    icon: PantopusIcon,
    label: String,
    tag: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2, Alignment.CenterHorizontally),
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .clickable(role = Role.Button, onClick = onClick)
                .defaultMinSize(minHeight = 46.dp)
                .padding(horizontal = Spacing.s3)
                .testTag(tag),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
        Text(text = label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    }
}

@Composable
private fun DrawerSection(
    section: NavigationDrawerSection,
    onSelect: (NavigationDrawerDestination) -> Unit,
) {
    if (section.overline != null) {
        Text(
            text = section.overline.uppercase(),
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.9.sp,
            color = PantopusColors.appTextMuted,
            modifier =
                Modifier
                    .padding(horizontal = Spacing.s5)
                    .padding(top = Spacing.s4, bottom = Spacing.s2),
        )
    } else {
        Spacer(Modifier.height(Spacing.s2))
    }
    section.items.forEach { row -> DrawerRow(item = row, onSelect = onSelect) }
}

@Composable
private fun DrawerRow(
    item: NavigationDrawerItem,
    onSelect: (NavigationDrawerDestination) -> Unit,
) {
    if (item.children.isNotEmpty()) return DrawerGroupRow(item, onSelect)
    val labelColor = if (item.isActive) PantopusColors.primary700 else PantopusColors.appText
    val iconTint = if (item.isActive) PantopusColors.primary600 else PantopusColors.appTextSecondary
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .padding(horizontal = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(if (item.isActive) PantopusColors.primary50 else Color.Transparent)
                .clickable { onSelect(item.destination) }
                .defaultMinSize(minHeight = 46.dp)
                .padding(horizontal = Spacing.s3, vertical = if (item.hint == null) 0.dp else 6.dp)
                .testTag("navDrawer.item.${item.slug}"),
    ) {
        PantopusIconImage(
            icon = item.icon,
            contentDescription = null,
            size = 20.dp,
            strokeWidth = 2f,
            tint = iconTint,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = item.label,
                fontSize = 14.5.sp,
                fontWeight = if (item.isActive) FontWeight.Bold else FontWeight.Medium,
                color = labelColor,
            )
            item.hint?.let { hint ->
                Text(text = hint, fontSize = 12.5.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium, color = PantopusColors.home)
            }
        }
        if (item.count > 0) {
            DrawerCount(
                count = item.count,
                tag = "navDrawer.item.${item.slug}.count",
                plain = item.destination == NavigationDrawerDestination.TakenCareOf,
            )
        }
        if (item.isActive) {
            Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(PantopusColors.primary600))
        }
    }
}

/** A setup row holding two screens (R7): a tap opens them under it, each one tap more. */
@Composable
private fun DrawerGroupRow(
    item: NavigationDrawerItem,
    onSelect: (NavigationDrawerDestination) -> Unit,
) {
    var open by rememberSaveable(item.slug) { mutableStateOf(false) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .padding(horizontal = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
                .defaultMinSize(minHeight = 46.dp)
                .padding(horizontal = Spacing.s3)
                .testTag("navDrawer.item.${item.slug}"),
    ) {
        PantopusIconImage(
            icon = item.icon,
            contentDescription = null,
            size = 20.dp,
            strokeWidth = 2f,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = item.label,
            fontSize = 14.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.appTextMuted,
        )
    }
    if (open) {
        Column(modifier = Modifier.padding(start = Spacing.s5)) {
            item.children.forEach { child -> DrawerRow(item = child, onSelect = onSelect) }
        }
    }
}

/** The number beside a row: a filled pill, "99+" past 99. [plain]: only how many there are, with nothing waiting. */
@Composable
private fun DrawerCount(
    count: Int,
    tag: String,
    plain: Boolean = false,
) {
    val words = if (count > 99) "99+" else count.toString()
    if (plain) {
        Text(words, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.magic, modifier = Modifier.testTag(tag))
        return
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .defaultMinSize(minWidth = 22.dp, minHeight = 22.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary600)
                .padding(horizontal = 7.dp)
                .testTag(tag),
    ) {
        Text(
            text = words,
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appTextInverse,
        )
    }
}

/** `← Back to Personal`: one tap out of a business or a Home, always at the top of its menu. */
@Composable
private fun BackToPersonalRow(onClick: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .padding(bottom = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary100, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = onClick)
                .defaultMinSize(minHeight = 48.dp)
                .padding(horizontal = Spacing.s3)
                .testTag("navDrawer.backToPersonal"),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ArrowLeft,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.primary600,
        )
        Text(text = "Back to Personal", fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary700)
    }
}

@Composable
private fun BackToHubRow(onClick: () -> Unit) {
    Box(
        modifier =
            Modifier
                .padding(top = Spacing.s2)
                .fillMaxWidth()
                .height(1.dp)
                .background(PantopusColors.appBorderSubtle),
    )
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .clickable(onClick = onClick)
                .padding(Spacing.s3)
                .testTag("navDrawer.backToHub"),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(32.dp).clip(CircleShape).background(PantopusColors.appSurface),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.ArrowLeft,
                contentDescription = null,
                size = 17.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.primary600,
            )
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "Back to Place",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary700,
            )
            Text(
                text = "Return to Your Place",
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        PantopusIconImage(
            icon = PantopusIcon.Undo2,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.primary600,
        )
    }
}

// MARK: - Previews

@Preview(showBackground = true, widthDp = 360, heightDp = 720)
@Composable
private fun NavigationDrawerPersonalPreview() {
    PantopusTheme {
        NavigationDrawer(
            context = NavigationDrawerContext.Personal(name = "Maria Lopez"),
            onSelect = {},
            onSwitch = {},
            onBackToHub = {},
            modifier = Modifier.width(296.dp),
        )
    }
}

@Preview(showBackground = true, widthDp = 360, heightDp = 720)
@Composable
private fun NavigationDrawerHomePreview() {
    PantopusTheme {
        NavigationDrawer(
            context = NavigationDrawerContext.Home(id = "h1", title = "Maple Street", subtitle = "123 Maple St"),
            onSelect = {},
            onSwitch = {},
            onBackToHub = {},
            modifier = Modifier.width(296.dp),
        )
    }
}

@Preview(showBackground = true, widthDp = 360, heightDp = 720)
@Composable
private fun NavigationDrawerBusinessPreview() {
    PantopusTheme {
        NavigationDrawer(
            context = NavigationDrawerContext.Business(id = "b1", title = "Cortado Coffee", subtitle = "Coffee shop · Downtown"),
            onSelect = {},
            onSwitch = {},
            onBackToHub = {},
            modifier = Modifier.width(296.dp),
        )
    }
}
