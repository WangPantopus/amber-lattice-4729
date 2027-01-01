@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareControlDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * A search of the whole home (docs/product/deal-agent/11-household-search-contract.md), behind `deal_household`. Without these
 * fields nothing about a home is shown: that somebody at home has a search they didn't share is said nowhere, not even by an
 * empty place.
 */

/** "Whose search is it?", in the sheet of a buyer's search and on its owner's own page. */
@JsonClass(generateAdapter = true)
data class HouseholdDto(
    /** [ME] or [HOME]. */
    val choice: String = ME,
    val options: List<HomeOptionDto> = emptyList(),
    /** Somebody at home shared a search for the same kind of thing. */
    val existing: HomeSearchThereDto? = null,
    /** "Sam joined.": for the owner alone. */
    @Json(name = "joined_line") val joinedLine: String? = null,
) {
    override fun toString(): String = "Household"

    companion object {
        const val ME = "me"
        const val HOME = "home"
    }
}

@JsonClass(generateAdapter = true)
data class HomeOptionDto(
    val id: String = "",
    val title: String = "",
    val line: String? = null,
    val offered: Boolean = true,
    val why: String? = null,
)

/** "Your household already has an active search for a standing desk": only because its owner shared it. */
@JsonClass(generateAdapter = true)
data class HomeSearchThereDto(
    val id: String,
    /** They follow it already: nothing is asked. */
    val joined: Boolean = false,
    val title: String = "",
    val name: String = "",
    val line: String? = null,
    /** [JOIN] and [SEPARATE]. */
    val options: List<HomeOptionDto> = emptyList(),
    val open: HomeSearchWayDto? = null,
    val note: String? = null,
) {
    override fun toString(): String = "HomeSearchThere"

    companion object {
        const val JOIN = "join"
        const val SEPARATE = "separate"
    }
}

@JsonClass(generateAdapter = true)
data class HomeSearchWayDto(
    val label: String = "",
    val link: String = "",
)

@JsonClass(generateAdapter = true)
data class ShareHomeBody(
    val shared: Boolean,
)

@JsonClass(generateAdapter = true)
data class ShareHomeResponse(
    val household: HouseholdDto? = null,
)

/**
 * `GET /api/ai/home-searches/{id}`, for whoever joined. No limit, no agreed price, no offer and no word about why one came first:
 * those are its owner's. [found] is in the order of price, and it isn't sorted here.
 */
@JsonClass(generateAdapter = true)
data class HomeSearchDto(
    val id: String,
    val title: String = "",
    /** `on`, `paused` or `over`. */
    val state: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
    val line: String? = null,
    val reserved: Boolean = false,
    @Json(name = "shared_line") val sharedLine: String? = null,
    @Json(name = "looking_for") val lookingFor: List<LabeledValueDto> = emptyList(),
    val found: List<HomeFoundDto> = emptyList(),
    val note: String? = null,
    val controls: List<AICareControlDto> = emptyList(),
) {
    override fun toString(): String = "HomeSearch($state)"

    companion object {
        const val OVER = "over"
    }
}

@JsonClass(generateAdapter = true)
data class HomeFoundDto(
    val ref: ThingRefDto,
    @Json(name = "audience_line") val audienceLine: String? = null,
    val title: String = "",
    @Json(name = "price_line") val priceLine: String? = null,
    val condition: String? = null,
) {
    override fun toString(): String = "HomeFound"
}
