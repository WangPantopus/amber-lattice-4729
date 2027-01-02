@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.ReturnSettingsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The parts of the page a refusal can be about, as the server names them. */
object ReturnSettingsField {
    const val DAYS = "days"
    const val POSTAGE = "postage"
    const val BY_MAIL = "by_mail"
    const val IN_PERSON = "in_person"
    const val LOCATION = "location_id"
    const val SAVE = "save"

    val ALL = setOf(DAYS, POSTAGE, BY_MAIL, IN_PERSON, LOCATION)
}

data class ReturnSettingsForm(
    val days: Int? = null,
    val postage: String? = null,
    val byMail: Boolean = false,
    val inPerson: Boolean = false,
    val locationId: String? = null,
) {
    /** The server's name for how customers read this choice. */
    val readsAs: String get() = days?.takeIf { it > 0 }?.let { "$it.${if (byMail) postage else "none"}" } ?: days?.toString().orEmpty()

    companion object {
        /** Where there is one place with an address, it is chosen. */
        fun of(saved: ReturnSettingsDto) =
            ReturnSettingsForm(
                days = saved.days,
                postage = saved.postage ?: "customer",
                byMail = saved.byMail == true,
                inPerson = saved.inPerson == true,
                locationId = saved.locationId ?: saved.places.orEmpty().singleOrNull()?.id,
            )
    }
}

/** "What can go back": only what was changed here is sent, so a colleague's choice isn't put back. */
data class ReturnItemsUi(
    val tapped: Map<String, Boolean> = emptyMap(),
    val saving: Boolean = false,
    val error: String? = null,
)

data class ReturnSettingsUi(
    /** The settings of a server that knows returns; null: there is no way in. */
    val saved: CommerceSettingsDto? = null,
    val open: Boolean = false,
    val ready: Boolean = false,
    val failed: String? = null,
    val form: ReturnSettingsForm = ReturnSettingsForm(),
    val saving: Boolean = false,
    /** What is wrong, and with which part. */
    val problem: Pair<String, String>? = null,
    val refusals: Int = 0,
    val done: String? = null,
    val choosing: ReturnItemsUi? = null,
) {
    val returns: ReturnSettingsDto? get() = saved?.returns

    /** The days, the postage and the address are the money's; which items can go back is the catalog's. */
    val canEditMoney: Boolean get() = saved?.canEdit == true && saved.canEditMoney == true
    val canEditItems: Boolean get() = saved?.canEdit == true

    val changed: Boolean get() = ready && canEditMoney && returns?.let { ReturnSettingsForm.of(it) != form } == true

    /** What stands in the way of saving, by part. */
    fun check(): Pair<String, String>? {
        val days = form.days ?: return ReturnSettingsField.DAYS to "Choose one."
        return when {
            days == 0 -> null
            !form.byMail && !form.inPerson -> ReturnSettingsField.BY_MAIL to "Choose at least one way."
            form.locationId != null -> null
            returns?.places.isNullOrEmpty() -> ReturnSettingsField.LOCATION to "Add a place with an address first."
            else -> ReturnSettingsField.LOCATION to "Choose where it goes back to."
        }
    }
}

/** Whether a customer who changed their mind may send something back, opened from the ordering settings. */
@HiltViewModel
class ReturnSettingsViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()
        private val _ui = MutableStateFlow(ReturnSettingsUi())
        val ui: StateFlow<ReturnSettingsUi> = _ui.asStateFlow()

        private var reading: Job? = null

        /** For the way in. Without an answer, or from a server without returns, there is no way in. */
        fun look() {
            if (_ui.value.open) return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val answer = orders.settings(businessId) as? NetworkResult.Success ?: return@launch
                    _ui.update { it.copy(saved = answer.data) }
                }
        }

        /** The page opens on what is saved now, never on what was chosen the last time. */
        fun open() {
            reading?.cancel()
            _ui.update { ReturnSettingsUi(saved = it.saved, open = true) }
            reading =
                viewModelScope.launch {
                    when (val answer = orders.settings(businessId)) {
                        is NetworkResult.Success -> {
                            val returns = answer.data.returns
                            _ui.update {
                                if (returns == null) {
                                    it.copy(failed = UNREAD)
                                } else {
                                    it.copy(saved = answer.data, form = ReturnSettingsForm.of(returns), ready = true)
                                }
                            }
                        }
                        is NetworkResult.Failure -> _ui.update { it.copy(failed = answer.error.commerceProblem(UNREAD).message) }
                    }
                }
        }

        fun close() {
            if (_ui.value.saving) return
            reading?.cancel()
            _ui.update { ReturnSettingsUi(saved = it.saved) }
        }

        fun change(edit: (ReturnSettingsForm) -> ReturnSettingsForm) =
            _ui.update { it.copy(form = edit(it.form), problem = null, done = null) }

        fun save() {
            val now = _ui.value
            if (!now.ready || !now.canEditMoney || now.saving) return
            now.check()?.let { return show(it) }
            val form = now.form
            val returns: Map<String, Any?> =
                if (form.days == 0) {
                    mapOf("days" to 0)
                } else {
                    mapOf(
                        "days" to form.days,
                        "postage" to form.postage,
                        "by_mail" to form.byMail,
                        "in_person" to form.inPerson,
                        "location_id" to form.locationId,
                    )
                }
            _ui.update { it.copy(saving = true, problem = null, done = null) }
            viewModelScope.launch {
                when (val answer = orders.updateSettings(businessId, mapOf("returns" to returns))) {
                    is NetworkResult.Success -> readAgain()
                    is NetworkResult.Failure -> {
                        val problem = answer.error.commerceProblem(SAVE_FAILED)
                        val field = problem.field?.removePrefix("returns.")?.takeIf { it in ReturnSettingsField.ALL }
                        _ui.update { it.copy(saving = false) }
                        show((field ?: ReturnSettingsField.SAVE) to problem.message)
                    }
                }
            }
        }

        /** The answer to a change leaves returns out: what is saved is read. */
        private suspend fun readAgain() {
            val now = (orders.settings(businessId) as? NetworkResult.Success)?.data?.takeIf { it.returns != null }
            _ui.update {
                val returns = now?.returns
                if (returns == null) {
                    // Saved, and not read back: what was sent stands on the page.
                    val sent =
                        it.saved?.returns?.copy(
                            days = it.form.days,
                            postage = it.form.postage,
                            byMail = it.form.byMail,
                            inPerson = it.form.inPerson,
                            locationId = it.form.locationId,
                        )
                    it.copy(saved = it.saved?.copy(returns = sent), saving = false, done = "Saved.")
                } else {
                    it.copy(saved = now, form = ReturnSettingsForm.of(returns), saving = false, done = "Saved.")
                }
            }
        }

        private fun show(problem: Pair<String, String>) = _ui.update { it.copy(problem = problem, refusals = it.refusals + 1, done = null) }

        // ---- the items ----

        fun chooseItems() = _ui.update { it.copy(choosing = ReturnItemsUi()) }

        fun closeItems() = _ui.update { if (it.choosing?.saving == true) it else it.copy(choosing = null) }

        fun tick(
            itemId: String,
            on: Boolean,
        ) = choosing { it.copy(tapped = it.tapped + (itemId to on), error = null) }

        fun saveItems() {
            val now = _ui.value
            val choosing = now.choosing ?: return
            if (choosing.saving) return
            val changed =
                now.returns?.items.orEmpty().mapNotNull { item ->
                    val id = item.id ?: return@mapNotNull null
                    val on = choosing.tapped[id] ?: return@mapNotNull null
                    (id to on).takeIf { on != (item.returnable == true) }
                }
            if (changed.isEmpty()) return closeItems()
            choosing { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                var latest = now.returns
                for (part in changed.chunked(MOST_AT_ONCE)) {
                    val (add, remove) = part.partition { it.second }
                    when (val answer = orders.chooseReturnable(businessId, add.map { it.first }, remove.map { it.first })) {
                        is NetworkResult.Success -> latest = answer.data.returns ?: latest
                        is NetworkResult.Failure -> {
                            val words = answer.error.commerceProblem(SAVE_FAILED).message
                            return@launch choosing { it.copy(saving = false, error = words) }
                        }
                    }
                }
                _ui.update { it.copy(saved = it.saved?.copy(returns = latest), choosing = null) }
            }
        }

        private fun choosing(edit: (ReturnItemsUi) -> ReturnItemsUi) = _ui.update { ui -> ui.copy(choosing = ui.choosing?.let(edit)) }

        private companion object {
            const val UNREAD = "We couldn’t load your return settings."
            const val SAVE_FAILED = "Couldn’t save that. Try again."

            /** Items one change may name (the server's limit). */
            const val MOST_AT_ONCE = 500
        }
    }
