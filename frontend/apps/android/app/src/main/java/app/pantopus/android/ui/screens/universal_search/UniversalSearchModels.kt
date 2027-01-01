@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.universal_search

import androidx.compose.ui.graphics.Color
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.ui.screens.businessmap.BusinessMapOpening
import app.pantopus.android.ui.screens.gigs.GigCardContent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/**
 * S2 — Universal search. The tab set, the unified row projection, and
 * the per-kind presentation (icon + accent + section label) shared by
 * the view-model and the screen.
 *
 * Mirrors RN `src/app/discover.tsx` (`SearchTab`, `UnifiedResult`,
 * `SEARCH_RESULT_TYPE_CONFIG`) and iOS
 * `Features/UniversalSearch/UniversalSearchModels.swift`.
 */

/**
 * The six universal-search tabs. [All] fans out concurrently across
 * every source; the rest hit exactly one.
 */
enum class UniversalSearchTab(
    val key: String,
    val title: String,
    val kind: UniversalSearchKind?,
) {
    All("all", "All", null),
    Tasks("tasks", "Tasks", UniversalSearchKind.Task),
    People("people", "People", UniversalSearchKind.Person),
    Beacons("beacons", "Beacons", UniversalSearchKind.Beacon),
    Businesses("businesses", "Businesses", UniversalSearchKind.Business),

    /** What local businesses sell; drawn only while a search found some. Its rows aren't [UniversalSearchResult]s. */
    Items("items", "Items", null),
    Homes("homes", "Homes", UniversalSearchKind.Home),
    ;

    /** Launch cut (2026-09-27): false for the tab of a kind hidden for the first launch. */
    val isLaunchAvailable: Boolean
        get() = kind?.isLaunchAvailable ?: true
}

/**
 * One searchable entity kind. Declaration order matches the section
 * order RN renders in the "All" tab (`src/app/discover.tsx:298`).
 *
 * @param key Stable slug used in test tags and route mapping.
 * @param sectionTitle Plural section header used in the "All" tab.
 * @param icon Row / section glyph.
 * @param accent Glyph, section header, and trailing-meta color.
 * @param accentBackground Soft fill behind the glyph when a row has no avatar.
 * @param failureNotice Copy for the "this source failed" inline notice.
 */
enum class UniversalSearchKind(
    val key: String,
    val sectionTitle: String,
    val icon: PantopusIcon,
    val accent: Color,
    val accentBackground: Color,
    val failureNotice: String,
) {
    Task(
        key = "task",
        sectionTitle = "Tasks",
        icon = PantopusIcon.Hammer,
        accent = PantopusColors.warmAmber,
        accentBackground = PantopusColors.warmAmberBg,
        failureNotice = "Tasks couldn't be searched.",
    ),
    Person(
        key = "person",
        sectionTitle = "People",
        icon = PantopusIcon.User,
        accent = PantopusColors.personal,
        accentBackground = PantopusColors.personalBg,
        failureNotice = "People couldn't be searched.",
    ),
    Beacon(
        key = "beacon",
        sectionTitle = "Beacons",
        icon = PantopusIcon.Radio,
        accent = PantopusColors.magic,
        accentBackground = PantopusColors.magicBg,
        failureNotice = "Beacons couldn't be searched.",
    ),
    Business(
        key = "business",
        sectionTitle = "Businesses",
        icon = PantopusIcon.Building2,
        accent = PantopusColors.business,
        accentBackground = PantopusColors.businessBg,
        failureNotice = "Businesses couldn't be searched.",
    ),
    Home(
        key = "home",
        sectionTitle = "Homes",
        icon = PantopusIcon.Home,
        accent = PantopusColors.home,
        accentBackground = PantopusColors.homeBg,
        failureNotice = "Homes couldn't be searched.",
    ),
    ;

    /**
     * Launch cut (2026-09-27): open tasks (#4), Beacons (#1 + #2) and the
     * business directory (#6) are hidden for the first launch; people and homes stay.
     */
    val isLaunchAvailable: Boolean
        get() =
            when (this) {
                Task -> LaunchFeatures.openGigs
                Beacon -> LaunchFeatures.beacon && LaunchFeatures.personas
                Business -> LaunchFeatures.businessDirectory
                Person, Home -> true
            }
}

/**
 * Launch cut: the searchable kinds the copy names, in the original order
 * ("tasks, people, Beacons, businesses, and homes").
 */
internal fun launchSearchableNouns(): List<String> =
    listOfNotNull(
        "tasks".takeIf { UniversalSearchKind.Task.isLaunchAvailable },
        "people",
        "Beacons".takeIf { UniversalSearchKind.Beacon.isLaunchAvailable },
        "businesses".takeIf { UniversalSearchKind.Business.isLaunchAvailable },
        "homes",
    )

/** Things local businesses sell that fit the search. */
data class UniversalSearchItems(
    val rows: List<ItemSearchHitDto> = emptyList(),
    val total: Int = 0,
    val page: Int = 1,
    val hasMore: Boolean = false,
    val loadingMore: Boolean = false,
    /** Times the next page couldn't be read: it is asked for again after a moment. */
    val missed: Int = 0,
)

/** The Tasks tab: the cards the Tasks feed's own search shows, a page at a time. */
data class UniversalSearchTasks(
    val rows: List<GigCardContent> = emptyList(),
    val nextOffset: Int = 0,
    val hasMore: Boolean = false,
    val loadingMore: Boolean = false,
    /** Times the next page couldn't be read, as [UniversalSearchItems.missed]. */
    val missed: Int = 0,
)

/**
 * Where a tapped result navigates. The host maps this onto a
 * `ChildRoutes` string in `RootTabScreen.kt`.
 */
sealed interface UniversalSearchDestination {
    data class Task(
        val gigId: String,
    ) : UniversalSearchDestination

    data class Person(
        val userId: String,
    ) : UniversalSearchDestination

    data class Beacon(
        val handle: String,
    ) : UniversalSearchDestination

    data class Business(
        val businessId: String,
    ) : UniversalSearchDestination

    /** A place not on Pantopus yet: its card on the business map. */
    data class BusinessListing(
        val place: BusinessMapOpening.Place,
    ) : UniversalSearchDestination

    data class Home(
        val homeId: String,
    ) : UniversalSearchDestination

    /** A business's page, opened on one thing it sells; with its bag next when that can be ordered now. */
    data class Item(
        val businessId: String,
        val itemId: String,
        val orderable: Boolean,
        val placeId: String? = null,
    ) : UniversalSearchDestination
}

/** One unified search row — the native mirror of RN's `UnifiedResult`. */
data class UniversalSearchResult(
    val id: String,
    val kind: UniversalSearchKind,
    val title: String,
    val subtitle: String? = null,
    /** Trailing accent text — price for tasks, locality for everyone else. */
    val meta: String? = null,
    val imageUrl: String? = null,
    val destination: UniversalSearchDestination,
)

/**
 * A rendered group of rows. The "All" tab emits one per non-empty kind
 * and shows the header; single-kind tabs emit one headerless section.
 */
data class UniversalSearchSection(
    val kind: UniversalSearchKind,
    val results: List<UniversalSearchResult>,
)
