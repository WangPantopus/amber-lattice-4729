package app.pantopus.android.data.api.models.posts

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** Wave B: optional validated single action chip attached to a verified business Pulse reply. */
@JsonClass(generateAdapter = true)
data class BusinessReplyAttachmentRequest(
    val type: String,
    val id: String? = null,
    @Json(name = "plan_id") val planId: String? = null,
    @Json(name = "event_type_id") val eventTypeId: String? = null,
)

/**
 * `POST /api/posts/:id/comments` body. `parentCommentId` is omitted for
 * top-level comments. Route: `backend/routes/posts.js:2431`.
 */
@JsonClass(generateAdapter = true)
data class PostCommentRequest(
    val comment: String,
    val parentCommentId: String? = null,
    val clientRequestId: String? = null,
    /** `pen_name` for made-up name, `business` for a verified business reply (Wave B), or null for personal. */
    val postAs: String? = null,
    /** Target verified business user id when `postAs == "business"`. */
    val businessId: String? = null,
    /** Optional validated single action chip on a verified business reply. */
    val attachment: BusinessReplyAttachmentRequest? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessReplyWeeklyQuotaDto(
    val used: Int = 0,
    val limit: Int = 5,
    val remaining: Int = 5,
)

@JsonClass(generateAdapter = true)
data class BusinessReplyCatalogChoiceDto(
    val id: String,
    val name: String = "",
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class BusinessReplyPlanChoiceDto(
    @Json(name = "plan_id") val planId: String,
    val title: String = "Upcoming plan",
)

@JsonClass(generateAdapter = true)
data class BusinessReplyBookingChoiceDto(
    @Json(name = "event_type_id") val eventTypeId: String,
    val name: String = "",
)

@JsonClass(generateAdapter = true)
data class BusinessReplyAttachmentChoicesDto(
    @Json(name = "catalog_items") val catalogItems: List<BusinessReplyCatalogChoiceDto> = emptyList(),
    val plans: List<BusinessReplyPlanChoiceDto> = emptyList(),
    @Json(name = "booking_links") val bookingLinks: List<BusinessReplyBookingChoiceDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class BusinessReplyOptionDto(
    @Json(name = "business_id") val businessId: String,
    val name: String = "Business",
    val username: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
    val verified: Boolean = false,
    @Json(name = "reply_basis") val replyBasis: String = "organic_match",
    @Json(name = "already_replied") val alreadyReplied: Boolean = false,
    @Json(name = "total_replies_on_post") val totalRepliesOnPost: Int = 0,
    @Json(name = "can_reply") val canReply: Boolean = false,
    @Json(name = "can_reply_followup") val canReplyFollowup: Boolean = false,
    @Json(name = "weekly_replies") val weeklyReplies: BusinessReplyWeeklyQuotaDto = BusinessReplyWeeklyQuotaDto(),
    @Json(name = "attachment_choices") val attachmentChoices: BusinessReplyAttachmentChoicesDto = BusinessReplyAttachmentChoicesDto(),
)

@JsonClass(generateAdapter = true)
data class BusinessReplyOptionsResponse(
    val options: List<BusinessReplyOptionDto> = emptyList(),
)

/** `POST /api/posts/:id/comments` envelope — returns the new row. */
@JsonClass(generateAdapter = true)
data class PostCommentCreateResponse(
    val message: String? = null,
    val comment: PostCommentDto,
)

/** `GET /api/posts/:id/comments` envelope. Route: `backend/routes/posts.js:2520`. */
@JsonClass(generateAdapter = true)
data class PostCommentsResponse(
    val comments: List<PostCommentDto> = emptyList(),
)
