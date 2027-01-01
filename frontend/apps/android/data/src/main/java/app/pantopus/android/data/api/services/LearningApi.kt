@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.ai.AIMemoryListResponse
import app.pantopus.android.data.api.models.deals.AgainBody
import app.pantopus.android.data.api.models.deals.AgainDto
import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.models.deals.ForgottenResponse
import app.pantopus.android.data.api.models.deals.LearningAskAgainBody
import app.pantopus.android.data.api.models.deals.LearningPageResponse
import app.pantopus.android.data.api.models.deals.LearningSourceBody
import app.pantopus.android.data.api.models.deals.PreferenceEditBody
import app.pantopus.android.data.api.models.deals.PreferenceResponse
import app.pantopus.android.data.api.models.deals.RepeatPageResponse
import app.pantopus.android.data.api.models.deals.SuggestionAnswerBody
import app.pantopus.android.data.api.models.deals.SuggestionAnswerResponse
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Learning and what is remembered (docs/product/deal-agent/10-learning-contract.md; `backend/routes/dealLearning.js`). Every
 * route under `api/ai/learning` answers `404 LEARNING_OFF` while `deal_learning` is off; what was remembered can still be
 * forgotten.
 */
@Suppress("TooManyFunctions") // one function per route
interface LearningApi {
    /** `GET /api/ai/learning`: the sources, a suggestion, what is remembered and what was declined. */
    @GET("api/ai/learning")
    suspend fun page(
        @Query("device_time_zone") zone: String,
    ): LearningPageResponse

    /** `PUT /api/ai/learning/sources/:id`: one source on or off. The answer is the page again. */
    @PUT("api/ai/learning/sources/{id}")
    suspend fun source(
        @Path("id") id: String,
        @Body body: LearningSourceBody,
    ): LearningPageResponse

    /** `POST /api/ai/learning/ask-again`: what was declined may be asked once more. */
    @POST("api/ai/learning/ask-again")
    suspend fun askAgain(
        @Body body: LearningAskAgainBody,
    ): LearningPageResponse

    /** `POST /api/ai/learning/suggestion`: `409 SUGGESTION_CHANGED` when it says something else by now. */
    @POST("api/ai/learning/suggestion")
    suspend fun answerSuggestion(
        @Body body: SuggestionAnswerBody,
    ): SuggestionAnswerResponse

    /** `POST /api/ai/learning/again`: the same question with its answer in it. `404 NOTHING_TO_ANSWER`: take it away. */
    @POST("api/ai/learning/again")
    suspend fun answerAgain(
        @Body body: AgainBody,
    ): AgainDto

    /** `DELETE /api/ai/learning/again`: the answer is taken back. */
    @DELETE("api/ai/learning/again")
    suspend fun takeBackAgain(
        @Query("type") type: String,
        @Query("id") id: String,
    ): Unit

    /** `GET /api/ai/learning/preferences/:id`. */
    @GET("api/ai/learning/preferences/{id}")
    suspend fun preference(
        @Path("id") id: String,
        @Query("device_time_zone") zone: String,
    ): PreferenceResponse

    /** `PATCH /api/ai/learning/preferences/:id`: another choice, in their own word. */
    @PATCH("api/ai/learning/preferences/{id}")
    suspend fun editPreference(
        @Path("id") id: String,
        @Body body: PreferenceEditBody,
    ): PreferenceResponse

    /** `POST /api/ai/learning/preferences/:id/keep`: "Keep using it", for one that is put aside. */
    @POST("api/ai/learning/preferences/{id}/keep")
    suspend fun keepPreference(
        @Path("id") id: String,
    ): PreferenceResponse

    /** `GET /api/ai/memory` with preferences as themselves: this build opens them. */
    @GET("api/ai/memory")
    suspend fun memory(
        @Query("opens") opens: String = "preference",
    ): AIMemoryListResponse

    /** `DELETE /api/ai/memory/:id`, answering what it touched. */
    @DELETE("api/ai/memory/{id}")
    suspend fun forget(
        @Path("id") id: String,
        @Query("touched") touched: Boolean = true,
    ): ForgottenResponse

    /**
     * `POST /api/ai/deals/preview` with terms as the server gave them, and `repeat` beside them. The body is written by hand:
     * a field that is `null` has to arrive as `null`.
     */
    @POST("api/ai/deals/preview")
    suspend fun preview(
        @Body body: RequestBody,
    ): FieldsPreviewResponse

    /** `GET /api/ai/deals/:id` of something that repeats. */
    @GET("api/ai/deals/{id}")
    suspend fun repeatPage(
        @Path("id") id: String,
    ): RepeatPageResponse

    /** `DELETE /api/ai/memory`: "Forget everything", answering what it touched. */
    @DELETE("api/ai/memory")
    suspend fun forgetAll(
        @Query("touched") touched: Boolean = true,
    ): ForgottenResponse
}
