package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Where to come and where to park at one of a shop's locations. On the public page what counts there; in the settings only its own, null where
 * the shop's text counts. An order follows the location it was placed for.
 */
@JsonClass(generateAdapter = true)
data class LocationWordsDto(
    @Json(name = "location_id") val locationId: String,
    /** "Mill, Camas"; only in the settings. */
    val name: String? = null,
    @Json(name = "pickup_instructions") val pickupInstructions: String? = null,
    @Json(name = "car_side_instructions") val carSideInstructions: String? = null,
)
