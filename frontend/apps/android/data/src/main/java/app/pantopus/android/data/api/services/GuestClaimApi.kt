package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.GuestClaimDto
import app.pantopus.android.data.api.models.businesses.GuestClaimPreviewDto
import app.pantopus.android.data.api.models.businesses.GuestClaimRequest
import retrofit2.http.Body
import retrofit2.http.POST

/** Saving what was paid without an account to one: `backend/routes/public.js`, mounted at `/api/public`. */
interface GuestClaimApi {
    /** `POST /api/public/guest-claim/preview`: what the link is for. Nothing is saved by asking. */
    @POST("api/public/guest-claim/preview")
    suspend fun preview(
        @Body body: GuestClaimRequest,
    ): GuestClaimPreviewDto

    /** `POST /api/public/guest-claim`: saves it to the signed-in account. Asked again by the same account, it answers the same. */
    @POST("api/public/guest-claim")
    suspend fun claim(
        @Body body: GuestClaimRequest,
    ): GuestClaimDto
}
