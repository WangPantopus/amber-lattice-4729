package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessCatalogBulkResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogCategoriesResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogCategoryRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogCategoryResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemEnvelope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemsResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogMessageResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogReorderRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogStatusRequest
import app.pantopus.android.data.api.models.businesses.CatalogItemCountsRequest
import app.pantopus.android.data.api.models.businesses.CatalogItemPhotoDto
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Owner-side catalog CRUD. Kept off [BusinessesApi] (which is heavily
 * shared) so the catalog manager owns one cohesive surface.
 *
 * Every route is permission-gated server side: `catalog.manage` for
 * category writes + item delete, `catalog.edit` for item create / update /
 * reorder, `catalog.view` for the reads.
 *
 * iOS twin: `Core/Networking/Endpoints/BusinessCatalogEndpoints.swift`.
 */
@Suppress("TooManyFunctions")
interface BusinessCatalogApi {
    /**
     * `GET /api/businesses/:businessId/catalog/categories` — active
     * categories, `sort_order` ascending.
     * Route `backend/routes/businesses.js:2247`.
     */
    @GET("api/businesses/{businessId}/catalog/categories")
    suspend fun categories(
        @Path("businessId") businessId: String,
    ): BusinessCatalogCategoriesResponse

    /**
     * `POST /api/businesses/:businessId/catalog/categories` — create a
     * category (`name` required).
     * Route `backend/routes/businesses.js:2215`.
     */
    @POST("api/businesses/{businessId}/catalog/categories")
    suspend fun createCategory(
        @Path("businessId") businessId: String,
        @Body body: BusinessCatalogCategoryRequest,
    ): BusinessCatalogCategoryResponse

    /**
     * `PATCH /api/businesses/:businessId/catalog/categories/:catId` —
     * rename / re-describe a category.
     * Route `backend/routes/businesses.js:2277`.
     */
    @PATCH("api/businesses/{businessId}/catalog/categories/{categoryId}")
    suspend fun updateCategory(
        @Path("businessId") businessId: String,
        @Path("categoryId") categoryId: String,
        @Body body: BusinessCatalogCategoryRequest,
    ): BusinessCatalogCategoryResponse

    /**
     * `DELETE /api/businesses/:businessId/catalog/categories/:catId` —
     * soft-delete (`is_active = false`).
     * Route `backend/routes/businesses.js:2308`.
     */
    @DELETE("api/businesses/{businessId}/catalog/categories/{categoryId}")
    suspend fun deleteCategory(
        @Path("businessId") businessId: String,
        @Path("categoryId") categoryId: String,
    ): BusinessCatalogMessageResponse

    /**
     * `GET /api/businesses/:businessId/catalog/items` decoded with the
     * owner-editable row shape (`status` / `sort_order` / `category_id`).
     * Route `backend/routes/businesses.js:2386`.
     */
    @GET("api/businesses/{businessId}/catalog/items")
    suspend fun items(
        @Path("businessId") businessId: String,
        /** `active,draft` or `archived`. */
        @Query("status") status: String,
        @Query("limit") limit: Int,
        @Query("offset") offset: Int,
    ): BusinessCatalogManagedItemsResponse

    /** `POST …/catalog/items/bulk`: one change to these items, all or none (`catalog.edit`; archiving, `catalog.manage`). */
    @POST("api/businesses/{businessId}/catalog/items/bulk")
    suspend fun setStatus(
        @Path("businessId") businessId: String,
        @Body body: BusinessCatalogStatusRequest,
    ): BusinessCatalogBulkResponse

    /** `POST /api/upload/catalog-item-media/:businessId` (`backend/routes/upload.js`): a photo of something it sells. */
    @Multipart
    @POST("api/upload/catalog-item-media/{businessId}")
    suspend fun uploadItemPhoto(
        @Path("businessId") businessId: String,
        @Part file: MultipartBody.Part,
    ): CatalogItemPhotoDto

    /**
     * `POST /api/businesses/:businessId/catalog/items` — create an item.
     * Route `backend/routes/businesses.js:2339`.
     */
    @POST("api/businesses/{businessId}/catalog/items")
    suspend fun createItem(
        @Path("businessId") businessId: String,
        @Body body: BusinessCatalogItemRequest,
    ): BusinessCatalogItemEnvelope

    /**
     * `PATCH /api/businesses/:businessId/catalog/items/:itemId` — update an
     * item. Route `backend/routes/businesses.js:2425`.
     */
    @PATCH("api/businesses/{businessId}/catalog/items/{itemId}")
    suspend fun updateItem(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body body: BusinessCatalogItemRequest,
    ): BusinessCatalogItemEnvelope

    /** `{ big_item_cents }`, or null for none. Requires `catalog.edit` and `finance.manage`. */
    @PATCH("api/businesses/{businessId}/catalog/items/{itemId}/big-item")
    suspend fun setBigItem(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body body: RequestBody,
    ): ResponseBody

    /** The same route with only the counts by size: how many are left of each. Requires `catalog.edit`. */
    @PATCH("api/businesses/{businessId}/catalog/items/{itemId}")
    suspend fun setSizeCounts(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body body: CatalogItemCountsRequest,
    ): BusinessCatalogItemEnvelope

    /**
     * `DELETE /api/businesses/:businessId/catalog/items/:itemId` — archives
     * the item (`status = 'archived'`).
     * Route `backend/routes/businesses.js:2469`.
     */
    @DELETE("api/businesses/{businessId}/catalog/items/{itemId}")
    suspend fun deleteItem(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
    ): BusinessCatalogMessageResponse

    /**
     * `POST /api/businesses/:businessId/catalog/items/reorder` — bulk
     * `sort_order` write, body `{ items: [{ id, sort_order }] }`.
     * Route `backend/routes/businesses.js:2504`.
     */
    @POST("api/businesses/{businessId}/catalog/items/reorder")
    suspend fun reorderItems(
        @Path("businessId") businessId: String,
        @Body body: BusinessCatalogReorderRequest,
    ): BusinessCatalogMessageResponse
}
