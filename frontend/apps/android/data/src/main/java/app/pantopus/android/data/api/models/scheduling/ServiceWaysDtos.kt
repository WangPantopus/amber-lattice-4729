package app.pantopus.android.data.api.models.scheduling

import app.pantopus.android.data.api.models.businesses.BusinessHoursDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationDto
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// What a customer can do with a service beside booking it (walk in, ask for an estimate, call, the business's own
// website), behind `public_scheduling`: on the business's public page, beside a booking link that can't be used now, and
// in the team's "Online booking" sheet. Every word is the server's (`backend/services/scheduling/serviceWays.js`).

/** One way, as customers see it. */
@JsonClass(generateAdapter = true)
data class ServiceWayDto(
    /** `book` · `request_time` · `walk_in` · `estimate` · `call` · `provider_page`. One this build doesn't know isn't drawn. */
    val key: String = "",
    val label: String = "",
    val detail: String? = null,
    @Json(name = "needs_sign_in") val needsSignIn: Boolean? = null,
    val url: String? = null,
    /** Of `walk_in`: where, among the page's own locations. */
    @Json(name = "location_ids") val locationIds: List<String>? = null,
    val phone: String? = null,
)

/** Whose link it is. */
@JsonClass(generateAdapter = true)
data class OtherWaysBusinessDto(
    /** With the item's id, what an estimate is asked with; null from a server that doesn't say. */
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
)

/** `other_ways` beside a booking link that can't be used now: switched off (404) or paused (200). */
@JsonClass(generateAdapter = true)
data class OtherWaysDto(
    val service: String? = null,
    @Json(name = "item_id") val itemId: String? = null,
    val business: OtherWaysBusinessDto? = null,
    val ways: List<ServiceWayDto>? = null,
    val locations: List<BusinessLocationDto>? = null,
    val hours: List<BusinessHoursDto>? = null,
    @Json(name = "special_hours") val specialHours: List<BusinessSpecialHoursDto>? = null,
)

/** One the business can switch on: what it does, and why customers don't see it. */
@JsonClass(generateAdapter = true)
data class ServiceWayChoiceDto(
    val key: String = "",
    val label: String = "",
    val detail: String? = null,
    val on: Boolean = false,
    @Json(name = "why_not") val whyNot: String? = null,
    /** What mends it: `hours` · `location` · `phone` · `website`. */
    val fix: String? = null,
)

/** What customers see as it is saved. */
@JsonClass(generateAdapter = true)
data class ServiceWaysPreviewDto(
    @Json(name = "signed_out") val signedOut: List<ServiceWayDto>? = null,
    @Json(name = "signed_in") val signedIn: List<ServiceWayDto>? = null,
)

/** `ways` in the "Online booking" sheet's answer. */
@JsonClass(generateAdapter = true)
data class ServiceWaysSheetDto(
    /** Null, as [choices] is, for someone who may only look. */
    val chosen: List<String>? = null,
    val choices: List<ServiceWayChoiceDto>? = null,
    val preview: ServiceWaysPreviewDto? = null,
)

/** `POST …/catalog/items/{itemId}/ways`: all that are wanted, and those the sheet opened with. */
@JsonClass(generateAdapter = true)
data class ServiceWaysRequest(
    val ways: List<String>,
    val seen: List<String>,
)
