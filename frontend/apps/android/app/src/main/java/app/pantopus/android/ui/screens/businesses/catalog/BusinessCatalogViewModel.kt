@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.data.api.models.businesses.CatalogItemPhotoDto
import app.pantopus.android.data.api.models.businesses.CatalogSizeCountRequest
import app.pantopus.android.data.api.models.businesses.CatalogSizeCountsRequest
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.ItemOptionRef
import app.pantopus.android.data.api.models.orders.ItemStockDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessCatalogRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.business_profile.storefront.asPlace
import app.pantopus.android.ui.screens.businesses.BusinessAccessCheck
import app.pantopus.android.ui.screens.businesses.BusinessAccessState
import app.pantopus.android.ui.screens.businesses.setsStock
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/**
 * Nav-arg key for the owned business UUID. The catalog manager is an
 * in-screen frame of the Business owner dashboard, so it resolves against
 * that route's `NavBackStackEntry` — the same `businessId` argument
 * `BusinessOwnerViewModel` reads.
 */
const val BUSINESS_CATALOG_BUSINESS_ID_KEY = "businessId"

private const val NO_CATALOG_ACCESS = "You don't have permission to manage this catalog."
private const val CATALOG_CHECK_FAILED = "Couldn't check catalog access. Your changes are kept. Retry to continue."

/** Toast kinds surfaced by the catalog manager. */
enum class BusinessCatalogToastKind { Success, Error }

/** A transient message shown at the bottom of the catalog frame. */
data class BusinessCatalogToast(
    val text: String,
    val kind: BusinessCatalogToastKind,
)

/**
 * Owner catalog manager. Every mutation the React Native `CatalogTab`
 * exposes is live here:
 *  - items      POST / PATCH / DELETE `…/catalog/items[/:itemId]`
 *  - reorder    POST `…/catalog/items/reorder` (move up / move down)
 *  - categories POST / PATCH / DELETE `…/catalog/categories[/:catId]`
 *
 * Mutations are awaited (not optimistic) and followed by a re-fetch, so
 * the list always reflects the server's `sort_order` / `status`. Each one
 * asks `GET /:businessId/me` first, and access is asked again on every return,
 * so a draft is only sent under a fresh answer. Mirrors iOS
 * `BusinessCatalogViewModel.swift`.
 */
@HiltViewModel
class BusinessCatalogViewModel
    @Inject
    constructor(
        private val repo: BusinessCatalogRepository,
        private val team: BusinessTeamRepository,
        savedStateHandle: SavedStateHandle,
        private val orders: StorefrontOrdersRepository,
        private val businesses: BusinessesRepository,
    ) : ViewModel() {
        private val businessId: String =
            requireNotNull(savedStateHandle[BUSINESS_CATALOG_BUSINESS_ID_KEY]) {
                "BusinessCatalogViewModel requires a '$BUSINESS_CATALOG_BUSINESS_ID_KEY' nav arg."
            }

        private val _state = MutableStateFlow<BusinessCatalogUiState>(BusinessCatalogUiState.Loading)
        val state: StateFlow<BusinessCatalogUiState> = _state.asStateFlow()

        /**
         * True while a create / update / delete / reorder round-trip is in
         * flight — dims the reorder chevrons and disables the editor CTA.
         */
        private val _isMutating = MutableStateFlow(false)
        val isMutating: StateFlow<Boolean> = _isMutating.asStateFlow()

        private val _toast = MutableStateFlow<BusinessCatalogToast?>(null)
        val toast: StateFlow<BusinessCatalogToast?> = _toast.asStateFlow()

        /** The item's count as it is now, where a save was refused because it had moved; the form takes it once. */
        private val _countNow = MutableStateFlow<CatalogCountNow?>(null)
        internal val countNow: StateFlow<CatalogCountNow?> = _countNow.asStateFlow()

        internal fun countTaken() {
            _countNow.value = null
        }

        private val _access = MutableStateFlow(BusinessCatalogAccess(isChecking = true))
        val access: StateFlow<BusinessCatalogAccess> = _access.asStateFlow()

        private val _commerce = MutableStateFlow<CommerceSettingsDto?>(null)

        /** How the business takes orders (Wave D); null until it is read, and from an older server: no import, no stock. */
        val commerce: StateFlow<CommerceSettingsDto?> = _commerce.asStateFlow()

        private val _places = MutableStateFlow<List<StorefrontPlace>>(emptyList())

        /** Where the business sells, its main location first; empty until they are read, or for someone who may not see them. */
        val places: StateFlow<List<StorefrontPlace>> = _places.asStateFlow()

        private val _stockWorking = MutableStateFlow<Set<String>>(emptySet())

        /** Items whose "In stock" is being switched. */
        val stockWorking: StateFlow<Set<String>> = _stockWorking.asStateFlow()

        private val _archived = MutableStateFlow<BusinessCatalogArchive>(BusinessCatalogArchive.Loading)

        /** What was archived, once someone asks for it. */
        val archived: StateFlow<BusinessCatalogArchive> = _archived.asStateFlow()

        private val _isUploadingPhoto = MutableStateFlow(false)

        /** A photo is being uploaded for the item in the editor. */
        val isUploadingPhoto: StateFlow<Boolean> = _isUploadingPhoto.asStateFlow()

        private val accessCheck = BusinessAccessCheck(viewModelScope, { team.access(businessId) }, ::applyAccess)
        private var fetchGeneration = 0

        // One client key per intended create, reused while the same item or category is retried, so a lost reply
        // can't add it twice. Cleared once the create sticks.
        private var pendingItemCreate: Pair<BusinessCatalogItemRequest, String>? = null
        private var pendingCategoryCreate: Pair<String, String>? = null

        fun load() {
            if (_state.value is BusinessCatalogUiState.Loaded) return
            _state.value = BusinessCatalogUiState.Loading
            viewModelScope.launch { checkThenFetch() }
        }

        fun refresh() {
            viewModelScope.launch { checkThenFetch() }
        }

        /** Every arrival: the first load, or a fresh check of what's allowed that keeps the list and any draft. */
        fun resume() {
            val current = _state.value
            if (current is BusinessCatalogUiState.Loaded || current is BusinessCatalogUiState.Empty) {
                retryAccess()
            } else {
                load()
            }
        }

        /** The screen left or the app went away: what was allowed no longer counts, and no late reply can restore it. */
        fun pause() {
            accessCheck.forget()
        }

        fun retryAccess() {
            viewModelScope.launch { accessCheck.confirm() }
        }

        private fun applyAccess(state: BusinessAccessState) {
            _access.value =
                when (state) {
                    BusinessAccessState.Unknown, BusinessAccessState.Checking -> _access.value.copy(isChecking = true, notice = null)
                    is BusinessAccessState.Known -> {
                        val canEditItems = state.access.allows(BusinessPermission.CATALOG_EDIT)
                        val canManage = state.access.allows(BusinessPermission.CATALOG_MANAGE)
                        val canSetStock = state.access.setsStock
                        BusinessCatalogAccess(
                            canEditItems = canEditItems,
                            canPriceShipping = canEditItems && state.access.allows(BusinessPermission.FINANCE_MANAGE),
                            canManage = canManage,
                            canSetStock = canSetStock,
                            notice = NO_CATALOG_ACCESS.takeUnless { canEditItems || canManage || canSetStock },
                        )
                    }
                    BusinessAccessState.Refused -> BusinessCatalogAccess(notice = NO_CATALOG_ACCESS)
                    BusinessAccessState.Failed -> BusinessCatalogAccess(notice = CATALOG_CHECK_FAILED)
                }
        }

        /** A line for something done in a sheet over the catalog (online booking). */
        fun showNotice(text: String) {
            _toast.value = BusinessCatalogToast(text, BusinessCatalogToastKind.Success)
        }

        fun dismissToast() {
            _toast.value = null
        }

        /** An editor's or panel's failure, cleared when it closes; success toasts keep their own timer. */
        fun dismissErrorToast() {
            if (_toast.value?.kind == BusinessCatalogToastKind.Error) _toast.value = null
        }

        // ---- Fetch ----------------------------------------------------

        /** The catalog stays closed until the business says this person may read it; a failed answer opens nothing. */
        private suspend fun checkThenFetch() {
            val request = ++fetchGeneration
            val answer = accessCheck.confirm()
            if (request != fetchGeneration || answer == BusinessAccessState.Unknown) return
            val access = (answer as? BusinessAccessState.Known)?.access
            when {
                answer == BusinessAccessState.Failed -> _state.value = BusinessCatalogUiState.Error(CATALOG_CHECK_FAILED)
                access?.allows(BusinessPermission.CATALOG_VIEW) == true -> {
                    if (access.setsStock) readCommerce()
                    readPlaces()
                    fetch(request)
                }
                else -> _state.value = BusinessCatalogUiState.Error(NO_CATALOG_ACCESS)
            }
        }

        private fun readPlaces() {
            viewModelScope.launch {
                val read = (businesses.locations(businessId) as? NetworkResult.Success)?.data?.locations ?: return@launch
                _places.value =
                    read.filter { it.locationType != "mailing_only" }.sortedByDescending { it.isPrimary == true }.map { it.asPlace() }
            }
        }

        private fun readCommerce() {
            viewModelScope.launch {
                (orders.settings(businessId) as? NetworkResult.Success)?.let { _commerce.value = it.data }
            }
        }

        /** One tap: sold out, or back in stock, on the page, the map and the live Moments; with [option], only that size or extra. */
        fun setInStock(
            itemId: String,
            inStock: Boolean,
            option: ItemOptionRef? = null,
        ) {
            switchStock(itemId) { orders.setInStock(businessId, itemId, inStock, option) }
        }

        /** How many of a size that ran out there are now, and for sale again; [seen]: how many it showed. */
        fun countSize(
            itemId: String,
            option: ItemOptionRef,
            count: Int,
            seen: Int,
        ) {
            // Refused, it moved meanwhile: the list is read again.
            switchStock(itemId, onRefused = { fetch() }) { orders.setInStock(businessId, itemId, true, option, count, seen) }
        }

        /** The counts by size, asked in place of the item's switch. [onDone] gets the server's words where it refused, else null. */
        fun restock(
            itemId: String,
            groupId: String,
            counts: List<CatalogSizeCountRequest>,
            onDone: (String?) -> Unit,
        ) {
            viewModelScope.launch {
                val result = repo.setSizeCounts(businessId, itemId, CatalogSizeCountsRequest(groupId, counts))
                fetch()
                onDone((result as? NetworkResult.Failure)?.let { message(it.error) })
            }
        }

        private fun switchStock(
            itemId: String,
            onRefused: suspend () -> Unit = {},
            call: suspend () -> NetworkResult<ItemStockDto>,
        ) {
            if (itemId in _stockWorking.value) return
            _stockWorking.update { it + itemId }
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        val loaded = _state.value as? BusinessCatalogUiState.Loaded
                        loaded?.let {
                            val now = result.data
                            val items =
                                it.content.items.map { row ->
                                    if (row.id != itemId) {
                                        row
                                    } else {
                                        row.copy(
                                            inStock = now.inStock ?: row.inStock,
                                            options = now.modifiers ?: row.options,
                                            stockLeft = now.stockQuantity.takeIf { now.trackInventory == true },
                                            optionCounts = now.optionCounts,
                                        )
                                    }
                                }
                            _state.value = BusinessCatalogUiState.Loaded(it.content.copy(items = items))
                        }
                    }
                    is NetworkResult.Failure -> {
                        _toast.value = BusinessCatalogToast(message(result.error), BusinessCatalogToastKind.Error)
                        onRefused()
                    }
                }
                _stockWorking.update { it - itemId }
            }
        }

        /** Writes how many there are of each, unless something was sold since they looked; then the catalog says the number it is. */
        fun keepCounts(counts: List<Pair<BusinessCatalogItemRow, Int>>) {
            val open = counts.filter { (row, _) -> row.stockLeft != null && row.id !in _stockWorking.value }
            if (open.isEmpty()) return
            _stockWorking.update { it + open.map { (row, _) -> row.id } }
            viewModelScope.launch {
                var problem: String? = null
                var kept = 0
                open.forEach { (row, count) ->
                    when (val result = orders.keepCount(businessId, row.id, count, row.stockLeft ?: 0)) {
                        is NetworkResult.Success -> kept += 1
                        is NetworkResult.Failure -> problem = message(result.error)
                    }
                    _stockWorking.update { it - row.id }
                }
                val kind = if (problem == null) BusinessCatalogToastKind.Success else BusinessCatalogToastKind.Error
                _toast.value = BusinessCatalogToast(keptWords(open, kept, problem), kind)
                fetch()
            }
        }

        private suspend fun fetch(request: Int = ++fetchGeneration) {
            val categoriesResult = repo.categories(businessId)
            if (request != fetchGeneration) return
            val categories =
                when (categoriesResult) {
                    is NetworkResult.Failure -> {
                        _state.value = BusinessCatalogUiState.Error(message(categoriesResult.error))
                        return
                    }
                    is NetworkResult.Success ->
                        categoriesResult.data.categories.map {
                            BusinessCatalogCategoryRow(
                                id = it.id,
                                name = it.name,
                                detail = it.description?.takeIf { desc -> desc.isNotEmpty() },
                            )
                        }
                }

            val itemsResult = repo.items(businessId)
            if (request != fetchGeneration) return
            when (itemsResult) {
                is NetworkResult.Failure -> _state.value = BusinessCatalogUiState.Error(message(itemsResult.error))
                is NetworkResult.Success -> {
                    val rows = itemsResult.data.items.map { it.asRow() }
                    _state.value =
                        if (rows.isEmpty()) {
                            loadArchived()
                            BusinessCatalogUiState.Empty(categories)
                        } else {
                            BusinessCatalogUiState.Loaded(BusinessCatalogContent(rows, categories))
                        }
                }
            }
        }

        // ---- Items ----------------------------------------------------

        /** `POST …/catalog/items`. [onDone] receives true when it stuck. */
        fun createItem(
            draft: BusinessCatalogItemDraft,
            onDone: (Boolean) -> Unit = {},
        ) {
            if (!draft.isValid) {
                _toast.value = BusinessCatalogToast(draft.validationError ?: "Check the item details", BusinessCatalogToastKind.Error)
                onDone(false)
                return
            }
            val body = draft.asRequest()
            val pending = pendingItemCreate?.takeIf { it.first == body } ?: (body to UUID.randomUUID().toString())
            pendingItemCreate = pending
            val onCreated: (Boolean) -> Unit = { ok ->
                if (ok) pendingItemCreate = null
                onDone(ok)
            }
            mutate(BusinessPermission.CATALOG_EDIT, "Item added", onCreated) {
                repo.createItem(businessId, body.copy(clientRequestId = pending.second))
            }
        }

        /** `PATCH …/catalog/items/:itemId`. */
        fun updateItem(
            itemId: String,
            draft: BusinessCatalogItemDraft,
            onDone: (Boolean) -> Unit = {},
        ) {
            if (!draft.isValid) {
                _toast.value = BusinessCatalogToast(draft.validationError ?: "Check the item details", BusinessCatalogToastKind.Error)
                onDone(false)
                return
            }
            _countNow.value = null
            mutate(BusinessPermission.CATALOG_EDIT, "Item saved", onDone) {
                val saved = repo.updateItem(businessId, itemId, draft.asRequest()).also {
                    _countNow.value = countNowOf(itemId, it)
                    // Somebody started counting it by size meanwhile: the list is read again, and the open form takes its sizes.
                    if (saysCountedBySize(it)) {
                        fetch()
                        val row = (_state.value as? BusinessCatalogUiState.Loaded)?.content?.items?.firstOrNull { row -> row.id == itemId }
                        _countNow.value = row?.let { now -> CatalogCountNow(itemId, now.stockLeft, row = now) }
                    }
                }
                // Its charge for shipping is its own route, and only a change is sent.
                if (saved !is NetworkResult.Success || !draft.bigItemChanged) {
                    saved
                } else {
                    repo.setBigItem(businessId, itemId, draft.bigItemCents)
                }
            }
        }

        /** `DELETE …/catalog/items/:itemId` — archives the item. */
        fun deleteItem(itemId: String) {
            mutate(BusinessPermission.CATALOG_MANAGE, "Item archived") { repo.deleteItem(businessId, itemId) }
        }

        /**
         * Move an item one slot up / down and persist the whole ordering via
         * `POST …/catalog/items/reorder` — the same shape RN's chevrons send.
         */
        fun move(
            itemId: String,
            direction: BusinessCatalogMoveDirection,
        ) {
            val current = _state.value as? BusinessCatalogUiState.Loaded ?: return
            val items = current.content.items
            val index = items.indexOfFirst { it.id == itemId }
            if (index < 0) return
            val target =
                when (direction) {
                    BusinessCatalogMoveDirection.Up -> index - 1
                    BusinessCatalogMoveDirection.Down -> index + 1
                    BusinessCatalogMoveDirection.Top -> 0
                    BusinessCatalogMoveDirection.End -> items.lastIndex
                }
            if (target !in items.indices || target == index) return

            val reordered = items.toMutableList()
            reordered.add(target, reordered.removeAt(index))

            // Optimistic local reorder so the list doesn't wait a round-trip.
            _state.value = BusinessCatalogUiState.Loaded(current.content.copy(items = reordered))
            mutate(
                permission = BusinessPermission.CATALOG_EDIT,
                successText = null,
                onDone = { ok -> if (!ok) _state.value = current },
            ) {
                repo.reorderItems(businessId, reordered.map { it.id })
            }
        }

        fun loadArchived() {
            if (_archived.value !is BusinessCatalogArchive.Loaded) _archived.value = BusinessCatalogArchive.Loading
            viewModelScope.launch {
                _archived.value =
                    when (val result = repo.items(businessId, BusinessCatalogStatus.Archived.wire)) {
                        is NetworkResult.Success -> BusinessCatalogArchive.Loaded(result.data.items.map { it.asRow() })
                        is NetworkResult.Failure -> BusinessCatalogArchive.Failed(message(result.error))
                    }
            }
        }

        /** Shown on the page, hidden as a draft, or put back from the archive. */
        fun setStatus(
            row: BusinessCatalogItemRow,
            status: BusinessCatalogStatus,
        ) {
            val wasArchived = row.status == BusinessCatalogStatus.Archived
            val said =
                when {
                    status == BusinessCatalogStatus.Draft -> "${row.name} is a draft now, off your page"
                    wasArchived -> "${row.name} is back on your page"
                    else -> "${row.name} is on your page"
                }
            mutate(BusinessPermission.CATALOG_EDIT, said, { ok -> if (ok && wasArchived) loadArchived() }) {
                repo.setStatus(businessId, row.id, status.wire)
            }
        }

        /** Uploads a picked photo ([bytes] null: it couldn't be read); [onDone] gets it once it is up. */
        fun uploadPhoto(
            bytes: ByteArray?,
            mimeType: String,
            onDone: (CatalogItemPhotoDto) -> Unit,
        ) {
            if (_isUploadingPhoto.value) return
            if (bytes == null) {
                _toast.value = BusinessCatalogToast("That photo couldn't be read. Try another one.", BusinessCatalogToastKind.Error)
                return
            }
            _isUploadingPhoto.value = true
            viewModelScope.launch {
                when (val result = repo.uploadItemPhoto(businessId, bytes, mimeType)) {
                    is NetworkResult.Success -> onDone(result.data)
                    is NetworkResult.Failure ->
                        _toast.value = BusinessCatalogToast(message(result.error), BusinessCatalogToastKind.Error)
                }
                _isUploadingPhoto.value = false
            }
        }

        // ---- Categories -----------------------------------------------

        /** `POST …/catalog/categories`. */
        fun createCategory(
            name: String,
            onDone: (Boolean) -> Unit = {},
        ) {
            val trimmed = name.trim()
            if (trimmed.isEmpty()) {
                _toast.value = BusinessCatalogToast("Category name is required", BusinessCatalogToastKind.Error)
                onDone(false)
                return
            }
            val pending = pendingCategoryCreate?.takeIf { it.first == trimmed } ?: (trimmed to UUID.randomUUID().toString())
            pendingCategoryCreate = pending
            val onCreated: (Boolean) -> Unit = { ok ->
                if (ok) pendingCategoryCreate = null
                onDone(ok)
            }
            mutate(BusinessPermission.CATALOG_MANAGE, "Category added", onCreated) {
                repo.createCategory(businessId, trimmed, pending.second)
            }
        }

        /** `PATCH …/catalog/categories/:catId`. */
        fun renameCategory(
            categoryId: String,
            name: String,
            onDone: (Boolean) -> Unit = {},
        ) {
            val trimmed = name.trim()
            if (trimmed.isEmpty()) {
                _toast.value = BusinessCatalogToast("Category name is required", BusinessCatalogToastKind.Error)
                onDone(false)
                return
            }
            mutate(BusinessPermission.CATALOG_MANAGE, "Category renamed", onDone) { repo.renameCategory(businessId, categoryId, trimmed) }
        }

        /** `DELETE …/catalog/categories/:catId` — soft-delete. */
        fun deleteCategory(categoryId: String) {
            mutate(BusinessPermission.CATALOG_MANAGE, "Category deleted") { repo.deleteCategory(businessId, categoryId) }
        }

        // ---- Plumbing --------------------------------------------------

        /**
         * Ask the server whether [permission] still holds, run the mutation,
         * surface a toast, then re-fetch. [onDone] gets true on success so
         * callers can keep / dismiss their editor sheet; a refusal sends nothing.
         */
        private fun mutate(
            permission: String,
            successText: String?,
            onDone: (Boolean) -> Unit = {},
            call: suspend () -> NetworkResult<*>,
        ) {
            if (_isMutating.value) {
                onDone(false)
                return
            }
            _isMutating.value = true
            _toast.value = null
            viewModelScope.launch {
                try {
                    mutationRefusal(permission)?.let { refusal ->
                        _toast.value = BusinessCatalogToast(refusal, BusinessCatalogToastKind.Error)
                        onDone(false)
                        return@launch
                    }
                    val result = call()
                    if (result is NetworkResult.Failure) {
                        _toast.value = BusinessCatalogToast(message(result.error), BusinessCatalogToastKind.Error)
                        onDone(false)
                        // Refused after the check said yes: the screen should show what's allowed now.
                        if (result.error is NetworkError.Forbidden) retryAccess()
                    } else {
                        successText?.let {
                            _toast.value = BusinessCatalogToast(it, BusinessCatalogToastKind.Success)
                        }
                        fetch()
                        onDone(true)
                    }
                } finally {
                    _isMutating.value = false
                }
            }
        }

        private suspend fun mutationRefusal(permission: String): String? =
            when (val answer = accessCheck.confirm()) {
                is BusinessAccessState.Known -> NO_CATALOG_ACCESS.takeUnless { answer.access.allows(permission) }
                BusinessAccessState.Refused -> NO_CATALOG_ACCESS
                else -> CATALOG_CHECK_FAILED
            }

        private fun message(error: NetworkError): String =
            when (error) {
                NetworkError.Forbidden -> NO_CATALOG_ACCESS
                NetworkError.NotFound -> "This business no longer exists."
                else -> error.message
            }
    }
