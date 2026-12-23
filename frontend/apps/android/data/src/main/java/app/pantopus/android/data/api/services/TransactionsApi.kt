package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.transactions.TransactionsPageDto
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.Query

/** The customer's one list of orders, bookings, quotes, packages and paid plans. Never kept in the HTTP cache. */
interface TransactionsApi {
    /** `GET /api/me/transactions`. A [cursor] belongs to its own [filter] and [kind]. */
    @Headers("Cache-Control: no-store")
    @GET("api/me/transactions")
    suspend fun page(
        @Query("filter") filter: String,
        @Query("kind") kind: String?,
        @Query("cursor") cursor: String?,
    ): TransactionsPageDto
}
