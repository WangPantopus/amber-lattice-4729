package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.chats.ChatItemActBody
import app.pantopus.android.data.api.models.chats.ChatItemActResponse
import app.pantopus.android.data.api.models.chats.ChatItemCardsBody
import app.pantopus.android.data.api.models.chats.ChatItemCardsResponse
import app.pantopus.android.data.api.models.chats.ChatItemCheckBody
import app.pantopus.android.data.api.models.chats.ChatItemCheckResponse
import app.pantopus.android.data.api.models.chats.ChatItemHomesResponse
import app.pantopus.android.data.api.models.chats.ChatItemMenuDto
import app.pantopus.android.data.api.models.chats.ChatItemMineResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Query

/**
 * Anything in Pantopus, in a chat: `backend/routes/chatItems.js`. Sending a thing is an ordinary chat message with
 * `metadata.item` or `metadata.ask`.
 */
interface ChatItemApi {
    /** What this person can send and ask for in this conversation. Route `backend/routes/chatItems.js` `GET /menu`. */
    @GET("api/chat/items/menu")
    suspend fun menu(
        @Query("room_id") roomId: String,
        @Query("as_business_user_id") asBusinessUserId: String? = null,
    ): ChatItemMenuDto

    /** Their own things, newest first, or the ones [search] finds. Route `GET /mine`. */
    @GET("api/chat/items/mine")
    suspend fun mine(
        @Query("room_id") roomId: String? = null,
        @Query("kind") kind: String? = null,
        @Query("q") search: String? = null,
        @Query("as_business_user_id") asBusinessUserId: String? = null,
        /** `invite`: the ones to invite the other person to. */
        @Query("for") purpose: String? = null,
    ): ChatItemMineResponse

    /** Their homes, to pick one to share. Route `GET /homes`. */
    @GET("api/chat/items/homes")
    suspend fun homes(): ChatItemHomesResponse

    /** One thing before it is sent, and who couldn't open it. Route `POST /check`. */
    @POST("api/chat/items/check")
    suspend fun check(
        @Body body: ChatItemCheckBody,
    ): ChatItemCheckResponse

    /** These messages' cards for this reader, read now. Route `POST /cards`. */
    @POST("api/chat/items/cards")
    suspend fun cards(
        @Body body: ChatItemCardsBody,
    ): ChatItemCardsResponse

    /** An answer pressed on a card. Route `POST /act`. */
    @POST("api/chat/items/act")
    suspend fun act(
        @Body body: ChatItemActBody,
    ): ChatItemActResponse
}
