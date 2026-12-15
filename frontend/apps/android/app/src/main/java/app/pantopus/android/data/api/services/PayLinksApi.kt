package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.CounterPageDto
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.Path

/**
 * Paying a business by link or at its counter: `backend/routes/payLinks.js`, mounted at `/api/pay-links`. Nothing here
 * is kept on the phone (`no-store`): a payment page is as it is now.
 */
interface PayLinksApi {
    /** `GET /api/pay-links/b/:username`: the business's counter. 404 when there is no such business. */
    @Headers("Cache-Control: no-store")
    @GET("api/pay-links/b/{username}")
    suspend fun counter(
        @Path("username") username: String,
    ): CounterPageDto
}
