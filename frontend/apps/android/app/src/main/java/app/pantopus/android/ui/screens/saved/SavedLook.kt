@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.saved

import androidx.compose.ui.graphics.Color
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.saved.SavedItemDto
import app.pantopus.android.ui.components.ToastAction
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.screens.shared.list_of_rows.GradientPair
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** How each category of Saved is drawn, when a save was made in words, and the way to Saved from anywhere in the app. */
internal object SavedLook {
    fun icon(category: String): PantopusIcon =
        when (category) {
            "posts" -> PantopusIcon.FileText
            "plans" -> PantopusIcon.CalendarDays
            "tasks" -> PantopusIcon.ClipboardList
            "items" -> PantopusIcon.ShoppingBag
            "products" -> PantopusIcon.Package
            "businesses" -> PantopusIcon.Store
            "offers" -> PantopusIcon.Tag
            "places" -> PantopusIcon.MapPin
            "guide" -> PantopusIcon.Leaf
            "searches" -> PantopusIcon.Search
            else -> PantopusIcon.Bookmark
        }

    /** The Record tab's tile: its background and its icon's colour. */
    fun tile(category: String): Pair<Color, Color> =
        when (category) {
            "posts", "plans" -> PantopusColors.personalBg to PantopusColors.personal
            "tasks", "items", "guide" -> PantopusColors.homeBg to PantopusColors.home
            "products", "businesses", "offers" -> PantopusColors.businessBg to PantopusColors.business
            else -> PantopusColors.appSurfaceSunken to PantopusColors.appTextStrong
        }

    /** A row's own square, where a saved thing has no picture; grey for one that is over or gone (null). */
    fun gradient(category: String?): GradientPair =
        when (category) {
            "posts", "plans" -> GradientPair(PantopusColors.primary500, PantopusColors.primary700)
            "tasks", "items", "guide" -> GradientPair(PantopusColors.success, PantopusColors.home)
            "products", "businesses", "offers" -> GradientPair(PantopusColors.business, PantopusColors.business)
            else -> GradientPair(PantopusColors.appTextMuted, PantopusColors.appTextSecondary)
        }
}

/** When a save was made: the heading it sits under, and its day. */
internal object SavedWhen {
    fun date(
        text: String,
        zone: ZoneId = ZoneId.systemDefault(),
    ): LocalDate? =
        runCatching { OffsetDateTime.parse(text).atZoneSameInstant(zone).toLocalDate() }.getOrNull()
            ?: runCatching { Instant.parse(text).atZone(zone).toLocalDate() }.getOrNull()

    /** Today, the last seven days, then its month. */
    fun heading(
        date: LocalDate?,
        today: LocalDate = LocalDate.now(),
    ): String =
        when {
            date == null -> "Earlier"
            !date.isBefore(today) -> "Today"
            !date.isBefore(today.minusDays(6)) -> "Last 7 days"
            else -> date.format(DateTimeFormatter.ofPattern(if (date.year == today.year) "MMMM" else "MMMM yyyy", Locale.US))
        }

    fun day(date: LocalDate?): String? = date?.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))
}

/** What the bookmark on a row does, and did, by what the row is: for a business it can be more than a bookmark. */
internal object SavedWords {
    private fun isSearch(item: SavedItemDto) = item.kind == "task_search" || item.kind == "item_search"

    fun remove(item: SavedItemDto): String =
        when {
            item.following && item.available -> "Stop following ${item.title}"
            isSearch(item) -> "Delete the search ${item.title} and its alerts"
            item.available -> "Remove ${item.title} from Saved"
            else -> "Remove this ${item.label.lowercase(Locale.US)} from Saved"
        }

    fun removed(item: SavedItemDto): String =
        when {
            item.following && item.available -> "You don't follow ${item.title} any more"
            isSearch(item) -> "Search and its alerts deleted"
            else -> "Removed from Saved"
        }
}

/** The way to Saved from a page that just saved something. */
object SavedDoor {
    const val SAVED = "Saved."
    const val REMOVED = "Removed from Saved."
    const val NOT_REMOVED = "Couldn't take it off Saved. Try again."

    /** A toast with "View" stays long enough to reach it. */
    const val TOAST_MILLIS = 6_000L

    fun toastKind(text: String): ToastKind = if (text == SAVED || text == REMOVED) ToastKind.Neutral else ToastKind.Error

    fun open(category: String) = DeepLinkRouter.handle("/saved?category=$category")

    fun openAll() = DeepLinkRouter.handle("/saved")

    /** "View" on a "Saved." toast; null for any other. */
    fun toastAction(
        text: String?,
        category: String,
    ): ToastAction? = if (text == SAVED) ToastAction("View", { open(category) }, "saved.view") else null
}
