package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.gigs.BookAgainPageDto
import app.pantopus.android.data.api.models.gigs.VisitAnswerBody
import app.pantopus.android.data.api.models.gigs.VisitAskBody
import app.pantopus.android.data.api.models.gigs.VisitRequestListDto
import app.pantopus.android.data.api.models.gigs.VisitRequestReplyDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** One new visit asked of a helper a person already had. Routes `backend/routes/gigRequests.js`. Reads are never stored. */
interface VisitRequestApi {
    /** What the form starts from, with the sums of [price]. 404: this finished task has no such button. */
    @Headers("Cache-Control: no-store")
    @GET("api/gigs/{gigId}/book-again")
    suspend fun page(
        @Path("gigId") gigId: String,
        @Query("price") price: Double? = null,
    ): BookAgainPageDto

    @POST("api/gigs/{gigId}/book-again")
    suspend fun ask(
        @Path("gigId") gigId: String,
        @Body body: VisitAskBody,
    ): VisitRequestReplyDto

    /** The person's own, sent and received. */
    @Headers("Cache-Control: no-store")
    @GET("api/gigs/requests")
    suspend fun list(): VisitRequestListDto

    /** For its two people; 404 for anyone else. */
    @Headers("Cache-Control: no-store")
    @GET("api/gigs/requests/{id}")
    suspend fun request(
        @Path("id") id: String,
    ): VisitRequestReplyDto

    @POST("api/gigs/requests/{id}/answer")
    suspend fun answer(
        @Path("id") id: String,
        @Body body: VisitAnswerBody,
    ): VisitRequestReplyDto
}
