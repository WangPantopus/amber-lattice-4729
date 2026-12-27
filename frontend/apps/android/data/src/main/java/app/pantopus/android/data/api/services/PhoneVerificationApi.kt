package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.phone.PhoneAccountResponse
import app.pantopus.android.data.api.models.phone.PhoneStartRequest
import app.pantopus.android.data.api.models.phone.PhoneStartResponse
import app.pantopus.android.data.api.models.phone.PhoneVerifyRequest
import app.pantopus.android.data.api.models.phone.PhoneVerifyResponse
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST

/** Proving the account's own mobile number (`backend/routes/userPhone.js`). */
interface PhoneVerificationApi {
    /** The signed-in person's profile: `phone_verified_at`, `masked_phone` and `phone_verify_available`; an older server has none. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/users/profile")
    suspend fun account(): Response<PhoneAccountResponse>

    /** Texts a code to the number, or calls and reads it out. */
    @POST("api/users/me/phone/start")
    suspend fun start(
        @Body body: PhoneStartRequest,
    ): PhoneStartResponse

    /** The code back: the number is the account's from here on. */
    @POST("api/users/me/phone/verify")
    suspend fun verify(
        @Body body: PhoneVerifyRequest,
    ): PhoneVerifyResponse
}
