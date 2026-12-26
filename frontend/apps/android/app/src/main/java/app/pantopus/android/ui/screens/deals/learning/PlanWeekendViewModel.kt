@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.models.deals.UsedPreferenceDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.FieldsAsk
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.RepeatsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.dealId
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealSaved
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class PlanWeekendUi(
    val draft: PlanDraft = PlanDraft(),
    /** By its Saturday. */
    val weekends: List<Pair<String, String>> = emptyList(),
    /** A plan there is is changed; false: a new one. */
    val saved: Boolean = false,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Refused with a reason that a second try doesn't change, and the plan there is already. */
    val refused: FormTrouble? = null,
    /** What a preference filled in, while it wasn't changed. */
    val uses: List<UsedPreferenceDto> = emptyList(),
    val reading: FieldsReading = FieldsReading(),
    /** The button was tapped: now what is missing is said too. */
    val tried: Boolean = false,
    val busy: Boolean = false,
    val trouble: FormTrouble? = null,
    /** On, as the server said: its own page. */
    val openDeal: String? = null,
) {
    fun problem(field: String): String? = draft.wrong()[field] ?: if (tried) reading.read.problem(field) else null

    /** Without a home there is nothing to plan around: said at once. */
    val noHome: Boolean get() = draft.wrong()["radius_miles"] == null && reading.read.problem("radius_miles") != null

    val canBuild: Boolean get() = !busy && reading.settled && reading.read != null

    override fun toString(): String = "PlanWeekend"
}

/**
 * "Plan my weekend" (10A, drawing 74A; docs/product/deal-agent/10-learning-contract.md, section 9): a target after costs, the hours of
 * two days, and their own travel numbers. It suggests jobs that don't overlap, and asks before each one.
 */
@HiltViewModel
class PlanWeekendViewModel
    @Inject
    constructor(
        private val repeats: RepeatsRepository,
        private val switch: LearningSwitch,
        deals: DealsRepository,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String? = saved[DEAL_KEY]
        private var revision: Int? = null

        /** Which fields a preference filled in, as the server gave it. */
        private var learned: List<Any?> = emptyList()
        private val readBack = FieldsReadBack(viewModelScope, repeats)
        private val saver = FieldsSaver(repeats, deals)

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(PlanWeekendUi(saved = dealId != null))
        val ui: StateFlow<PlanWeekendUi> = _ui.asStateFlow()

        init {
            viewModelScope.launch { readBack.reading.collect { now -> _ui.update { it.copy(reading = now) } } }
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false, refused = null, trouble = null, tried = false) }
            viewModelScope.launch {
                when (val first = first()) {
                    is NetworkResult.Success -> show(first.data)
                    is NetworkResult.Failure -> {
                        val why = first.error.standing
                        if (why == null) switch.refresh()
                        val existing = first.error.dealId.takeIf { first.error.dealCode == "DEAL_EXISTS" }
                        _ui.update {
                            it.copy(
                                loading = false,
                                failed = why == null,
                                refused =
                                    why?.let {
                                            words ->
                                        FormTrouble(words, existing)
                                    },
                            )
                        }
                    }
                }
            }
        }

        /** The server's own first terms, or those of the plan that is changed. */
        private suspend fun first(): NetworkResult<FieldsPreviewResponse> {
            val now =
                if (dealId == null) {
                    DealFields(mapOf("plan" to mapOf("weekend_of" to null, "target_cents" to null, "most_jobs" to MOST_JOBS)))
                } else {
                    when (val page = repeats.page(dealId)) {
                        is NetworkResult.Failure -> return page
                        is NetworkResult.Success -> page.data.also { revision = it.revision }.terms
                    }
                }
            return repeats.preview(ask(now))
        }

        private fun ask(terms: DealFields) = FieldsAsk(role = RepeatRole.Helper.wire, terms = terms, ruleId = dealId, revision = revision)

        private fun show(read: FieldsPreviewResponse) {
            learned = (read.terms["learned"] as? List<*>).orEmpty()
            val start = PlanDraft.from(read.terms)
            val typed = PlanDraft.fromJson(saved[DRAFT])
            _ui.update {
                it.copy(
                    draft = typed ?: start,
                    weekends = start.weekend?.let(::weekendsFrom).orEmpty(),
                    uses = read.uses,
                    loading = false,
                )
            }
            if (typed != null && typed.categories != start.categories) forgetFilled(CATEGORIES)
            follow()
        }

        /** Changed by hand: it isn't filled in from a preference any more. */
        private fun forgetFilled(field: String) {
            learned = learned.filterNot { (it as? Map<*, *>)?.get("field") == field }
            _ui.update { ui -> ui.copy(uses = ui.uses.filterNot { it.field == field }) }
        }

        fun change(draft: PlanDraft) {
            if (draft.categories != _ui.value.draft.categories) forgetFilled(CATEGORIES)
            _ui.update { it.copy(draft = draft, trouble = null) }
            saved[DRAFT] = draft.toJson()
            follow()
        }

        private fun follow() = readBack.follow(_ui.value.draft.takeIf { it.wrong().isEmpty() }?.let { ask(it.toFields(learned)) })

        fun readAgain() = readBack.again()

        /** What was changed on another device is read, and what was typed over the older one goes. */
        fun reload() {
            saved.remove<String>(DRAFT)
            load()
        }

        fun build() {
            val now = _ui.value
            val shown = now.reading.read ?: return
            if (!now.canBuild) return
            _ui.update { it.copy(tried = true, busy = true, trouble = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val result = saver.start(ask(now.draft.toFields(learned)), shown)
                    if (result is DealSaved.Done) saved.remove<String>(DRAFT)
                    _ui.update { it.copy(busy = false, trouble = result.trouble(), openDeal = (result as? DealSaved.Done)?.dealId) }
                    if ((result as? DealSaved.Refused)?.changed == true) readBack.again()
                }
            }
        }

        companion object {
            const val DEAL_KEY = "dealId"
            private const val DRAFT = "plan.draft"
            private const val CATEGORIES = "categories"
            private const val MOST_JOBS = 4
        }
    }
