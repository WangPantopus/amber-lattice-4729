package app.pantopus.android.ui.screens.dispatch.goods

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.dispatch.CreateItemRequest
import app.pantopus.android.data.api.models.dispatch.DraftFromPhotosRequest
import app.pantopus.android.data.api.models.dispatch.GoodsChoiceDto
import app.pantopus.android.data.api.models.dispatch.ItemCompsDto
import app.pantopus.android.data.api.models.dispatch.ItemSpecsRequest
import app.pantopus.android.data.api.models.dispatch.ItemTermsRequest
import app.pantopus.android.data.api.models.dispatch.PickupWindowDto
import app.pantopus.android.data.api.models.dispatch.SellingDefaultsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.ui.screens.dispatch.DispatchPhotoUploads
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

/** The item being written: the server's suggestion, then the owner's own words and terms. */
data class SellItemUi(
    val hint: String = "",
    val drafting: Boolean = false,
    /** Past the photos: the form shows. */
    val suggested: Boolean = false,
    val modes: List<GoodsChoiceDto> = emptyList(),
    val categories: List<GoodsChoiceDto> = emptyList(),
    val conditions: List<GoodsChoiceDto> = emptyList(),
    val mode: String = GoodsRepository.MODE_SALE,
    val title: String = "",
    val category: String? = null,
    val condition: String? = null,
    val description: String = "",
    val ask: String = "",
    val rentDay: String = "",
    val deposit: String = "",
    val maxDays: Int = DEFAULT_DAYS,
    /** "Turn away offers under": the private floor (a sale only); blank means the asking price. */
    val floor: String = "",
    val windows: List<PickupWindowDto> = emptyList(),
    val allowRunner: Boolean = false,
    val comps: ItemCompsDto? = null,
    /** The model helped (`ok`) or not (`off`: an empty suggestion). */
    val aiOff: Boolean = false,
    val saving: Boolean = false,
    val error: String? = null,
    val off: Boolean = false,
) {
    val paid: Boolean get() = mode == GoodsRepository.MODE_SALE || mode == GoodsRepository.MODE_RENT

    companion object {
        const val DEFAULT_DAYS = 3
        const val MAX_DAYS = 5
    }
}

/**
 * "Snap & Forget" (Track A 2C, Spec §4 2C; addendum `ta-goods` 2C.2, 2C.3, 2C.9, 2C.13): 1–3 photos become a suggested
 * item (works with the model off), the owner checks the words, picks sell / rent out / lend / give away, sets the price
 * and, for a sale, one private floor ("turn away offers under"), and the pickup times once (kept for next time). Then it
 * is put up: matched privately with people looking for it, never listed on a board.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class SellItemViewModel
    @Inject
    constructor(
        private val goods: GoodsRepository,
        files: FilesRepository,
        savedState: SavedStateHandle,
    ) : ViewModel() {
        private val homeId: String? = savedState.get<String>(HOME_ID_KEY)?.takeIf { it.isNotBlank() }
        private val _ui = MutableStateFlow(SellItemUi())
        val ui: StateFlow<SellItemUi> = _ui.asStateFlow()

        val photos = DispatchPhotoUploads(files, viewModelScope)

        private val _done = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** The item is up: its page opens in this screen's place. */
        val done: SharedFlow<String> = _done.asSharedFlow()

        private val requestId = UUID.randomUUID().toString()
        private var defaults: SellingDefaultsDto? = null

        init {
            viewModelScope.launch {
                when (val result = goods.options()) {
                    is NetworkResult.Success ->
                        _ui.update {
                            val paidGoods = result.data.paidGoods == true
                            val modes =
                                result.data.modes.orEmpty().filter {
                                        m ->
                                    paidGoods || m.key == GoodsRepository.MODE_FREE || m.key == GoodsRepository.MODE_BORROW
                                }
                            it.copy(
                                modes = modes,
                                categories = result.data.categories.orEmpty(),
                                conditions = result.data.conditions.orEmpty(),
                                mode = modes.firstOrNull()?.key ?: it.mode,
                            )
                        }
                    is NetworkResult.Failure -> if (result.error.isOff) _ui.update { it.copy(off = true) }
                }
            }
            viewModelScope.launch {
                (goods.sellingDefaults() as? NetworkResult.Success)?.data?.let { saved ->
                    defaults = saved
                    _ui.update {
                        it.copy(
                            windows = saved.pickupWindows.orEmpty().ifEmpty { it.windows },
                            allowRunner = saved.allowRunner == true,
                        )
                    }
                }
            }
        }

        fun setHint(value: String) = _ui.update { it.copy(hint = value.take(MAX_HINT)) }

        /** The photos to a suggestion; nothing is saved yet. */
        fun suggest() {
            if (_ui.value.drafting) return
            if (photos.busy) return _ui.update { it.copy(error = "Wait a moment while your photos upload.") }
            val ids = photos.fileIds.take(MAX_SUGGEST_PHOTOS)
            if (ids.isEmpty()) return _ui.update { it.copy(error = "Add a photo first.") }
            _ui.update { it.copy(drafting = true, error = null) }
            viewModelScope.launch {
                when (val result = goods.draftFromPhotos(DraftFromPhotosRequest(ids, _ui.value.hint.trim().ifEmpty { null }, homeId))) {
                    is NetworkResult.Success -> {
                        val s = result.data.suggested
                        val comps = result.data.comps ?: s?.comps
                        _ui.update {
                            it.copy(
                                drafting = false,
                                suggested = true,
                                title = s?.title.orEmpty().ifEmpty { it.hint },
                                category = s?.category ?: it.category,
                                condition = s?.condition ?: it.condition,
                                description = s?.description.orEmpty(),
                                comps = comps,
                                ask = comps?.medianCents?.let(::dollars) ?: it.ask,
                                aiOff = result.data.ai == AI_OFF,
                            )
                        }
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                drafting = false,
                                off = result.error.isOff,
                                error = result.error.dispatchMessage("Couldn't read those photos."),
                            )
                        }
                }
            }
        }

        /** Skip the suggestion: write it all yourself. */
        fun writeMyself() = _ui.update { it.copy(suggested = true, title = it.title.ifEmpty { it.hint }) }

        fun setMode(value: String) = _ui.update { it.copy(mode = value, error = null) }

        fun setTitle(value: String) = _ui.update { it.copy(title = value.take(MAX_TITLE), error = null) }

        fun setCategory(value: String) = _ui.update { it.copy(category = value) }

        fun setCondition(value: String) = _ui.update { it.copy(condition = value) }

        fun setDescription(value: String) = _ui.update { it.copy(description = value.take(MAX_DESCRIPTION)) }

        fun setAsk(value: String) = _ui.update { it.copy(ask = money(value), error = null) }

        fun setRentDay(value: String) = _ui.update { it.copy(rentDay = money(value), error = null) }

        fun setDeposit(value: String) = _ui.update { it.copy(deposit = money(value), error = null) }

        fun setFloor(value: String) = _ui.update { it.copy(floor = money(value), error = null) }

        fun setMaxDays(value: Int) = _ui.update { it.copy(maxDays = value.coerceIn(1, SellItemUi.MAX_DAYS)) }

        fun setAllowRunner(value: Boolean) = _ui.update { it.copy(allowRunner = value) }

        /** A pickup day and hours, on or off (the home's clock). */
        fun toggleWindow(window: PickupWindowDto) =
            _ui.update { ui ->
                val same = ui.windows.firstOrNull { it.weekday == window.weekday && it.startLocal == window.startLocal }
                ui.copy(
                    windows =
                        if (same != null) {
                            ui.windows - same
                        } else {
                            (ui.windows + window).sortedWith(
                                compareBy({ it.weekday }, { it.startLocal }),
                            )
                        },
                )
            }

        /** Saves the item, puts it up (with the floor for a sale), and keeps the pickup times for next time. */
        fun publish() {
            val ui = _ui.value
            if (ui.saving) return
            val problem = problem(ui)
            if (problem != null) return _ui.update { it.copy(error = problem) }
            _ui.update { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                val created = goods.createItem(request(ui))
                val item = (created as? NetworkResult.Success)?.data
                if (item == null || item.id.isBlank()) {
                    val error = (created as? NetworkResult.Failure)?.error
                    return@launch _ui.update {
                        it.copy(
                            saving = false,
                            off = error?.isOff == true,
                            error = error?.dispatchMessage("Couldn't save this.") ?: "Couldn't save this.",
                        )
                    }
                }
                val floor = cents(ui.floor).takeIf { ui.mode == GoodsRepository.MODE_SALE }
                when (val result = goods.publish(item.id, floor)) {
                    is NetworkResult.Success -> {
                        rememberDefaults(ui)
                        _ui.update { it.copy(saving = false) }
                        _done.emit(item.id)
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(saving = false, error = result.error.dispatchMessage("Saved, but couldn't put it up. Try again."))
                        }
                }
            }
        }

        private suspend fun rememberDefaults(ui: SellItemUi) {
            val next = SellingDefaultsDto(allowRunner = ui.allowRunner, accessKind = defaults?.accessKind, pickupWindows = ui.windows)
            if (next.pickupWindows != defaults?.pickupWindows || next.allowRunner != defaults?.allowRunner) goods.saveSellingDefaults(next)
        }

        private fun problem(ui: SellItemUi): String? =
            when {
                ui.title.trim().length < MIN_TITLE -> "Say what it is."
                photos.fileIds.isEmpty() -> "Add a photo."
                ui.category == null -> "Choose a category."
                ui.condition == null -> "Choose its condition."
                ui.windows.isEmpty() -> "Choose at least one pickup time."
                else -> moneyProblem(ui)
            }

        /** A sale's price and floor, a rental's rent and deposit. */
        private fun moneyProblem(ui: SellItemUi): String? =
            when (ui.mode) {
                GoodsRepository.MODE_SALE ->
                    when {
                        (cents(ui.ask) ?: 0) < MIN_PRICE -> "Set a price of $5.00 or more."
                        floorOutOfRange(ui) -> "The lowest you'd take is from $5.00 up to your price."
                        else -> null
                    }
                GoodsRepository.MODE_RENT ->
                    when {
                        (cents(ui.rentDay) ?: 0) < MIN_PRICE -> "Set a rent of $5.00 a day or more."
                        ui.deposit.isNotBlank() && (cents(ui.deposit) ?: 0) !in MIN_PRICE..MAX_DEPOSIT ->
                            "A deposit is none, or $5.00 to $500.00."
                        else -> null
                    }
                else -> null
            }

        /** The lowest price taken, when given, is from $5.00 up to the asking price. */
        private fun floorOutOfRange(ui: SellItemUi): Boolean =
            ui.floor.isNotBlank() && (cents(ui.floor) ?: 0) !in MIN_PRICE..(cents(ui.ask) ?: 0)

        private fun request(ui: SellItemUi): CreateItemRequest =
            CreateItemRequest(
                routeMode = ui.mode,
                homeId = homeId,
                itemSpecs =
                    ItemSpecsRequest(
                        title = ui.title.trim(),
                        category = ui.category,
                        condition = ui.condition,
                        description = ui.description.trim().ifEmpty { null },
                        photoFileIds = photos.fileIds,
                    ),
                terms =
                    ItemTermsRequest(
                        askCents = cents(ui.ask).takeIf { ui.mode == GoodsRepository.MODE_SALE } ?: 0.takeIf { !ui.paid },
                        rentDayCents = cents(ui.rentDay).takeIf { ui.mode == GoodsRepository.MODE_RENT },
                        depositCents = (cents(ui.deposit) ?: 0).takeIf { ui.mode == GoodsRepository.MODE_RENT },
                        maxDays = ui.maxDays.takeIf { ui.mode == GoodsRepository.MODE_RENT || ui.mode == GoodsRepository.MODE_BORROW },
                        allowRunner = ui.allowRunner,
                        accessKind = defaults?.accessKind,
                        pickupWindows = ui.windows,
                    ),
                clientRequestId = requestId,
            )

        private fun money(value: String): String = value.filter { it.isDigit() || it == '.' }.take(MAX_MONEY_CHARS)

        private fun cents(dollars: String): Int? = dollars.trim().toDoubleOrNull()?.let { Math.round(it * CENTS).toInt() }

        private fun dollars(cents: Int): String = String.format(Locale.US, "%.2f", cents / CENTS)

        companion object {
            const val HOME_ID_KEY = "homeId"
            private const val AI_OFF = "off"
            private const val MAX_SUGGEST_PHOTOS = 3
            private const val MAX_HINT = 200
            private const val MAX_TITLE = 120
            private const val MIN_TITLE = 3
            private const val MAX_DESCRIPTION = 1000
            private const val MAX_MONEY_CHARS = 8
            private const val MIN_PRICE = 500
            private const val MAX_DEPOSIT = 50_000
            private const val CENTS = 100.0
        }
    }
