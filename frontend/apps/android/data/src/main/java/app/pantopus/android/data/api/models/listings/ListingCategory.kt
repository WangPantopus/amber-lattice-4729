@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.listings

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * What a listing is filed under: the backend's LISTING_CATEGORIES (`backend/constants/marketplace.js`), in the order
 * and with the names of the marketplace contract (`frontend/packages/ui-utils/src/marketplace-contract.ts`).
 */
enum class ListingCategory(
    val key: String,
    val label: String,
) {
    Furniture("furniture", "Furniture"),
    Electronics("electronics", "Electronics"),
    Clothing("clothing", "Clothing"),
    KidsBaby("kids_baby", "Kids & Baby"),
    Tools("tools", "Tools"),
    HomeGarden("home_garden", "Home & Garden"),
    SportsOutdoors("sports_outdoors", "Sports & Outdoors"),
    Vehicles("vehicles", "Vehicles"),
    BooksMedia("books_media", "Books & Media"),
    Collectibles("collectibles", "Collectibles"),
    Appliances("appliances", "Appliances"),
    FreeStuff("free_stuff", "Free Stuff"),
    FoodBakedGoods("food_baked_goods", "Food & Baked Goods"),
    PlantsGarden("plants_garden", "Plants & Garden"),
    PetSupplies("pet_supplies", "Pet Supplies"),
    ArtsCrafts("arts_crafts", "Arts & Crafts"),
    TicketsEvents("tickets_events", "Tickets & Events"),
    Other("other", "Other"),
    ;

    companion object {
        fun from(key: String?): ListingCategory? = entries.firstOrNull { it.key == key }
    }
}

/** The day food is best by: the server's `best_by_date`, a calendar day ("2026-12-27") with no time or zone. */
object ListingBestByDay {
    private const val ISO_DAY_LENGTH = 10
    private val LABEL: DateTimeFormatter = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)

    fun date(day: String?): LocalDate? = day?.let { runCatching { LocalDate.parse(it.take(ISO_DAY_LENGTH)) }.getOrNull() }

    /** "Dec 27, 2026" */
    fun label(day: String?): String? = date(day)?.format(LABEL)
}
