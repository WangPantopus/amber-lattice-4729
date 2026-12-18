package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** `GET /api/businesses/:businessId/endorsements`: how many homes near the viewer endorse it, and for what. */
@JsonClass(generateAdapter = true)
data class BusinessEndorsementsDto(
    val count: Int = 0,
    @Json(name = "by_category") val byCategory: List<EndorsedCategoryDto> = emptyList(),
    /** Enough of them to mean something. */
    val show: Boolean = false,
)

/** One category, as the server keeps it (lowercase). */
@JsonClass(generateAdapter = true)
data class EndorsedCategoryDto(
    val category: String,
    val count: Int = 0,
)

/** `GET /api/businesses/:businessId/endorsements/mine`: what the viewer's own home endorses it for. */
@JsonClass(generateAdapter = true)
data class MyEndorsementsDto(
    @Json(name = "endorsed_categories") val endorsedCategories: List<String> = emptyList(),
)

/** Body for `POST /api/businesses/:businessId/endorsements`. */
@JsonClass(generateAdapter = true)
data class EndorseBusinessRequest(
    val category: String,
)
