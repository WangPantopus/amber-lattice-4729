@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.business_profile.storefront

import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationDto
import app.pantopus.android.data.orders.StorefrontBag

/** One of a business's locations, told from its others: "Downtown, Camas". */
data class StorefrontPlace(
    val id: String,
    val name: String,
    val address: String? = null,
    /** Where its clock is, when it says so. */
    val timezone: String? = null,
    /** Where an order goes that names no location. */
    val isMain: Boolean = true,
)

/** Where a business's orders are picked up, its main location first, and which of them have what isn't sold at all. */
data class StorefrontPlaces(
    val places: List<StorefrontPlace> = emptyList(),
    /** By item; one that isn't here is sold at every location. */
    val soldAt: Map<String, List<String>> = emptyMap(),
    /** What the page says of where it is, when it names no location. */
    val address: String? = null,
    /** A missing answer is different from a closed location. */
    val openNow: Map<String, Boolean?> = emptyMap(),
) {
    fun isSold(
        itemId: String,
        place: StorefrontPlace?,
    ): Boolean = place == null || soldAt[itemId]?.contains(place.id) != false

    /** Where they chose, else the first location that has everything in the bag, else the main one. */
    fun placeFor(bag: StorefrontBag): StorefrontPlace? =
        places.firstOrNull { it.id == bag.locationId }
            ?: places.firstOrNull { place -> bag.lines.all { isSold(it.itemId, place) } }
            ?: places.firstOrNull()

    companion object {
        /** From a public page's locations and the locations of its items (null: every one). */
        fun of(
            locations: List<BusinessLocationDto>,
            soldAt: Map<String, List<String>>,
        ): StorefrontPlaces {
            val visited = locations.filter { !it.isApproximateHome && it.streetLine != null }
            return StorefrontPlaces(
                places = visited.sortedByDescending { it.isPrimary == true }.map { it.asPlace() },
                soldAt = soldAt,
                openNow = visited.associate { it.id to it.isOpenNow },
            )
        }
    }
}

/** The locations of each item that isn't sold at all of them. */
fun List<BusinessCatalogItemDto>.soldAtSome(): Map<String, List<String>> = mapNotNull { item -> item.soldAt?.let { item.id to it } }.toMap()

fun BusinessLocationDto.asPlace(): StorefrontPlace {
    val called = label?.trim().orEmpty()
    val town = city?.trim().orEmpty()
    val name =
        when {
            called.isEmpty() -> streetLine ?: town.ifEmpty { "This location" }
            town.isEmpty() || called.contains(town, ignoreCase = true) -> called
            else -> "$called, $town"
        }
    return StorefrontPlace(id = id, name = name, address = streetLine, timezone = timezone, isMain = isPrimary != false)
}

/** "Only at Downtown, Camas"; null for what every location has, or none that is known. */
fun onlyAtWords(
    ids: List<String>?,
    places: List<StorefrontPlace>,
): String? {
    val at = places.filter { ids?.contains(it.id) == true }
    return when {
        at.isEmpty() || at.size == places.size -> null
        at.size == 1 -> "Only at ${at[0].name}"
        at.size == 2 -> "Only at ${at[0].name} and ${at[1].name}"
        else -> "Only at ${at[0].name} and ${at.size - 1} other locations"
    }
}
