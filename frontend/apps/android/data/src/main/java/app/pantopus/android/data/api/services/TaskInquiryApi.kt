package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.gigs.TaskBusinessChoicesDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryMessageBody
import app.pantopus.android.data.api.models.gigs.TaskInquiryReceiptDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryReplyDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryRoomBody
import app.pantopus.android.data.api.models.gigs.TaskInquiryRoomDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Asking a local business about one's own open task. Reads are never stored. */
interface TaskInquiryApi {
    /** Who can be asked; it contacts nobody. 404 where the task has nobody to suggest. Route `backend/routes/gigs.js:3752`. */
    @Headers("Cache-Control: no-store")
    @GET("api/gigs/{gigId}/outreach")
    suspend fun businesses(
        @Path("gigId") gigId: String,
    ): TaskBusinessChoicesDto

    /** The chat with the business, made only on Send. Route `backend/routes/businesses.js:4892`. */
    @POST("api/businesses/{businessId}/inbox/start")
    suspend fun room(
        @Path("businessId") businessId: String,
        @Body body: TaskInquiryRoomBody,
    ): TaskInquiryRoomDto

    /** The question. The server checks the task, the business and the words again: 409 `QUOTE_REQUEST_CHANGED`, nothing sent. */
    @POST("api/chat/messages")
    suspend fun ask(
        @Body body: TaskInquiryMessageBody,
    ): TaskInquiryReplyDto

    /** Whether that one question arrived, without sending it again. Route `backend/routes/chats.js:1608`. */
    @Headers("Cache-Control: no-store")
    @GET("api/chat/rooms/{roomId}/quote-requests/{clientMessageId}")
    suspend fun receipt(
        @Path("roomId") roomId: String,
        @Path("clientMessageId") clientMessageId: String,
        @Query("gigId") gigId: String,
        @Query("scopeVersion") scopeVersion: Int,
        @Query("businessUserId") businessUserId: String,
    ): TaskInquiryReceiptDto
}
