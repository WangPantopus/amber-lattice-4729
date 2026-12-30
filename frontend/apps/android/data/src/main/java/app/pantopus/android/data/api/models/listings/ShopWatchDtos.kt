@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.listings

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * One shop watch as its owner sees it (`backend/services/marketplace/watchDesk.js`): for words ("Watch for this"), or for one
 * exact item of a shop. Nobody else ever sees it.
 */
@JsonClass(generateAdapter = true)
data class ShopWatchDto(
    val id: String,
    /** `words | item`. */
    val kind: String,
    val title: String,
    /** `running | paused | told | ended`. Told: it told what it was for, and is over. */
    val state: String,
    /** It runs, but its owner has paused everything ("Taken care of"). */
    val resting: Boolean = false,
    @Json(name = "ends_at") val endsAt: String,
    /** The last check that worked, and whether that is too long ago. */
    @Json(name = "checked_at") val checkedAt: String? = null,
    @Json(name = "check_late") val checkLate: Boolean = false,
    /** Its item's page. For words there is none here. */
    val link: String? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
    /** `stock | price | pickup`: it is back, one comes to a price or less, or a pickup time opens on a day. */
    val wish: String? = null,
    @Json(name = "wish_text") val wishText: String? = null,
    /** "2027-01-02", a day at the shop. */
    @Json(name = "pickup_day") val pickupDay: String? = null,
    @Json(name = "item_id") val itemId: String? = null,
    @Json(name = "options_text") val optionsText: String? = null,
    /** Which of the shop's places, where it has several. */
    @Json(name = "location_name") val locationName: String? = null,
    @Json(name = "business_name") val businessName: String? = null,
    @Json(name = "told_at") val toldAt: String? = null,
    /** It was so already when it went on after a pause: the next time is told of. */
    @Json(name = "so_already") val soAlready: Boolean = false,
)

/** `GET /api/marketplace/watches`: newest first, and how many of the ten places are taken. */
@JsonClass(generateAdapter = true)
data class ShopWatchListDto(
    val watches: List<ShopWatchDto> = emptyList(),
    val places: Int = 0,
    @Json(name = "places_taken") val placesTaken: Int = 0,
)

/** [updated]: they had this watch already, and it was changed. */
@JsonClass(generateAdapter = true)
data class ShopWatchAnswerDto(
    val watch: ShopWatchDto,
    val updated: Boolean = false,
)

/** `POST /api/marketplace/watches`. */
@JsonClass(generateAdapter = true)
data class StartShopWatchBody(
    @Json(name = "item_id") val itemId: String,
    @Json(name = "option_ids") val optionIds: List<String>,
    @Json(name = "location_id") val locationId: String? = null,
    val wish: String,
    @Json(name = "max_total_cents") val maxTotalCents: Int? = null,
    @Json(name = "pickup_day") val pickupDay: String? = null,
    val days: Int? = null,
)

/** `PATCH /api/marketplace/watches/:id`, one of the two; and `POST /api/marketplace/watches/pause`. */
@JsonClass(generateAdapter = true)
data class ChangeShopWatchBody(
    val paused: Boolean? = null,
    val days: Int? = null,
)
