package app.pantopus.android.data.api.models.universalsearch

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** The screens of Pantopus a search asks for ("my receipts"), as `GET api/go-to` answers (`backend/routes/goTo.js`). */
@JsonClass(generateAdapter = true)
data class GoToResponse(
    @Json(name = "go_to") val goTo: List<GoToPlaceDto> = emptyList(),
)

/** One of them. The server names only what this person may open. */
@JsonClass(generateAdapter = true)
data class GoToPlaceDto(
    /** The screen, the same on the three apps. */
    val key: String,
    val icon: String = "",
    val title: String,
    /** Where it is, or whose it is. */
    val detail: String = "",
    /** Its address on the web. */
    val path: String = "",
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "business_id") val businessId: String? = null,
)
