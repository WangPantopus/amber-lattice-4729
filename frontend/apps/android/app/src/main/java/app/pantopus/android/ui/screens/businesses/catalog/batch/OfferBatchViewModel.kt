@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog.batch

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequest
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.data.api.models.orders.ItemBatchRequest
import app.pantopus.android.data.api.models.orders.ItemBatchResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessCatalogRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.businesses.catalog.BUSINESS_CATALOG_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogItemDraft
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogItemRow
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogKind
import app.pantopus.android.ui.screens.businesses.catalog.BusinessCatalogStatus
import app.pantopus.android.ui.screens.businesses.catalog.asRow
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.ZoneId
import java.util.UUID
import javax.inject.Inject

enum class BatchStep { What, When, Look, Live }

data class OfferBatchUi(
    val open: Boolean = false,
    val step: BatchStep = BatchStep.What,
    /** Opened on one item: there is no list to go back to. */
    val startsWithItem: Boolean = false,
    val item: BusinessCatalogItemRow? = null,
    /** How the batch stands, as last read. */
    val now: ItemBatchResponse? = null,
    /** What was just looked at. */
    val look: ItemBatchResponse? = null,
    val unread: String? = null,
    val busy: Boolean = false,
    val problem: String? = null,
    val newName: String = "",
    val newPrice: String = "",
    /** An item people can order any day: a second one beside it, by this name; null stops selling it otherwise. */
    val secondName: String? = null,
    val count: String = "",
    val times: BatchTimes = BatchTimes.first(),
    val placeId: String? = null,
) {
    /** What was just read counts, also when it says that there is none any more. */
    val batch: ItemBatchDto? get() = if (now != null) now.batch else item?.batch

    /** There is a step before this one: the form, the batch itself, or the list of items. */
    val goesBack: Boolean get() = step == BatchStep.Look || (step == BatchStep.When && (batch != null || !startsWithItem))

    /** As it was last read, not by this phone's clock: one that closed while its form is open is refused, never offered anew by mistake. */
    val goesOn: Boolean get() = batch?.state == ItemBatchDto.OPEN

    /** People can order it any day now. */
    val isEveryday: Boolean
        get() = item != null && batch == null && item.status == BusinessCatalogStatus.Active && item.orderable == true

    fun place(places: List<StorefrontPlace>): StorefrontPlace? =
        places.firstOrNull { it.id == placeId } ?: places.firstOrNull { it.id == batch?.placeId }
            ?: places.firstOrNull { it.id in item?.soldAt.orEmpty() } ?: places.firstOrNull()
}

/**
 * "Offer a batch": so many of one thing, for one pickup window, until a last moment to order. Choose it, say when, look at it as a
 * customer, put it on the page; and once it is there, how it stands, to change it, stop its orders or offer it again. Nothing opens by
 * itself, and the server decides everything.
 *
 * iOS twin: `Features/Businesses/Catalog/Batch/OfferBatchModel.swift`. Web: `business/catalog/OfferBatch.tsx`.
 */
@HiltViewModel
class OfferBatchViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val catalog: BusinessCatalogRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = requireNotNull(saved[BUSINESS_CATALOG_BUSINESS_ID_KEY])
        private val _ui = MutableStateFlow(OfferBatchUi())
        val ui: StateFlow<OfferBatchUi> = _ui.asStateFlow()

        /** The item is sold without a batch again, by name; the list says so and reads itself anew. */
        private val _ordinary = MutableStateFlow<String?>(null)
        val ordinary: StateFlow<String?> = _ordinary.asStateFlow()
        private var places: List<StorefrontPlace> = emptyList()

        /** One key per intended item and per intended change, reused while the same is sent again. */
        private var pendingItem: Pair<BusinessCatalogItemRequest, String>? = null
        private var sending: Pair<ItemBatchRequest, String>? = null

        /** When the preview opened: a tap meant for the button before it never publishes. */
        private var lookedAt = 0L

        fun open(row: BusinessCatalogItemRow?) {
            val step =
                when {
                    row == null -> BatchStep.What
                    row.batch == null -> BatchStep.When
                    else -> BatchStep.Live
                }
            // What was sent from the sheet before is over: the same again is another batch.
            pendingItem = null
            sending = null
            val fresh = OfferBatchUi(open = true, step = step, startsWithItem = row != null, item = row)
            _ui.value = fresh.copy(times = firstTimes(fresh))
            if (step == BatchStep.Live) read()
        }

        /** Where the business sells: its times are typed by the clock of the place where it is picked up. */
        fun know(places: List<StorefrontPlace>) {
            this.places = places
        }

        private fun zoneOf(ui: OfferBatchUi): ZoneId? = ui.place(places)?.timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() }

        private fun firstTimes(ui: OfferBatchUi): BatchTimes = zoneOf(ui)?.let { BatchTimes.first(it) } ?: BatchTimes.first()

        /** Another place: the same days and times, by its clock. */
        fun pickUpAt(place: StorefrontPlace) =
            edit { ui ->
                val there = ui.copy(placeId = place.id)
                there.copy(times = there.times.copy(zone = zoneOf(there) ?: there.times.zone))
            }

        fun heard() {
            _ordinary.value = null
        }

        fun close() {
            if (!_ui.value.busy) _ui.value = OfferBatchUi()
        }

        fun edit(change: (OfferBatchUi) -> OfferBatchUi) = _ui.update { change(it).copy(problem = null) }

        // ---- steps ----

        fun choose(row: BusinessCatalogItemRow) {
            _ui.update { it.copy(item = row, now = null, problem = null) }
            if (row.batch == null) return fill()
            _ui.update { it.copy(step = BatchStep.Live) }
            read()
        }

        fun goOnWithNew() {
            val cents = BusinessCatalogItemDraft.centsOf(_ui.value.newPrice)
            if (cents == null || cents < LEAST_CENTS) {
                _ui.update { it.copy(problem = "Enter its price in dollars, at least $0.50.") }
            } else {
                fill()
            }
        }

        /** The form as it opens: a first batch, the one that is open, or the same again a week on. */
        fun fill() =
            _ui.update {
                val times = it.batch?.let { batch -> BatchTimes.of(batch, again = !it.goesOn) } ?: firstTimes(it)
                it.copy(
                    step = BatchStep.When,
                    times = times,
                    count = if (it.goesOn) it.now?.left?.toString().orEmpty() else "",
                    problem = null,
                )
            }

        /** Back one step; false where there is nothing to go back to. */
        fun back(): Boolean {
            val ui = _ui.value
            if (ui.busy) return true
            val toList =
                ui
                    .copy(step = BatchStep.What, item = null, now = null, secondName = null, problem = null)
                    .takeUnless { ui.startsWithItem }
            val before =
                when (ui.step) {
                    BatchStep.What -> null
                    BatchStep.When -> if (ui.batch == null) toList else ui.copy(step = BatchStep.Live, problem = null)
                    BatchStep.Look -> ui.copy(step = BatchStep.When, problem = null)
                    BatchStep.Live -> toList
                }
            before?.let { _ui.value = it }
            return before != null
        }

        // ---- asking the server ----

        fun read() {
            viewModelScope.launch { readNow() }
        }

        private suspend fun readNow() {
            val id = _ui.value.item?.id ?: return
            _ui.update { it.copy(unread = null) }
            when (val answer = orders.batch(businessId, id)) {
                is NetworkResult.Failure ->
                    _ui.update { it.copy(unread = answer.error.commerceProblem("Couldn't read how this batch stands.").message) }
                is NetworkResult.Success -> {
                    take(answer.data)
                    // It has none any more: a first one can be offered.
                    if (answer.data.batch == null) _ui.update { it.copy(step = BatchStep.When) }
                }
            }
        }

        private fun take(answer: ItemBatchResponse) = _ui.update { it.copy(now = answer, item = answer.item.asRow()) }

        /** What is sent, or null with what to fix first on screen. */
        private fun request(places: List<StorefrontPlace>): ItemBatchRequest? {
            val ui = _ui.value
            val typed = ui.count.trim()
            val count = typed.toIntOrNull()
            val problem =
                when {
                    typed.isNotEmpty() && count == null -> "Enter how many as a whole number."
                    count == null && !ui.goesOn -> "Enter how many you have."
                    count != null && count < (if (ui.goesOn) 0 else 1) -> "Enter how many you have."
                    else -> null
                }
            _ui.update { it.copy(problem = problem) }
            if (problem != null) return null
            return ui.times.request().copy(
                count = count?.takeIf { !ui.goesOn || it != ui.now?.left },
                // Also without a new count: a batch that closed meanwhile is told apart from one that is offered again.
                leftWas = ui.now?.left?.takeIf { ui.goesOn },
                locationId = ui.place(places)?.id,
            )
        }

        /** The item the batch is of; something new, or a second item beside an everyday one, is added as a draft nobody sees. */
        private suspend fun subject(menuItems: Boolean): BusinessCatalogItemRow? {
            val ui = _ui.value
            val item = ui.item
            val second = ui.secondName
            if (item != null && (!ui.isEveryday || second == null)) return item
            val draft =
                if (item != null) {
                    BusinessCatalogItemDraft.copyOf(item).copy(name = second.orEmpty(), isDraft = true)
                } else {
                    BusinessCatalogItemDraft(
                        name = ui.newName,
                        price = ui.newPrice,
                        kind = if (menuItems) BusinessCatalogKind.MenuItem else BusinessCatalogKind.Product,
                        isDraft = true,
                        orderable = true,
                    )
                }
            draft.validationError?.let { error ->
                _ui.update { it.copy(problem = error) }
                return null
            }
            val body = draft.asRequest()
            val pending = pendingItem?.takeIf { it.first == body } ?: (body to UUID.randomUUID().toString())
            pendingItem = pending
            return when (val made = catalog.createItem(businessId, body.copy(clientRequestId = pending.second))) {
                is NetworkResult.Success -> made.data.item?.asRow()
                is NetworkResult.Failure -> {
                    failed(made.error)
                    null
                }
            }
        }

        /** Looks at it as its customers would; nothing is saved but a new item's draft. [menuItems]: what this business sells most of. */
        fun lookAtIt(
            places: List<StorefrontPlace>,
            menuItems: Boolean,
        ) = working {
            val body = request(places) ?: return@working
            val subject = subject(menuItems) ?: return@working
            _ui.update { it.copy(item = subject, secondName = null) }
            when (val answer = orders.offerBatch(businessId, subject.id, body.copy(preview = true))) {
                is NetworkResult.Failure -> failed(answer.error)
                is NetworkResult.Success -> {
                    lookedAt = System.currentTimeMillis()
                    _ui.update { it.copy(look = answer.data, step = BatchStep.Look) }
                }
            }
        }

        fun offer(places: List<StorefrontPlace>) {
            if (System.currentTimeMillis() - lookedAt < LOOK_FIRST_MS) return
            working {
                val item = _ui.value.item ?: return@working
                val body = request(places) ?: return@working
                val now = sending?.takeIf { it.first == body } ?: (body to UUID.randomUUID().toString())
                sending = now
                when (val answer = orders.offerBatch(businessId, item.id, body.copy(requestId = now.second))) {
                    is NetworkResult.Failure -> failed(answer.error)
                    is NetworkResult.Success -> {
                        sending = null
                        take(answer.data)
                        _ui.update { it.copy(step = BatchStep.Live) }
                        if (answer.data.partial) readNow()
                    }
                }
            }
        }

        /** Stops its orders; with [ordinary] the item is sold without a batch again, and the sheet closes. */
        fun stop(ordinary: Boolean) =
            working {
                val item = _ui.value.item ?: return@working
                when (val answer = orders.stopBatch(businessId, item.id, ordinary)) {
                    is NetworkResult.Failure -> failed(answer.error)
                    is NetworkResult.Success -> {
                        sending = null
                        take(answer.data)
                        when {
                            ordinary -> {
                                _ui.value = OfferBatchUi()
                                _ordinary.value = item.name
                            }
                            answer.data.partial -> readNow()
                        }
                    }
                }
            }

        private fun working(block: suspend () -> Unit) {
            if (_ui.value.busy) return
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                block()
                _ui.update { it.copy(busy = false) }
            }
        }

        /** It changed under the sheet: back to how it stands, instead of the same refusal again. */
        private suspend fun failed(error: NetworkError) {
            val problem = error.commerceProblem("That didn't go through. Please try again.")
            if (problem.code in CHANGED) {
                _ui.update { it.copy(step = BatchStep.Live) }
                readNow()
            } else {
                _ui.update { if (it.step == BatchStep.Look) it.copy(step = BatchStep.When) else it }
            }
            _ui.update { it.copy(problem = problem.message) }
        }

        private companion object {
            const val LEAST_CENTS = 50
            const val LOOK_FIRST_MS = 700L
            val CHANGED = setOf("BATCH_OVER", "ITEM_CHANGED", "NO_BATCH")
        }
    }
