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
    @Json(name = "provider_request") val provider: MyWaitlistProvider? = null,
    @Json(name = "desired_from") val desiredFrom: String? = null,
    @Json(name = "desired_to") val desiredTo: String? = null,
    @Json(name = "created_at") val createdAt: String,
)

@JsonClass(generateAdapter = true)
data class MyWaitlistResponse(val waitlist: List<MyWaitlistEntryDto>)

@JsonClass(generateAdapter = true)
data class MyWaitlistProvider(
    val name: String? = null,
    @Json(name = "duration_min") val durationMin: Int? = null,
)

/** A provider request is account-only. It never forwards a name or an email address. */
@JsonClass(generateAdapter = true)
data class ProviderWaitlistRequest(
    @Json(name = "expected_actor_id") val actorId: String,
    @Json(name = "expected_event_type_id") val eventId: String,
    @Json(name = "requested_host_id") val hostId: String,
    @Json(name = "duration_min") val durationMin: Int,
    @Json(name = "terms_revision") val termsRevision: String,
    @Json(name = "desired_from") val from: String,
    @Json(name = "desired_to") val to: String,
    @Json(name = "client_request_id") val clientRequestId: String,
)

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

/** A public opening has no customer or request token in its URL. Only its recipient can see the private cutoff. */
@JsonClass(generateAdapter = true)
data class WaitlistOfferQuery(
    @Json(name = "expected_actor_id") val actorId: String,
    @Json(name = "event_type_id") val serviceId: String,
    @Json(name = "requested_host_id") val providerId: String,
    @Json(name = "start_at") val start: String,
    @Json(name = "duration_min") val minutes: Int,
    @Json(name = "terms_revision") val revision: String,
)

@JsonClass(generateAdapter = true)
data class WaitlistOfferReceipt(
    val waiting: Boolean,
    @Json(name = "desired_from") val from: String,
    @Json(name = "desired_to") val to: String,
)
