@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** A signed-in customer's own request. Delisted services can still be left, without their names. */
@JsonClass(generateAdapter = true)
data class MyWaitlistEntryDto(
    val id: String,
    @Json(name = "service_name") val serviceName: String? = null,
    @Json(name = "business_name") val businessName: String? = null,
    @Json(name = "desired_from") val desiredFrom: String? = null,
    @Json(name = "desired_to") val desiredTo: String? = null,
    @Json(name = "created_at") val createdAt: String,
)

@JsonClass(generateAdapter = true)
data class MyWaitlistResponse(val waitlist: List<MyWaitlistEntryDto>)

@JsonClass(generateAdapter = true)
data class MyWaitlistLeaveResponse(val waitlist: MyWaitlistReceipt)

@JsonClass(generateAdapter = true)
data class MyWaitlistReceipt(val id: String, val status: String)

/**
 * Event-type waitlist. `GET /event-types/:id/waitlist`,
 * `POST /waitlist/:id/promote`. Public join is `PublicWaitlistJoinRequest`
 * (see PublicBookingDtos).
 */
@JsonClass(generateAdapter = true)
data class WaitlistEntryDto(
    val id: String,
    @Json(name = "event_type_id") val eventTypeId: String? = null,
    @Json(name = "invitee_name") val inviteeName: String? = null,
    @Json(name = "invitee_email") val inviteeEmail: String? = null,
    @Json(name = "invitee_user_id") val inviteeUserId: String? = null,
    val status: String? = null,
    @Json(name = "created_at") val createdAt: String? = null,
)

/** `GET /event-types/:id/waitlist` — `{ waitlist: [...] }`. */
@JsonClass(generateAdapter = true)
data class GetWaitlistResponse(
    val waitlist: List<WaitlistEntryDto> = emptyList(),
)
