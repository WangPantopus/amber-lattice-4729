package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.listings.ChangeShopWatchBody
import app.pantopus.android.data.api.models.listings.DeleteItemSearchResponse
import app.pantopus.android.data.api.models.listings.ShopWatchAnswerDto
import app.pantopus.android.data.api.models.listings.ShopWatchListDto
import app.pantopus.android.data.api.models.listings.StartShopWatchBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path

/** A person's shop watches. Route `backend/routes/marketplace.js`. */
interface ShopWatchesApi {
    /** `GET /api/marketplace/watches` — for words and for exact items, newest first. */
    @GET("api/marketplace/watches")
    suspend fun all(): ShopWatchListDto

    /** `POST /api/marketplace/watches` — watches one exact item. 400 `WATCH_MET` when it is so already. */
    @POST("api/marketplace/watches")
    suspend fun start(
        @Body body: StartShopWatchBody,
    ): ShopWatchAnswerDto

    /** `PATCH /api/marketplace/watches/:id` — pauses it, lets it go on, or starts it again for so many days from now. */
    @PATCH("api/marketplace/watches/{id}")
    suspend fun change(
        @Path("id") id: String,
        @Body body: ChangeShopWatchBody,
    ): ShopWatchAnswerDto

    /** `POST /api/marketplace/watches/pause` — pauses all of them, or lets all go on. */
    @POST("api/marketplace/watches/pause")
    suspend fun pauseAll(
        @Body body: ChangeShopWatchBody,
    ): ShopWatchListDto

    /** `DELETE /api/marketplace/saved-searches/:id` — a watch is a saved search. */
    @DELETE("api/marketplace/saved-searches/{id}")
    suspend fun stop(
        @Path("id") id: String,
    ): DeleteItemSearchResponse
}
