@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BroughtCountDto
import app.pantopus.android.data.api.models.orders.DeliveryHoursDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessCatalogRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A shop's own delivery, opened from its ordering settings. */
@HiltViewModel
class DeliverySettingsViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val catalog: BusinessCatalogRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()
        private val _ui = MutableStateFlow(DeliverySettingsUi())
        val ui: StateFlow<DeliverySettingsUi> = _ui.asStateFlow()

        private var reading: Job? = null
        private var working: Job? = null

        /** What the example on the page was last asked with. */
        private var asked: ExampleAsk? = null

        // ---- reading ----

        /** For the way in, which says whether it is on. Without an answer there is no way in. */
        fun look() {
            if (_ui.value.open) return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val answer = orders.deliverySettings(businessId) as? NetworkResult.Success ?: return@launch
                    _ui.update { it.copy(owner = answer.data) }
                }
        }

        /** The page opens on what is saved now, never on what was typed the last time. */
        fun open() {
            reading?.cancel()
            working?.cancel()
            asked = null
            _ui.update { DeliverySettingsUi(owner = it.owner, open = true) }
            reading =
                viewModelScope.launch {
                    when (val answer = orders.deliverySettings(businessId)) {
                        is NetworkResult.Success ->
                            _ui.update { ui ->
                                val saved = answer.data.delivery ?: return@update ui.copy(failed = UNREAD)
                                ui.copy(owner = answer.data, form = DeliveryForm(saved), ready = true)
                            }
                        is NetworkResult.Failure -> _ui.update { it.copy(failed = answer.error.commerceProblem(UNREAD).message) }
                    }
                    workOut()
                }
        }

        fun close() {
            if (_ui.value.saving) return
            reading?.cancel()
            working?.cancel()
            _ui.update { DeliverySettingsUi(owner = it.owner) }
        }

        // ---- typing ----

        fun change(
            field: DeliveryField,
            edit: (DeliveryForm) -> DeliveryForm,
        ) {
            _ui.update { ui -> ui.copy(form = edit(ui.form), problems = ui.problems.filter { it.field != field }, done = null) }
            workOut()
        }

        /** "5" becomes "$5.00" once its box is left. */
        fun tidy(field: DeliveryField) =
            _ui.update { ui ->
                val form = ui.form
                val tidied =
                    when (field) {
                        DeliveryField.Fee -> form.copy(fee = tidied(form.fee))
                        DeliveryField.Least -> form.copy(least = tidied(form.least))
                        DeliveryField.Line -> form.copy(other = tidied(form.other))
                        else -> form
                    }
                ui.copy(form = tidied)
            }

        private fun tidied(typed: String) = MoneyText.centsFromDollars(typed)?.let(MoneyText::money) ?: typed

        fun toggleDays() = _ui.update { it.copy(daysOpen = !it.daysOpen) }

        /** A new day starts with the hours of the one before it. */
        fun setDay(
            day: Int,
            on: Boolean,
        ) = change(DeliveryField.Times) { form ->
            val last = form.times.lastOrNull()
            val others = form.times.filter { it.day != day }
            form.copy(times = if (on) others + DeliveryHoursDto(day, last?.from ?: "11:00", last?.to ?: "13:00") else others)
        }

        fun setHours(hours: DeliveryHoursDto) =
            change(DeliveryField.Times) { form -> form.copy(times = form.times.map { if (it.day == hours.day) hours else it }) }

        // ---- the example ----

        fun withOffer(on: Boolean) {
            _ui.update { it.copy(example = it.example.copy(withOffer = on)) }
            workOut()
        }

        fun tryExampleAgain() {
            asked = null
            workOut()
        }

        /** Asked at each pause in typing; a newer ask takes the place of the one before. */
        private fun workOut() {
            val ask = _ui.value.takeIf { it.ready }?.exampleAsk
            if (ask == asked) return
            asked = ask
            working?.cancel()
            if (ask == null) return
            _ui.update { it.copy(example = it.example.copy(settling = true, problem = null)) }
            working =
                viewModelScope.launch {
                    if (_ui.value.example.told != null) delay(PAUSE_MS)
                    val answer = orders.deliveryExample(businessId, ask.feeCents, ask.freeFromCents, ask.minOrderCents, ask.withOffer)
                    _ui.update { ui ->
                        val example = ui.example.copy(settling = false)
                        when (answer) {
                            is NetworkResult.Success -> ui.copy(example = example.copy(told = answer.data))
                            is NetworkResult.Failure ->
                                ui.copy(example = example.copy(problem = answer.error.commerceProblem("The example didn’t load.").message))
                        }
                    }
                }
        }

        // ---- saving ----

        fun save() {
            val now = _ui.value
            if (!now.ready || !now.canEdit || now.saving) return
            val found = now.check()
            if (found.isNotEmpty()) {
                show(found)
                return
            }
            val changes = now.changes()
            if (changes.isEmpty()) {
                _ui.update { it.copy(problems = emptyList(), done = "Saved.") }
                return
            }
            _ui.update { it.copy(problems = emptyList(), saving = true, done = null) }
            viewModelScope.launch {
                when (val answer = orders.updateDeliverySettings(businessId, changes)) {
                    is NetworkResult.Success -> {
                        val saved = answer.data.delivery
                        _ui.update { ui ->
                            ui.copy(
                                owner = if (saved == null) ui.owner else answer.data,
                                form = saved?.let { DeliveryForm(it) } ?: ui.form,
                                saving = false,
                                daysOpen = false,
                                done = if (saved?.delivers == true) "Saved. You deliver now." else "Saved.",
                            )
                        }
                        workOut()
                    }
                    is NetworkResult.Failure -> {
                        val problem = answer.error.commerceProblem(SAVE_FAILED)
                        _ui.update { it.copy(saving = false) }
                        show(listOf(DeliveryProblem(DeliveryField.of(problem.field) ?: DeliveryField.Save, problem.message)))
                    }
                }
            }
        }

        private fun show(found: List<DeliveryProblem>) =
            _ui.update { ui ->
                val days = ui.daysOpen || found.any { it.field == DeliveryField.Times }
                ui.copy(problems = found, refusals = ui.refusals + 1, daysOpen = days, done = null)
            }

        // ---- the items it brings ----

        fun chooseItems() {
            _ui.update { it.copy(bringing = BroughtUi()) }
            readItems()
        }

        fun closeItems() = _ui.update { if (it.bringing?.saving == true) it else it.copy(bringing = null) }

        fun readItems() {
            bringing { it.copy(error = null) }
            viewModelScope.launch {
                when (val answer = catalog.items(businessId, status = "active")) {
                    is NetworkResult.Success ->
                        bringing { now ->
                            val rows = answer.data.items.filter { it.status == "active" && it.isOrderable == true }
                            now.copy(
                                items =
                                    rows.map {
                                        BroughtItem(it.id, it.name, it.priceCents, it.fulfillmentModes?.contains("local_delivery") == true)
                                    },
                            )
                        }
                    is NetworkResult.Failure -> {
                        val words = answer.error.commerceProblem("Your items didn’t load.").message
                        bringing { now -> if (now.items != null) now else now.copy(error = words) }
                    }
                }
            }
        }

        fun tickItem(item: BroughtItem) = bringing { it.copy(tapped = it.tapped + (item.id to !it.ticked(item))) }

        fun tickEveryItem() =
            bringing { now ->
                val on = !now.everyTicked
                now.copy(tapped = now.items.orEmpty().associate { it.id to on })
            }

        fun saveItems() {
            val now = _ui.value.bringing ?: return
            val chosen = now.changed
            if (now.saving || chosen.isEmpty()) return
            bringing { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                var count: BroughtCountDto? = null
                for (part in chosen.chunked(MOST_AT_ONCE)) {
                    val (add, remove) = part.partition { now.ticked(it) }
                    when (val answer = orders.chooseBrought(businessId, add.map { it.id }, remove.map { it.id })) {
                        is NetworkResult.Success -> count = answer.data.items
                        is NetworkResult.Failure -> {
                            // Part of a long list may have been saved.
                            readItems()
                            bringing { it.copy(saving = false, error = answer.error.commerceProblem(SAVE_FAILED).message) }
                            return@launch
                        }
                    }
                }
                _ui.update { it.bringing(count) }
                // What stands in the way may be over with them.
                val answer = orders.deliverySettings(businessId) as? NetworkResult.Success
                answer?.data?.delivery?.let { found -> _ui.update { if (it.ready && !it.saving) it.standing(found) else it } }
            }
        }

        private fun bringing(edit: (BroughtUi) -> BroughtUi) = _ui.update { ui -> ui.copy(bringing = ui.bringing?.let(edit)) }

        private companion object {
            const val UNREAD = "We couldn’t load your delivery settings."
            const val SAVE_FAILED = "Couldn’t save that. Try again."
            const val PAUSE_MS = 250L

            /** Items one change may name (the server's limit). */
            const val MOST_AT_ONCE = 500
        }
    }
