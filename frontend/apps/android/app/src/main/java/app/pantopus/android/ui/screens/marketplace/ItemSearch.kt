@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.marketplace

import android.net.Uri
import android.os.Bundle
import androidx.navigation.NavType
import androidx.navigation.navArgument
import app.pantopus.android.data.api.models.listings.ItemSearchFiltersDto
import app.pantopus.android.data.api.models.listings.ListingCategory
import app.pantopus.android.data.api.models.listings.SavedItemSearchDto
import java.util.Locale

/** What the Marketplace looks for: words and filters, as a search is saved with them and opened from Saved. */
data class ItemSearch(
    val words: String,
    val filters: ItemSearchFiltersDto,
) {
    /** Whether [saved] is this search: the same words however they are typed, and the same filters. */
    fun isSame(saved: SavedItemSearchDto): Boolean =
        plain(saved.query.orEmpty()) == plain(words) && saved.filters.copy(radiusMiles = null) == filters.copy(radiusMiles = null)

    /** “bike” · Furniture · Free */
    fun inWords(): String = (listOf(words).filter { it.isNotBlank() }.map { "“$it”" } + filters.inWords()).joinToString(" · ")

    private fun plain(text: String) = text.trim().replace(Regex("\\s+"), " ").lowercase(Locale.US)
}

/** Where a search looks from: the area chosen in the app, or where the phone is ([name] null). */
data class SearchArea(
    val latitude: Double,
    val longitude: Double,
    val name: String?,
) {
    /** More than about a mile from where [saved] was saved. */
    fun isElsewhere(saved: SavedItemSearchDto): Boolean {
        val latitude = saved.latitude ?: return false
        val longitude = saved.longitude ?: return false
        return kotlin.math.abs(latitude - this.latitude) > MILE_DEGREES || kotlin.math.abs(longitude - this.longitude) > MILE_DEGREES
    }

    private companion object {
        const val MILE_DEGREES = 1.0 / 69
    }
}

/** The distances a search can be saved with, in miles. */
internal object SearchDistance {
    val offered = listOf(2.0, 5.0, 10.0, 25.0, 50.0, 100.0)

    /** The next one on offer from how far the page looks. */
    fun nearest(miles: Double): Double = offered.firstOrNull { it >= miles } ?: offered.last()

    fun words(miles: Double): String = if (miles % 1.0 == 0.0) "${miles.toInt()}" else String.format(Locale.US, "%.1f", miles)
}

/** Each filter as its chip says it. */
fun ItemSearchFiltersDto.inWords(): List<String> =
    listOfNotNull(
        ListingCategory.from(category)?.label,
        when (layer) {
            "goods" -> "Goods"
            "gigs" -> "Skills & Tasks"
            "rentals" -> "Rentals"
            "vehicles" -> "Vehicles"
            else -> null
        },
        "Free".takeIf { isFree == true },
        "Wanted".takeIf { isWanted == true },
        priceWords(),
    ).distinct()

private fun ItemSearchFiltersDto.priceWords(): String? {
    val min = minPrice?.takeIf { it > 0 }?.toInt()
    val max = maxPrice?.toInt()
    return when {
        min != null && max != null -> "$$min–$max"
        min != null -> "$$min+"
        max != null -> "Under $$max"
        else -> null
    }
}

/** The Marketplace opened on a saved search, with all it was saved with. */
object ItemSearchRoute {
    private const val WORDS = "words"
    private const val CATEGORY = "category"
    private const val LAYER = "layer"
    private const val FREE = "free"
    private const val WANTED = "wanted"
    private const val MIN_PRICE = "min_price"
    private const val MAX_PRICE = "max_price"
    private const val WITHIN = "within"
    private val KEYS = listOf(WORDS, CATEGORY, LAYER, FREE, WANTED, MIN_PRICE, MAX_PRICE, WITHIN)

    val ROUTE = "marketplace-search?" + KEYS.joinToString("&") { "$it={$it}" }

    val arguments =
        KEYS.map { key ->
            navArgument(key) {
                type = NavType.StringType
                nullable = true
                defaultValue = null
            }
        }

    fun path(
        words: String?,
        filters: ItemSearchFiltersDto?,
    ): String =
        "marketplace-search?" +
            listOf(
                WORDS to words.orEmpty(),
                CATEGORY to filters?.category,
                LAYER to filters?.layer,
                FREE to filters?.isFree?.takeIf { it },
                WANTED to filters?.isWanted?.takeIf { it },
                MIN_PRICE to filters?.minPrice,
                MAX_PRICE to filters?.maxPrice,
                WITHIN to filters?.radiusMiles,
            ).mapNotNull { (key, value) -> value?.let { "$key=${Uri.encode(it.toString())}" } }.joinToString("&")

    fun search(arguments: Bundle?): ItemSearch =
        ItemSearch(
            words = arguments?.getString(WORDS).orEmpty(),
            filters =
                ItemSearchFiltersDto(
                    category = arguments?.getString(CATEGORY),
                    layer = arguments?.getString(LAYER),
                    isFree = arguments?.getString(FREE)?.toBooleanStrictOrNull(),
                    isWanted = arguments?.getString(WANTED)?.toBooleanStrictOrNull(),
                    minPrice = arguments?.getString(MIN_PRICE)?.toDoubleOrNull(),
                    maxPrice = arguments?.getString(MAX_PRICE)?.toDoubleOrNull(),
                    radiusMiles = arguments?.getString(WITHIN)?.toDoubleOrNull(),
                ),
        )
}
