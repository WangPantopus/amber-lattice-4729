@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.learning

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.FieldsAsk
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.RepeatsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject

/** A poster's instructions for each new task, as they are typed. The limits are theirs alone. */
data class RepeatTasksDraft(
    val categories: List<String> = emptyList(),
    /** Empty: at any hour. */
    val windows: List<DealWindowDto> = emptyList(),
    val limit: String = "",
    val priority: String = "best_value",
    val repeat: RepeatDraft = RepeatDraft(on = true),
    /** "At the same price": which part of the day goes first, or none. While it isn't [preferSaid] a preference may stand in. */
    val preferTime: String? = null,
    val preferSaid: Boolean = false,
) {
    fun wrong(): Map<String, String> {
        val unread = limit.isNotBlank() && (dollarsToCents(limit) ?: 0) < 100
        return repeat.wrong() + if (unread) mapOf("limit_cents" to "Check this amount.") else emptyMap()
    }

    override fun toString(): String = "RepeatTasksDraft"

    /** For the form's own saved state: what is typed survives the app being put away. */
    fun toJson(): String =
        JSONObject()
            .put("categories", JSONArray(categories))
            .put("windows", JSONArray(windows.map { JSONObject(windowFields(it)) }))
            .put("limit", limit)
            .put("priority", priority)
            .put("repeat", repeat.toJson())
            .put("preferTime", preferTime ?: JSONObject.NULL)
            .put("preferSaid", preferSaid)
            .toString()

    companion object {
        fun fromJson(text: String?): RepeatTasksDraft? =
            text?.let {
                runCatching {
                    val json = JSONObject(it)
                    val kinds = json.getJSONArray("categories")
                    val hours = json.getJSONArray("windows")
                    RepeatTasksDraft(
                        categories = (0 until kinds.length()).map(kinds::getString),
                        windows = (0 until hours.length()).map { at -> hours.getJSONObject(at).toWindow() },
                        limit = json.getString("limit"),
                        priority = json.getString("priority"),
                        repeat = RepeatDraft.fromJson(json.getJSONObject("repeat")),
                        preferTime = if (json.isNull("preferTime")) null else json.getString("preferTime"),
                        preferSaid = json.getBoolean("preferSaid"),
                    )
                }.getOrNull()
            }

        private fun JSONObject.toWindow(): DealWindowDto {
            val days = getJSONArray("days")
            return DealWindowDto((0 until days.length()).map(days::getInt), getString("from"), getString("to"))
        }
    }
}

data class RepeatTasksUi(
    val draft: RepeatTasksDraft = RepeatTasksDraft(),
    /** One that repeats already is changed; false: a new one. */
    val saved: Boolean = false,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val reading: FieldsReading = FieldsReading(),
    /** The button was tapped: now what is missing is said too. */
    val tried: Boolean = false,
    val busy: Boolean = false,
    val trouble: FormTrouble? = null,
    /** On, as the server said: its own page. */
    val openDeal: String? = null,
) {
    fun problem(vararg fields: String): String? =
        fields.firstNotNullOfOrNull { draft.wrong()[it.removePrefix("repeat.")] } ?: if (tried) reading.read.problem(*fields) else null

    /** What goes first at the same price: their own word, or what the server reads where a preference decides. */
    val preferShown: String?
        get() {
            val read = reading.read
            return if (draft.preferSaid || read == null) draft.preferTime else read.terms.text(PREFER_TIME)
        }

    val canStart: Boolean get() = !busy && reading.settled && reading.read != null

    override fun toString(): String = "RepeatTasks"
}

/**
 * "Repeat for new tasks" (70C, 70D; docs/product/deal-agent/10-learning-contract.md, section 8): which kinds of work and hours, the
 * limit of one task, and of all of them together. What must be included, the day and the end belong to each task; they still
 * pick and pay.
 */
@HiltViewModel
class RepeatTasksViewModel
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

        /** As the server gave them: what this form has no row for goes back as it came. */
        private var terms = DealFields()
        private var clock: DealFields? = null
        private val readBack = FieldsReadBack(viewModelScope, repeats)
        private val saver = FieldsSaver(repeats, deals)

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(RepeatTasksUi(saved = dealId != null))
        val ui: StateFlow<RepeatTasksUi> = _ui.asStateFlow()

        init {
            viewModelScope.launch { readBack.reading.collect { now -> _ui.update { it.copy(reading = now) } } }
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false, trouble = null, tried = false) }
            viewModelScope.launch {
                if (dealId == null) {
                    // From a task that went well, or from "Let Pantopus handle it" on one: filled in, and nothing is started.
                    val handed = RepeatHandOver.take(RepeatRole.Poster)
                    val kept = saved.get<String>(TERMS)?.let { DealFields.from(it) }
                    terms = kept ?: handed?.terms?.without(PREFER_TIME, LEARNED) ?: DealFields()
                    saved[TERMS] = terms.toRaw().json
                    show(terms, handed?.repeat)
                    return@launch
                }
                when (val page = repeats.page(dealId)) {
                    is NetworkResult.Success -> {
                        revision = page.data.revision
                        terms = page.data.terms.without("repeat")
                        clock = page.data.terms.fields("repeat")
                        show(terms, clock)
                    }
                    is NetworkResult.Failure -> {
                        switch.refresh()
                        _ui.update { it.copy(loading = false, failed = true) }
                    }
                }
            }
        }

        private fun show(
            terms: DealFields,
            repeat: DealFields?,
        ) {
            // One that is there has said what goes first, also when that is nothing; what a preference had filled in stays its.
            val fromMemory = (terms["learned"] as? List<*>).orEmpty().any { (it as? Map<*, *>)?.get("field") == PREFER_TIME }
            val draft =
                RepeatTasksDraft.fromJson(saved[DRAFT]) ?: RepeatTasksDraft(
                    categories = repeat?.texts("categories").orEmpty(),
                    windows = repeat.windows(),
                    limit = terms.number("limit_cents")?.let { typedDollars(it / 100.0) }.orEmpty(),
                    priority = terms.text("priority") ?: "best_value",
                    repeat = RepeatDraft.from(repeat, saved = dealId != null).copy(on = true).renewed(),
                    preferTime = terms.text(PREFER_TIME),
                    preferSaid = dealId != null && !fromMemory,
                )
            // Nobody hands these over a second time.
            if (dealId == null) saved[DRAFT] = draft.toJson()
            _ui.update { it.copy(draft = draft, loading = false) }
            follow()
        }

        fun change(draft: RepeatTasksDraft) {
            _ui.update { it.copy(draft = draft, trouble = null) }
            saved[DRAFT] = draft.toJson()
            follow()
        }

        /** What is saved now, in place of what was typed over an older one. */
        fun reload() {
            saved.remove<String>(DRAFT)
            load()
        }

        /** A page that was opened from here may have changed what this rests on. What was typed stays, and says when it can't. */
        fun returned() = if (dealId != null && saved.get<String>(DRAFT) == null) load() else readAgain()

        /** As they stand here: what goes first is left out until they choose it, or goes back as a preference had filled it in. */
        private fun termsOf(draft: RepeatTasksDraft): DealFields {
            val typed = terms.with("limit_cents" to dollarsToCents(draft.limit)?.takeIf { it > 0 }, "priority" to draft.priority)
            return if (draft.preferSaid) typed.with(PREFER_TIME to draft.preferTime).without(LEARNED) else typed
        }

        private fun ask(draft: RepeatTasksDraft) =
            FieldsAsk(
                role = RepeatRole.Poster.wire,
                terms = termsOf(draft),
                repeat =
                    draft.repeat.toFields(
                        clock,
                        mapOf("categories" to draft.categories, "windows" to draft.windows.takeIf { it.isNotEmpty() }?.map(::windowFields)),
                    ),
                ruleId = dealId,
                revision = revision,
            )

        private fun follow() = readBack.follow(_ui.value.draft.takeIf { it.wrong().isEmpty() }?.let(::ask))

        fun readAgain() = readBack.again()

        fun start() {
            val now = _ui.value
            val shown = now.reading.read ?: return
            if (!now.canStart) return
            _ui.update { it.copy(tried = true, busy = true, trouble = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val result = saver.start(ask(now.draft), shown)
                    if (result is DealSaved.Done) saved.remove<String>(DRAFT)
                    _ui.update { it.copy(busy = false, trouble = result.trouble(), openDeal = (result as? DealSaved.Done)?.dealId) }
                    if ((result as? DealSaved.Refused)?.changed == true) readBack.again()
                }
            }
        }

        companion object {
            const val DEAL_KEY = "dealId"
            private const val DRAFT = "repeatTasks.draft"
            private const val TERMS = "repeatTasks.terms"
        }
    }

private const val PREFER_TIME = "prefer_time"
private const val LEARNED = "learned"

/** What to say after a tap that turned nothing on; missing fields are said beside themselves, and once over the button. */
internal fun DealSaved.trouble(): FormTrouble? =
    when (this) {
        is DealSaved.Done -> null
        is DealSaved.Problems -> list.firstOrNull()?.let { FormTrouble(it.line) }
        is DealSaved.Exists -> FormTrouble(words, existing = dealId)
        is DealSaved.Refused -> FormTrouble(words, elsewhere = elsewhere)
    }

/** "Sat–Sun · 9–5" as it is stored. */
internal fun DealFields?.windows(): List<DealWindowDto> =
    (this?.get("windows") as? List<*>).orEmpty().filterIsInstance<Map<*, *>>().map { one ->
        DealWindowDto(
            days = (one["days"] as? List<*>).orEmpty().filterIsInstance<Number>().map { it.toInt() },
            from = one["from"] as? String ?: "09:00",
            to = one["to"] as? String ?: "17:00",
        )
    }

internal fun windowFields(window: DealWindowDto): Map<String, Any?> = mapOf("days" to window.days, "from" to window.from, "to" to window.to)

/**
 * Terms on their way to a form. They can hold a limit that only this person may see, so they go in memory and for a few seconds:
 * never in an address, and never kept.
 */
object RepeatHandOver {
    class Handed(val role: RepeatRole, val terms: DealFields, val repeat: DealFields?, val at: Long)

    private const val SECONDS_15 = 15_000L

    @Volatile private var handed: Handed? = null

    fun keep(
        role: RepeatRole,
        terms: DealFields,
        repeat: DealFields?,
    ) {
        handed = Handed(role, terms, repeat, System.currentTimeMillis())
    }

    fun take(role: RepeatRole): Handed? =
        handed?.takeIf { it.role == role && System.currentTimeMillis() - it.at < SECONDS_15 }.also { handed = null }
}
