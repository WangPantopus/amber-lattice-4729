package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.chats.AddToGroupChatBody
import app.pantopus.android.data.api.models.chats.AddToGroupChatResponse
import app.pantopus.android.data.api.models.chats.CreateGroupChatBody
import app.pantopus.android.data.api.models.chats.CreateGroupChatResponse
import app.pantopus.android.data.api.models.chats.GroupPeopleResponse
import app.pantopus.android.data.api.models.chats.RenameGroupChatBody
import app.pantopus.android.data.api.models.chats.RenameGroupChatResponse
import app.pantopus.android.data.api.models.plans.FeatureFlagResponse
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/** Group chats people start themselves (`backend/routes/chats.js`; the rules are in docs/product/group-chats.md). */
interface GroupChatApi {
    /** `GET /api/feature-flags/group_chats` (`backend/routes/featureFlags.js:34`): whether this person may start one. */
    @GET("api/feature-flags/group_chats")
    suspend fun groupChatsFlag(): FeatureFlagResponse

    /** `GET /api/chat/group/people`: who this person may add, and with [roomId] who is in that group already. */
    @Headers("Cache-Control: no-store")
    @GET("api/chat/group/people")
    suspend fun people(
        @Query("roomId") roomId: String? = null,
    ): GroupPeopleResponse

    /** `POST /api/chat/group`. */
    @POST("api/chat/group")
    suspend fun create(
        @Body body: CreateGroupChatBody,
    ): CreateGroupChatResponse

    /** `PUT /api/chat/rooms/:roomId`: a new name. */
    @PUT("api/chat/rooms/{roomId}")
    suspend fun rename(
        @Path("roomId") roomId: String,
        @Body body: RenameGroupChatBody,
    ): RenameGroupChatResponse

    /** `POST /api/chat/rooms/:roomId/participants`. */
    @POST("api/chat/rooms/{roomId}/participants")
    suspend fun add(
        @Path("roomId") roomId: String,
        @Body body: AddToGroupChatBody,
    ): AddToGroupChatResponse

    /** `DELETE /api/chat/rooms/:roomId/participants/:userId`: removes someone, or leaves (one's own id). */
    @DELETE("api/chat/rooms/{roomId}/participants/{userId}")
    suspend fun remove(
        @Path("roomId") roomId: String,
        @Path("userId") userId: String,
    ): ResponseBody

    /** `DELETE /api/chat/rooms/:roomId`: closes it for everyone. */
    @DELETE("api/chat/rooms/{roomId}")
    suspend fun close(
        @Path("roomId") roomId: String,
    ): ResponseBody
}
