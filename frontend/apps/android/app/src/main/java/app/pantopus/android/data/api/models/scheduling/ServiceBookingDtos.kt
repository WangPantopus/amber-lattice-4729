package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// "Allow online booking" on one of a business's services (Wave C, December 8, 2026): GET and POST
// `/api/businesses/{businessId}/catalog/items/{itemId}/booking`, behind `public_scheduling`. The answer is the same
// shape whether booking was ever on or not, and every word and limit in it is the server's.

/** Why booking can't be switched on now, in a sentence. */
@JsonClass(generateAdapter = true)
data class ServiceBookingBlockDto(
    val code: String? = null,
    val text: String? = null,
)

/** One way customers can pay: `full`, `deposit` or `visit`, drawn in the order it comes. */
@JsonClass(generateAdapter = true)
data class ServicePayChoiceDto(
    val key: String = "",
    val label: String = "",
    val detail: String? = null,
    val available: Boolean = true,
    @Json(name = "why_not") val whyNot: String? = null,
)

/** A service's online booking as it is set now. */
@JsonClass(generateAdapter = true)
data class ServiceBookingDto(
    val on: Boolean = false,
    @Json(name = "can_change") val canChange: Boolean = false,
    val blocked: ServiceBookingBlockDto? = null,
    val pay: String? = null,
    @Json(name = "pay_choices") val payChoices: List<ServicePayChoiceDto> = emptyList(),
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
    @Json(name = "requires_approval") val requiresApproval: Boolean = false,
    @Json(name = "staff_user_ids") val staffUserIds: List<String> = emptyList(),
    /** "Customers see the times you're open." */
    @Json(name = "hours_text") val hoursText: String? = null,
    @Json(name = "book_url") val bookUrl: String? = null,
)

/** `{ booking }`. */
@JsonClass(generateAdapter = true)
data class ServiceBookingResponse(
    val booking: ServiceBookingDto,
)

/** Body for the change; anything left out keeps its value. */
@JsonClass(generateAdapter = true)
data class ServiceBookingRequest(
    val on: Boolean,
    val pay: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
    @Json(name = "requires_approval") val requiresApproval: Boolean? = null,
    @Json(name = "staff_user_ids") val staffUserIds: List<String>? = null,
)
