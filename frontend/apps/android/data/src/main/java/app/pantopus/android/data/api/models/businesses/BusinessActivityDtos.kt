package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** Who did it: the teammate, as the members list names them. */
@JsonClass(generateAdapter = true)
data class BusinessActivityActorDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
)

/** The seat they did it from, when the business gave them one. */
@JsonClass(generateAdapter = true)
data class BusinessActivitySeatDto(
    @Json(name = "display_name") val displayName: String? = null,
)

/** One line of the activity log (`BusinessAuditLog`). */
@JsonClass(generateAdapter = true)
data class BusinessActivityEntryDto(
    val id: String,
    val action: String,
    val metadata: Map<String, Any?>? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    val actor: BusinessActivityActorDto? = null,
    @Json(name = "actor_seat") val actorSeat: BusinessActivitySeatDto? = null,
)

/** `GET /api/businesses/:id/audit-log`. */
@JsonClass(generateAdapter = true)
data class BusinessActivityResponse(
    val entries: List<BusinessActivityEntryDto> = emptyList(),
)

/** Body for `POST /api/businesses/:id/transfer-ownership`. */
@JsonClass(generateAdapter = true)
data class TransferOwnershipRequest(
    @Json(name = "to_user_id") val toUserId: String,
)
