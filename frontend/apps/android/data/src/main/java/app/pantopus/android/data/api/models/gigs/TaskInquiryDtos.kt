package app.pantopus.android.data.api.models.gigs

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Asking a local business about an open task: who can be asked, the one message, and its receipt. Camel case, as the
// routes answer.

/** `GET /api/gigs/:id/outreach`: a private list for the poster, this sign-in and this version of the task. */
@JsonClass(generateAdapter = true)
data class TaskBusinessChoicesDto(
    val actorId: String,
    val sessionScope: String,
    val gigId: String,
    val scopeVersion: Int,
    val updatedAt: String,
    /** What they list, in words ("Cleaning"). */
    val service: String,
    val businesses: List<TaskBusinessDto>,
    /** False once somebody has offered: only the businesses already asked are listed. An older server doesn't say. */
    val asking: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class TaskBusinessDto(
    val businessId: String,
    val name: String,
    /** In words, never where either of them is. */
    val distance: String,
    val rating: Double? = null,
    val reviewCount: Int = 0,
    val licenseVerified: Boolean = false,
    /** When this business was asked about this version of the task; null while it wasn't. */
    val sentAt: String? = null,
)

/** `POST /api/businesses/:id/inbox/start` for a question about a task. */
@JsonClass(generateAdapter = true)
data class TaskInquiryRoomBody(
    val source: String = "gig_outreach",
)

@JsonClass(generateAdapter = true)
data class TaskInquiryRoomDto(
    val roomId: String,
)

/** Which task and business a question is about; the server checks both again. */
@JsonClass(generateAdapter = true)
data class TaskInquiryReference(
    val gigId: String,
    val scopeVersion: Int,
    val businessUserId: String,
)

/** `POST /api/chat/messages` with the task it asks about. */
@JsonClass(generateAdapter = true)
data class TaskInquiryMessageBody(
    val roomId: String,
    val clientMessageId: String,
    val messageText: String,
    val quoteRequest: TaskInquiryReference,
    val messageType: String = "text",
)

@JsonClass(generateAdapter = true)
data class TaskInquiryReplyDto(
    val message: TaskInquiryMessageDto,
)

@JsonClass(generateAdapter = true)
data class TaskInquiryMessageDto(
    val id: String,
    @Json(name = "user_id") val userId: String,
    @Json(name = "room_id") val roomId: String,
    @Json(name = "client_message_id") val clientMessageId: String,
    val type: String,
    @Json(name = "message_text") val messageText: String,
    @Json(name = "created_at") val createdAt: String,
    @Json(name = "deleted_at") val deletedAt: String? = null,
)

/** `GET /api/chat/rooms/:roomId/quote-requests/:clientMessageId`: that one message arrived. */
@JsonClass(generateAdapter = true)
data class TaskInquiryReceiptDto(
    val sent: Boolean,
    val messageId: String,
    val sentAt: String,
)
