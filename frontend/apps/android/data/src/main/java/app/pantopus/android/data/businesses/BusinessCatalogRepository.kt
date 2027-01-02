package app.pantopus.android.data.businesses

import app.pantopus.android.data.api.models.businesses.BusinessCatalogBulkResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogCategoriesResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogCategoryRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogCategoryResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemEnvelope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemDto
import app.pantopus.android.data.api.models.businesses.BusinessCatalogManagedItemsResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogMessageResponse
import app.pantopus.android.data.api.models.businesses.BusinessCatalogReorderEntry
import app.pantopus.android.data.api.models.businesses.BusinessCatalogReorderRequest
import app.pantopus.android.data.api.models.businesses.BusinessCatalogStatusRequest
import app.pantopus.android.data.api.models.businesses.CatalogItemCountsRequest
import app.pantopus.android.data.api.models.businesses.CatalogItemPhotoDto
import app.pantopus.android.data.api.models.businesses.CatalogSizeCountsRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessCatalogApi
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wraps the owner catalog CRUD endpoints in the [NetworkResult] taxonomy.
 * Backs the catalog manager frame of the Business owner dashboard.
 *
 * iOS twin: `BusinessCatalogViewModel` calls the endpoints directly via
 * `APIClient` (iOS has no repository layer).
 */
@Singleton
open class BusinessCatalogRepository
    @Inject
    constructor(
        private val api: BusinessCatalogApi,
    ) {
        /** Active categories, `sort_order` ascending. */
        open suspend fun categories(businessId: String): NetworkResult<BusinessCatalogCategoriesResponse> =
            safeApiCall { api.categories(businessId) }

        /**
         * Every item with this status (`active,draft`, or `archived`), however long the catalog is. The list used to be
         * the first page alone, so a shop's hundred and first item could not be seen or changed here.
         */
        open suspend fun items(
            businessId: String,
            status: String = LISTED,
        ): NetworkResult<BusinessCatalogManagedItemsResponse> =
            safeApiCall {
                val all = LinkedHashMap<String, BusinessCatalogManagedItemDto>()
                var offset = 0
                do {
                    val page = api.items(businessId, status, PAGE, offset).items
                    // An item moved between two pages comes twice.
                    page.forEach { all.putIfAbsent(it.id, it) }
                    offset += PAGE
                } while (page.size == PAGE)
                BusinessCatalogManagedItemsResponse(all.values.toList())
            }

        /** Shown on the page, hidden as a draft, archived, or put back. */
        open suspend fun setStatus(
            businessId: String,
            itemId: String,
            status: String,
        ): NetworkResult<BusinessCatalogBulkResponse> =
            safeApiCall { api.setStatus(businessId, BusinessCatalogStatusRequest(listOf(itemId), status)) }

        /** Uploads a photo ([bytes], an image) for an item; it goes on the item when the item is saved. */
        open suspend fun uploadItemPhoto(
            businessId: String,
            bytes: ByteArray,
            mimeType: String,
        ): NetworkResult<CatalogItemPhotoDto> =
            safeApiCall {
                val part = MultipartBody.Part.createFormData("file", "item-photo", bytes.toRequestBody(mimeType.toMediaTypeOrNull()))
                api.uploadItemPhoto(businessId, part)
            }

        /** Create a category (`name` required). */
        open suspend fun createCategory(
            businessId: String,
            name: String,
            clientRequestId: String? = null,
        ): NetworkResult<BusinessCatalogCategoryResponse> =
            safeApiCall { api.createCategory(businessId, BusinessCatalogCategoryRequest(name = name, clientRequestId = clientRequestId)) }

        /** Rename a category. */
        open suspend fun renameCategory(
            businessId: String,
            categoryId: String,
            name: String,
        ): NetworkResult<BusinessCatalogCategoryResponse> =
            safeApiCall {
                api.updateCategory(businessId, categoryId, BusinessCatalogCategoryRequest(name = name))
            }

        /** Soft-delete a category. */
        open suspend fun deleteCategory(
            businessId: String,
            categoryId: String,
        ): NetworkResult<BusinessCatalogMessageResponse> = safeApiCall { api.deleteCategory(businessId, categoryId) }

        /** Create a catalog item. */
        open suspend fun createItem(
            businessId: String,
            body: BusinessCatalogItemRequest,
        ): NetworkResult<BusinessCatalogItemEnvelope> = safeApiCall { api.createItem(businessId, body) }

        /** Update a catalog item. */
        open suspend fun updateItem(
            businessId: String,
            itemId: String,
            body: BusinessCatalogItemRequest,
        ): NetworkResult<BusinessCatalogItemEnvelope> = safeApiCall { api.updateItem(businessId, itemId, body) }

        /** What one of it costs more to ship; null for nothing of its own, sent as an explicit null. */
        open suspend fun setBigItem(
            businessId: String,
            itemId: String,
            cents: Int?,
        ): NetworkResult<Unit> =
            safeApiCall {
                val body = "{\"big_item_cents\":${cents ?: "null"}}".toRequestBody("application/json; charset=utf-8".toMediaTypeOrNull())
                api.setBigItem(businessId, itemId, body).close()
            }

        /** How many are left of each size, and nothing else about the item. */
        open suspend fun setSizeCounts(
            businessId: String,
            itemId: String,
            counts: CatalogSizeCountsRequest,
        ): NetworkResult<BusinessCatalogItemEnvelope> =
            safeApiCall { api.setSizeCounts(businessId, itemId, CatalogItemCountsRequest(counts)) }

        /** Archive a catalog item (`status = 'archived'`). */
        open suspend fun deleteItem(
            businessId: String,
            itemId: String,
        ): NetworkResult<BusinessCatalogMessageResponse> = safeApiCall { api.deleteItem(businessId, itemId) }

        /** Persist a new ordering — `{ items: [{ id, sort_order }] }`. */
        open suspend fun reorderItems(
            businessId: String,
            orderedIds: List<String>,
        ): NetworkResult<BusinessCatalogMessageResponse> =
            safeApiCall {
                api.reorderItems(
                    businessId,
                    BusinessCatalogReorderRequest(
                        items = orderedIds.mapIndexed { index, id -> BusinessCatalogReorderEntry(id, index) },
                    ),
                )
            }

        companion object {
            /** What the catalog lists: on the page, and drafts. */
            const val LISTED = "active,draft"
            private const val PAGE = 500
        }
    }
