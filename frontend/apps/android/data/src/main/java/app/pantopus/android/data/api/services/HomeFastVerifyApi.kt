package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.models.homes.IdCheckResponse
import app.pantopus.android.data.api.models.homes.IdCheckStartRequest
import app.pantopus.android.data.api.models.homes.IdCheckStartResponse
import app.pantopus.android.data.api.models.homes.LocationChallengeResponse
import app.pantopus.android.data.api.models.homes.LocationCheckRequest
import app.pantopus.android.data.api.models.homes.LocationCheckResponse
import app.pantopus.android.data.api.models.homes.OwnerNoticeResponse
import app.pantopus.android.data.api.models.homes.OwnerObjectionRequest
import app.pantopus.android.data.api.models.homes.OwnerObjectionResponse
import app.pantopus.android.data.api.models.homes.PhoneCheckStartRequest
import app.pantopus.android.data.api.models.homes.PhoneCheckStartResponse
import app.pantopus.android.data.api.models.homes.PhoneCheckVerifyRequest
import app.pantopus.android.data.api.models.homes.PhoneCheckVerifyResponse
import app.pantopus.android.data.api.models.homes.PostcardReportRequest
import app.pantopus.android.data.api.models.homes.PostcardReportResponse
import app.pantopus.android.data.api.models.homes.SaleAnswerRequest
import app.pantopus.android.data.api.models.homes.SaleAnswerResponse
import app.pantopus.android.data.api.models.plans.FeatureFlagResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Faster home verification (FASTVERIFY SPEC section 4). Every route answers 404 `FAST_CHECK_OFF` while
 * `home_fast_verify` is off, and the apps then keep today's screens.
 */
@Suppress("TooManyFunctions") // One verification area; each function is one route.
interface HomeFastVerifyApi {
    /**
     * `GET /api/homes/:id/verify-options`: the person's level here and the ways to verify they have now. [version] asks
     * for the answer the new screens need (VERIFY2); a server without it, or with its switch off, answers as before.
     */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/homes/{id}/verify-options")
    suspend fun verifyOptions(
        @Path("id") homeId: String,
        @Query("v") version: Int = HomeVerifyOptions.VERSION_WITHOUT_DOCUMENTS,
    ): HomeVerifyOptions

    /**
     * `GET /api/feature-flags/home_short_add` (`backend/routes/featureFlags.js:30`): Add Home in two steps. Read before
     * any Home exists, so it can't come from [verifyOptions].
     */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/feature-flags/home_short_add")
    suspend fun shortAddHomeFlag(): FeatureFlagResponse

    /**
     * `POST /api/public/postcard-report`: "This wasn't me" for a card someone else asked for (`home_postcard_scan`).
     * Answers `{ recorded: true }` for any input; 404 while the flag is off.
     */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/public/postcard-report")
    suspend fun reportPostcard(
        @Body body: PostcardReportRequest,
    ): PostcardReportResponse

    /** `POST /api/homes/:id/fast-check/phone/start`: texts a code (`home_fast_verify_phone`). */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/fast-check/phone/start")
    suspend fun startPhoneCheck(
        @Path("id") homeId: String,
        @Body body: PhoneCheckStartRequest,
    ): PhoneCheckStartResponse

    /** `POST /api/homes/:id/fast-check/phone/verify`: the code, then the records' match. */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/fast-check/phone/verify")
    suspend fun verifyPhoneCheck(
        @Path("id") homeId: String,
        @Body body: PhoneCheckVerifyRequest,
    ): PhoneCheckVerifyResponse

    /** `POST /api/homes/:id/fast-check/location/challenge` (`home_fast_verify_location`, apps only). */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/fast-check/location/challenge")
    suspend fun locationChallenge(
        @Path("id") homeId: String,
    ): LocationChallengeResponse

    /** `POST /api/homes/:id/fast-check/location`: one reading and its device proof. */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/fast-check/location")
    suspend fun checkLocation(
        @Path("id") homeId: String,
        @Body body: LocationCheckRequest,
    ): LocationCheckResponse

    /** `POST /api/homes/:id/fast-check/id/start`: Stripe's page for a photo of the ID and a selfie (`home_verify_v2`). */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/fast-check/id/start")
    suspend fun startIdCheck(
        @Path("id") homeId: String,
        @Body body: IdCheckStartRequest = IdCheckStartRequest(),
    ): IdCheckStartResponse

    /** `GET /api/homes/:id/fast-check/id`: where the ID check stands; the server reads Stripe again. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/homes/{id}/fast-check/id")
    suspend fun idCheck(
        @Path("id") homeId: String,
    ): IdCheckResponse

    /** `POST /api/homes/:id/sale-answer`: after a recorded sale, does the person still live here? */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/sale-answer")
    suspend fun answerSale(
        @Path("id") homeId: String,
        @Body body: SaleAnswerRequest,
    ): SaleAnswerResponse

    /** `GET /api/homes/:id/ownership-claims/:claimId/owner-notice`: for the people at the home; 404 for anyone else. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/homes/{id}/ownership-claims/{claimId}/owner-notice")
    suspend fun ownerNotice(
        @Path("id") homeId: String,
        @Path("claimId") claimId: String,
    ): OwnerNoticeResponse

    /** `POST /api/homes/:id/ownership-claims/:claimId/objection`: "This isn't right". */
    @Headers("Cache-Control: no-cache, no-store")
    @POST("api/homes/{id}/ownership-claims/{claimId}/objection")
    suspend fun objectToOwner(
        @Path("id") homeId: String,
        @Path("claimId") claimId: String,
        @Body body: OwnerObjectionRequest,
    ): OwnerObjectionResponse
}
