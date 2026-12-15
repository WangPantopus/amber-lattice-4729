package app.pantopus.android.data.api.services

import okhttp3.ResponseBody
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.Streaming
import retrofit2.http.Url

/** Receipts, invoices and quotes as PDFs (`backend`: `/api/invoices/:id/receipt.pdf`, `/api/me/transactions/…`, `/api/quotes/:id/pdf`). */
interface ReceiptsApi {
    /** [path] is the server's own (`/api/…`), from the answer that named the paper. Never kept in the HTTP cache. */
    @Headers("Cache-Control: no-store")
    @Streaming
    @GET
    suspend fun pdf(
        @Url path: String,
    ): ResponseBody
}
