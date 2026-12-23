package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.mailbox.CardWantedBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST

/** Plain counts of what the sheet is missing, over the client that never says who is signed in. */
interface CardCountApi {
    /** `POST /api/public/funnel-events` — route `backend/routes/public.js`; answers 204 whatever it is sent. */
    @POST("api/public/funnel-events")
    suspend fun wanted(
        @Body body: CardWantedBody,
    ): Response<Unit>
}
