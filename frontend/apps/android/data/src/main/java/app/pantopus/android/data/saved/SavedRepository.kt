package app.pantopus.android.data.saved

import app.pantopus.android.data.api.models.saved.SavedPageDto
import app.pantopus.android.data.api.models.saved.SavedPlanDto
import app.pantopus.android.data.api.models.saved.SavedProductIdsDto
import app.pantopus.android.data.api.models.saved.SavedRemovedDto
import app.pantopus.android.data.api.models.saved.SavedRestoredDto
import app.pantopus.android.data.api.models.saved.SavedUndoBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.SavedApi
import javax.inject.Inject
import javax.inject.Singleton

/** Saved: everything a person saved, in one list. Read from the server each time, so a save made anywhere is there. */
@Singleton
class SavedRepository
    @Inject
    constructor(
        private val api: SavedApi,
    ) {
        suspend fun list(
            category: String? = null,
            cursor: String? = null,
            limit: Int = PAGE,
            words: String = "",
        ): NetworkResult<SavedPageDto> = safeApiCall { api.list(category, cursor, limit, words.ifBlank { null }) }

        suspend fun remove(
            kind: String,
            id: String,
        ): NetworkResult<SavedRemovedDto> = safeApiCall { api.remove(kind, id) }

        suspend fun undo(token: String): NetworkResult<SavedRestoredDto> = safeApiCall { api.undo(SavedUndoBody(token)) }

        suspend fun savePlan(id: String): NetworkResult<SavedPlanDto> = safeApiCall { api.savePlan(id) }

        suspend fun saveProduct(id: String): NetworkResult<SavedPlanDto> = safeApiCall { api.saveProduct(id) }

        suspend fun productsAt(businessId: String): NetworkResult<SavedProductIdsDto> = safeApiCall { api.productsAt(businessId) }

        companion object {
            const val PAGE = 30
        }
    }
