@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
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

/** A shop's shipping, opened from its ordering settings; it works as [DeliverySettingsViewModel] does for its delivery. */
@HiltViewModel
class ShippingSettingsViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val catalog: BusinessCatalogRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()
        private val _ui = MutableStateFlow(ShippingSettingsUi())
        val ui: StateFlow<ShippingSettingsUi> = _ui.asStateFlow()

        private var reading: Job? = null
        private var working: Job? = null

        /** What the example on the page was last asked with. */
        private var asked: ShippingAsk? = null

        // ---- reading ----

        /** For the way in. Without an answer, or from a server without shipping, there is no way in. */
        fun look() {
            if (_ui.value.open) return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val answer = orders.shippingSettings(businessId) as? NetworkResult.Success ?: return@launch
                    _ui.update { it.copy(owner = answer.data) }
                }
        }

        /** The page opens on what is saved now, never on what was typed the last time. */
        fun open() {
            reading?.cancel()
            working?.cancel()
            asked = null
            _ui.update { ShippingSettingsUi(owner = it.owner, open = true) }
            reading =
                viewModelScope.launch {
                    when (val answer = orders.shippingSettings(businessId)) {
                        is NetworkResult.Success ->
                            _ui.update { ui ->
                                val saved = answer.data.shipping ?: return@update ui.copy(failed = UNREAD)
                                ui.copy(owner = answer.data, form = ShippingForm(saved), ready = true)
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
            _ui.update { ShippingSettingsUi(owner = it.owner) }
        }

        // ---- typing ----

        fun change(
            field: ShippingField,
            edit: (ShippingForm) -> ShippingForm,
        ) {
            _ui.update { ui -> ui.copy(form = edit(ui.form), problems = ui.problems.filter { it.field != field }, done = null) }
            workOut()
        }

        /** "5" becomes "$5.00" once its box is left. */
        fun tidy(field: ShippingField) =
            _ui.update { ui ->
                val form = ui.form
                val tidied =
                    when (field) {
                        ShippingField.Fee -> form.copy(fee = tidied(form.fee))
                        ShippingField.Line -> form.copy(other = tidied(form.other))
                        else -> form
                    }
                ui.copy(form = tidied)
            }

        private fun tidied(typed: String) = MoneyText.centsFromDollars(typed)?.let(MoneyText::money) ?: typed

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
                    val answer = orders.shippingExample(businessId, ask.feeCents, ask.freeFromCents, ask.withOffer)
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
                when (val answer = orders.updateShippingSettings(businessId, changes)) {
                    is NetworkResult.Success -> {
                        val saved = answer.data.shipping
                        _ui.update { ui ->
                            ui.copy(
                                owner = if (saved == null) ui.owner else answer.data,
                                form = saved?.let { ShippingForm(it) } ?: ui.form,
                                saving = false,
                                done = if (saved?.ships == true) "Saved. You ship now." else "Saved.",
                            )
                        }
                        workOut()
                    }
                    is NetworkResult.Failure -> {
                        val problem = answer.error.commerceProblem(SAVE_FAILED)
                        _ui.update { it.copy(saving = false) }
                        show(listOf(ShippingProblem(ShippingField.of(problem.field) ?: ShippingField.Save, problem.message)))
                    }
                }
            }
        }

        private fun show(found: List<ShippingProblem>) =
            _ui.update { it.copy(problems = found, refusals = it.refusals + 1, done = null) }

        // ---- the items it ships ----

        fun chooseItems() {
            _ui.update { it.copy(choosing = BroughtUi()) }
            readItems()
        }

        fun closeItems() = _ui.update { if (it.choosing?.saving == true) it else it.copy(choosing = null) }

        fun readItems() {
            choosing { it.copy(error = null) }
            viewModelScope.launch {
                when (val answer = catalog.items(businessId, status = "active")) {
                    is NetworkResult.Success -> choosing { it.copy(items = choosable(answer.data.items, "shipping")) }
                    is NetworkResult.Failure -> {
                        val words = answer.error.commerceProblem("Your items didn’t load.").message
                        choosing { now -> if (now.items != null) now else now.copy(error = words) }
                    }
                }
            }
        }

        fun tickItem(item: BroughtItem) = choosing { it.ticking(item) }

        fun tickEveryItem() = choosing { it.tickingEvery() }

        fun typeMore(
            item: BroughtItem,
            typed: String,
        ) = choosing { it.copy(more = it.more + (item.id to typed), error = null) }

        /** "15" becomes "$15.00" once its box is left. */
        fun tidyMore(item: BroughtItem) =
            choosing { now ->
                val typed = now.more[item.id] ?: return@choosing now
                now.copy(more = now.more + (item.id to tidied(typed)))
            }

        fun saveItems() {
            val now = _ui.value.choosing ?: return
            if (now.saving || !now.dirty) return
            val priced = now.priced
            val wrong = priced.firstOrNull { now.moreLimit(it) !is TypedLimit.Is }
            if (wrong != null) {
                choosing { it.copy(error = "Enter $0.01 to $10,000.00 for ${wrong.name}, or leave it empty.") }
                return
            }
            choosing { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                var count = _ui.value.saved?.items
                for (part in now.changed.chunked(MOST_AT_ONCE)) {
                    val (add, remove) = part.partition { now.ticked(it) }
                    when (val answer = orders.chooseShipped(businessId, add.map { it.id }, remove.map { it.id })) {
                        is NetworkResult.Success -> count = answer.data.items
                        is NetworkResult.Failure -> return@launch notSaved(answer.error)
                    }
                }
                for (item in priced) {
                    val cents = (now.moreLimit(item) as TypedLimit.Is).cents
                    val answer = catalog.setBigItem(businessId, item.id, cents)
                    if (answer is NetworkResult.Failure) return@launch notSaved(answer.error)
                }
                _ui.update { it.choosing(count) }
                // What stands in the way may be over with them.
                val answer = orders.shippingSettings(businessId) as? NetworkResult.Success
                answer?.data?.shipping?.let { found -> _ui.update { if (it.ready && !it.saving) it.standing(found) else it } }
            }
        }

        /** Part of it may have been saved: the list is read again, and what was typed stays. */
        private fun notSaved(error: NetworkError) {
            readItems()
            choosing { it.copy(saving = false, error = error.commerceProblem(SAVE_FAILED).message) }
        }

        private fun choosing(edit: (BroughtUi) -> BroughtUi) = _ui.update { ui -> ui.copy(choosing = ui.choosing?.let(edit)) }

        private companion object {
            const val UNREAD = "We couldn’t load your shipping settings."
            const val SAVE_FAILED = "Couldn’t save that. Try again."
            const val PAUSE_MS = 250L

            /** Items one change may name (the server's limit). */
            const val MOST_AT_ONCE = 500
        }
    }
