package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.saved.SavedPageDto
import app.pantopus.android.data.api.models.saved.SavedPlanDto
import app.pantopus.android.data.api.models.saved.SavedProductIdsDto
import app.pantopus.android.data.api.models.saved.SavedRemovedDto
import app.pantopus.android.data.api.models.saved.SavedRestoredDto
import app.pantopus.android.data.api.models.saved.SavedUndoBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/** Everything a person saved, whatever it is; only ever their own. Routes `backend/routes/saved.js`. */
interface SavedApi {
    /** `GET /api/saved` — newest save first, with each category's count; [words] finds by what a row says. */
    @GET("api/saved")
    suspend fun list(
        @Query("category") category: String?,
        @Query("cursor") cursor: String?,
        @Query("limit") limit: Int,
        @Query("q") words: String?,
    ): SavedPageDto

    /** `DELETE /api/saved/:kind/:id` — takes one off, even one that is gone. */
    @DELETE("api/saved/{kind}/{id}")
    suspend fun remove(
        @Path("kind") kind: String,
        @Path("id") id: String,
    ): SavedRemovedDto

    /** `POST /api/saved/undo` — puts it back where it was. */
    @POST("api/saved/undo")
    suspend fun undo(
        @Body body: SavedUndoBody,
    ): SavedRestoredDto

    /** `PUT /api/saved/product/:id` — saves one product or service of a business. */
    @PUT("api/saved/product/{id}")
    suspend fun saveProduct(
        @Path("id") id: String,
    ): SavedPlanDto

    /** `GET /api/saved/products` — which of a business's products and services are saved, for its page. */
    @GET("api/saved/products")
    suspend fun productsAt(
        @Query("business_id") businessId: String,
    ): SavedProductIdsDto

    /** `PUT /api/saved/plan/:id` — saves a plan. */
    @PUT("api/saved/plan/{id}")
    suspend fun savePlan(
        @Path("id") id: String,
    ): SavedPlanDto
}
