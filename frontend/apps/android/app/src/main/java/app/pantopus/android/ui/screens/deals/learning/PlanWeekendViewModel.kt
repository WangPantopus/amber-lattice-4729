@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.FieldsPreviewResponse
import app.pantopus.android.data.api.net.NetworkError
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
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters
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
    /** The nearest weekend has a plan already: the way to it, over a form for the next one. */
    val taken: FormTrouble? = null,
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

        /** Back from a preference: what it had filled in goes when it was forgotten there. */
        private var checksMemory = false
        private val readBack = FieldsReadBack(viewModelScope, repeats)
        private val saver = FieldsSaver(repeats, deals)

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(PlanWeekendUi(saved = dealId != null))
        val ui: StateFlow<PlanWeekendUi> = _ui.asStateFlow()

        init {
            viewModelScope.launch {
                readBack.reading.collect { now ->
                    _ui.update { it.copy(reading = now) }
                    if (checksMemory && now.settled) dropForgotten(now.read?.terms)
                }
            }
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false, refused = null, trouble = null, tried = false) }
            viewModelScope.launch {
                val nearest = first()
                val other =
                    (nearest as? NetworkResult.Failure)?.error?.takeIf { dealId == null && it.dealCode == EXISTS }?.let {
                        nextFree(
                            it,
                        )
                    }
                when {
                    other != null -> show(other.read, other.taken, other.weekends)
                    nearest is NetworkResult.Success -> show(nearest.data)
                    nearest is NetworkResult.Failure -> {
                        val why = nearest.error.standing
                        if (why == null) switch.refresh()
                        val existing = nearest.error.dealId.takeIf { nearest.error.dealCode == EXISTS }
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

        private class OtherWeekend(val read: FieldsPreviewResponse, val taken: FormTrouble, val weekends: List<Pair<String, String>>)

        /** There is one plan for a weekend: the first one without, and the way to the plan before it. Null when each has its own. */
        private suspend fun nextFree(refused: NetworkError): OtherWeekend? {
            val weekends = weekendsFrom(LocalDate.now().with(TemporalAdjusters.nextOrSame(DayOfWeek.SATURDAY)).toString())
            var planned: String? = null
            return weekends.firstNotNullOfOrNull { (saturday, words) ->
                val answer = repeats.preview(ask(firstTerms(saturday)))
                if ((answer as? NetworkResult.Failure)?.error?.dealCode == EXISTS) planned = planned ?: words
                val read = (answer as? NetworkResult.Success)?.data?.takeIf { it.problem(PlanDraft.WEEKEND) == null }
                read?.let {
                    OtherWeekend(
                        it,
                        FormTrouble("You already have a plan for ${planned ?: "that weekend"}.", refused.dealId),
                        weekends,
                    )
                }
            }
        }

        /** The server's own first terms, or those of the plan that is changed. */
        private suspend fun first(): NetworkResult<FieldsPreviewResponse> {
            val now =
                if (dealId == null) {
                    firstTerms(null)
                } else {
                    when (val page = repeats.page(dealId)) {
                        is NetworkResult.Failure -> return page
                        is NetworkResult.Success -> page.data.also { revision = it.revision }.terms
                    }
                }
            return repeats.preview(ask(now))
        }

        /** Nothing said but the weekend; null: the next one with hours left. */
        private fun firstTerms(saturday: String?) =
            DealFields(mapOf("plan" to mapOf("weekend_of" to saturday, "target_cents" to null, "most_jobs" to MOST_JOBS)))

        private fun ask(terms: DealFields) = FieldsAsk(role = RepeatRole.Helper.wire, terms = terms, ruleId = dealId, revision = revision)

        private fun show(
            read: FieldsPreviewResponse,
            taken: FormTrouble? = null,
            weekends: List<Pair<String, String>>? = null,
        ) {
            learned = (read.terms["learned"] as? List<*>).orEmpty()
            val start = PlanDraft.from(read.terms)
            val typed = PlanDraft.fromJson(saved[DRAFT])
            _ui.update {
                it.copy(
                    draft = typed ?: start,
                    weekends = weekends ?: start.weekend?.let(::weekendsFrom).orEmpty(),
                    taken = taken,
                    loading = false,
                )
            }
            if (typed != null && typed.categories != start.categories) forgetFilled(CATEGORIES)
            follow()
        }

        /** Changed by hand: it isn't filled in from a preference any more. */
        private fun forgetFilled(field: String) {
            learned = learned.filterNot { (it as? Map<*, *>)?.get("field") == field }
        }

        fun change(draft: PlanDraft) {
            if (draft.categories != _ui.value.draft.categories) forgetFilled(CATEGORIES)
            _ui.update { it.copy(draft = draft, trouble = null) }
            saved[DRAFT] = draft.toJson()
            follow()
        }

        private fun follow() = readBack.follow(_ui.value.draft.takeIf { it.wrong().isEmpty() }?.let { ask(it.toFields(learned)) })

        fun readAgain() = readBack.again()

        /** A page that was opened from here may have changed what this rests on. What was typed stays, and says when it can't. */
        fun returned() {
            if (dealId != null && saved.get<String>(DRAFT) == null) return load()
            checksMemory = dealId == null
            readAgain()
        }

        /** A list they changed is their own: then nothing of it is [learned] any more. */
        private fun dropForgotten(now: DealFields?) {
            checksMemory = false
            val still = (now?.get("learned") as? List<*>).orEmpty()
            val gone = goneKinds(learned, still)
            if (gone.isEmpty()) return
            val draft = _ui.value.draft
            change(draft.copy(categories = draft.categories.filterNot { it in gone }))
            learned = still
            follow()
        }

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
            private const val EXISTS = "DEAL_EXISTS"
        }
    }
