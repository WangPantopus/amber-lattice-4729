package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// "Allow online booking" on one of a business's services (Wave C, December 8, 2026): GET and POST
// `/api/businesses/{businessId}/catalog/items/{itemId}/booking`, behind `public_scheduling`. The answer is the same
// shape whether booking was ever on or not, and every word and limit in it is the server's.

/** Why booking can't be switched on now, or is on and customers can't book, in a sentence. */
@JsonClass(generateAdapter = true)
data class ServiceBookingBlockDto(
    val code: String? = null,
    val text: String? = null,
    /** What mends it: `hours` · `location` · `payouts` · `service` · `booking_page`. */
    val fix: String? = null,
)

/** One way to pay (`full`, `deposit`, `visit`), one place or one rule for cancelling, drawn in the order it comes. */
@JsonClass(generateAdapter = true)
data class ServiceChoiceDto(
    val key: String = "",
    val label: String = "",
    val detail: String? = null,
    val available: Boolean = true,
    @Json(name = "why_not") val whyNot: String? = null,
    /** Of a way to pay: whether it asks what a customer who cancels gets back. */
    @Json(name = "asks_cancel") val asksCancel: Boolean = false,
)

/** A service's online booking as it is set now. */
@JsonClass(generateAdapter = true)
data class ServiceBookingDto(
    val on: Boolean = false,
    @Json(name = "can_change") val canChange: Boolean = false,
    val blocked: ServiceBookingBlockDto? = null,
    val pay: String? = null,
    @Json(name = "pay_choices") val payChoices: List<ServiceChoiceDto> = emptyList(),
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    /** What a customer who cancels gets back: the key of one of the choices. */
    val cancel: String? = null,
    @Json(name = "cancel_choices") val cancelChoices: List<ServiceChoiceDto> = emptyList(),
    @Json(name = "duration_min") val durationMin: Int? = null,
    @Json(name = "requires_approval") val requiresApproval: Boolean = false,
    @Json(name = "staff_user_ids") val staffUserIds: List<String> = emptyList(),
    /** "Customers see the times you're open." */
    @Json(name = "hours_text") val hoursText: String? = null,
    @Json(name = "book_url") val bookUrl: String? = null,
    /** Null when neither of the choices is how it's done (a phone or video call set in Scheduling). */
    val where: String? = null,
    @Json(name = "where_choices") val whereChoices: List<ServiceChoiceDto> = emptyList(),
    /** What it needs of the business's rooms and equipment; absent from an older server. */
    val needs: ServiceNeedsDto? = null,
    /** Several people share one start; absent from an older server. */
    @Json(name = "is_class") val isClass: Boolean = false,
    /** After a change: a sentence to show once. */
    val note: String? = null,
    /** What else customers can do with it; null where there is nothing to choose, and from a server that doesn't say. */
    val ways: ServiceWaysSheetDto? = null,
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
    val where: String? = null,
    val cancel: String? = null,
    /** Only when the person changed it: left out, what somebody else chose meanwhile stays. */
    val needs: List<ServiceNeedDto>? = null,
)
