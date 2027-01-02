@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.work

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealBlockedDto
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.RepeatsRepository
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.AskedInChat
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.DealSaver
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.Reading
import app.pantopus.android.ui.screens.deals.asksOnlyAge
import app.pantopus.android.ui.screens.deals.found
import app.pantopus.android.ui.screens.deals.handle.TermsProblem
import app.pantopus.android.ui.screens.deals.learning.RepeatDraft
import app.pantopus.android.ui.screens.deals.learning.RepeatHandOver
import app.pantopus.android.ui.screens.deals.learning.RepeatRole
import app.pantopus.android.ui.screens.deals.learning.goneKinds
import app.pantopus.android.ui.screens.deals.without
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class FindWorkUi(
    val terms: WorkTerms = WorkTerms(),
    /** The day the server ends it on when none is chosen. */
    val untilShown: String? = null,
    /** A search that runs, or is paused, is changed; null: a new one. */
    val dealId: String? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Refused with a reason that a second try doesn't change. */
    val refused: String? = null,
    val busy: Boolean = false,
    val problems: List<TermsProblem> = emptyList(),
    val warning: String? = null,
    /** They have the same search already: the way to it. */
    val existing: String? = null,
    /** On, as the server said: its own page. */
    val openDeal: String? = null,
    /** "Negotiate for me" can be chosen (`deal_negotiation`). */
    val canNegotiate: Boolean = false,
    /** The permission, as the server reads the terms on the screen. */
    val reading: Reading = Reading(),
    /** "Find matching jobs" was tapped: now also what is missing is said. */
    val tries: Int = 0,
    /** It starts again by itself: what is changed is the one that repeats. */
    val repeats: Boolean = false,
    /** The fields that still have what they said in the chat. */
    val said: List<String> = emptyList(),
) {
    val tried: Boolean get() = tries > 0
    val negotiates: Boolean get() = canNegotiate && terms.negotiates

    /** The permission is read before it is given: the button waits until it is about exactly what is on the screen. */
    val canFind: Boolean get() = !busy && reading.settled && reading.read != null && terms.repeat.wrong().isEmpty()

    /** After a tap on the button: the first thing that is missing, over it and not only at its own row. */
    val missing: String? get() = if (tried) reading.read?.takeIf { !it.asksOnlyAge }?.found()?.firstOrNull()?.line else null

    fun problem(field: String): String? {
        val typed =
            when (field) {
                WorkTerms.AIM -> terms.aim.typed.isNotBlank()
                "last_cents_per_hour" -> terms.last.isNotBlank()
                else -> false
            }
        // Without a home there is nothing to look around: that is said at once.
        val read = reading.read?.takeIf { tried || typed || field == RADIUS }?.found().orEmpty()
        return (problems + read).firstOrNull { it.field == field }?.line
    }

    /** "Handle everything" says yes for pay: how they are paid has to be set up first, and that is said as soon as it is chosen. */
    val noPayouts: String?
        get() =
            reading.read?.takeIf { reading.settled }?.found().orEmpty()
                .firstOrNull { it.field == "auto" }?.line?.takeIf { unverified == null }

    /** "Handle everything" waits for a verified home and identity: its own card says so, with the way there. */
    val unverified: DealBlockedDto?
        get() = reading.understood?.levels.orEmpty().firstNotNullOfOrNull { level -> level.blocked?.takeIf { it.needs.isNotEmpty() } }

    val until: String? get() = terms.until ?: untilShown

    private companion object {
        const val RADIUS = "radius_miles"
    }
}

/** What is read back: the terms, and "Repeat this" beside them. */
private data class WorkAsk(
    val terms: DealTermsDto,
    val repeat: DealFields?,
) {
    override fun toString(): String = "WorkAsk"
}

/**
 * "Find work for me" (09A; docs/product/deal-agent/02-pilot-contract.md, section 9). It opens on the server's own first
 * terms, or on those of a search that is changed. Nothing looks for anything before "Find matching jobs".
 */
@HiltViewModel
class FindWorkViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        private val switches: DealSwitches,
        private val learning: LearningSwitch,
        private val repeats: RepeatsRepository,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String? = saved[DEAL_KEY]
        private var revision: Int? = null

        init {
            // "Adjust preferences" on a card of the assistant's: everything it had is kept.
            AskedInChat.work(AskedInChat.FIND_WORK)?.takeIf { dealId == null }?.let { asked ->
                saved[TERMS] = WorkTerms.from(asked.terms).starting(anew = true).toJson()
                saved[SAID] = ArrayList(asked.said)
            }
        }

        private var said: List<String> = saved.get<ArrayList<String>>(SAID).orEmpty()

        /** The search there is, as it was read: an edit changes only what the page shows. */
        private var read: DealTermsDto? = null

        /** For a new one: the kinds of work a preference filled in, and which one that was. */
        private var filled = DealTermsDto()

        /** Back from a preference: what it had filled in goes when it was forgotten there. */
        private var checksMemory = false

        /** The clock of one that repeats, as the server gave it. */
        private var clock: DealFields? = null
        private val saver = DealSaver(deals)
        private val readBack =
            ReadBack<WorkAsk, DealPreviewResponse>(viewModelScope, { Triple(it.terms.level, it.terms.auto, it.repeat != null) }) {
                deals.preview(
                    DealRole.Helper,
                    it.terms,
                    ruleId = dealId,
                    revision = revision,
                    asksAge = false,
                    repeat = it.repeat,
                    said = said.ifEmpty { null },
                )
            }

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(FindWorkUi(dealId = dealId, said = said))
        val ui: StateFlow<FindWorkUi> = _ui.asStateFlow()

        init {
            load()
            viewModelScope.launch {
                switches.talksOn.collect { on ->
                    _ui.update { it.copy(canNegotiate = on) }
                    follow()
                }
            }
            viewModelScope.launch {
                readBack.reading.collect { now ->
                    _ui.update { it.copy(reading = now) }
                    // Refused with "Repeat this" on: the switch may have gone off meanwhile.
                    if (now.failed != null && _ui.value.terms.repeat.on) learning.refresh()
                    if (checksMemory && now.settled) dropForgotten(now.read?.terms)
                    val terms = _ui.value.takeIf { it.negotiates }?.terms ?: return@collect
                    val filled = terms.withFirst(now)
                    if (filled != terms) change(filled)
                }
            }
            viewModelScope.launch { online.collect { if (it) readBack.afterOffline() } }
            // Without "Repeat this" there is only the ordinary search, and its row isn't drawn.
            viewModelScope.launch {
                learning.on.collect { on ->
                    val terms = _ui.value.terms
                    if (!on && terms.repeat.on && clock == null) change(terms.repeating(terms.repeat.copy(on = false)))
                }
            }
        }

        /** A page that was opened from here may have changed what this rests on. What was typed stays, and says when it can't. */
        fun returned() {
            if (dealId != null && saved.get<String>(TERMS) == null) return load()
            checksMemory = dealId == null
            readAgain()
        }

        /** Only what stands as it was filled in: a list they changed is their own. */
        private fun dropForgotten(now: DealTermsDto?) {
            checksMemory = false
            val terms = _ui.value.terms
            val gone = goneKinds(filled.learned.orEmpty(), now?.learned.orEmpty())
            if (gone.isEmpty() || filled.categories.orEmpty() != terms.categories) return
            val left = terms.categories.filterNot { it in gone }
            filled = filled.copy(categories = left, learned = now?.learned)
            change(terms.copy(categories = left))
        }

        /** What is saved now, in place of what was typed over an older one. */
        fun reload() {
            saved.remove<String>(TERMS)
            load()
        }

        /** The permission is read again a moment after every change. */
        private fun follow() = readBack.follow(readable())

        private fun readable(): WorkAsk? = _ui.value.takeIf { !it.loading && !it.failed && it.terms.repeat.wrong().isEmpty() }?.let(::ask)

        private fun ask(now: FindWorkUi) =
            WorkAsk(
                now.terms.toDto(read ?: filled, withLevel = now.canNegotiate),
                now.terms.repeat.takeIf { it.on }?.toFields(clock),
            )

        fun readAgain() = readBack.again()

        fun load(warning: String? = null) {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch {
                val terms: DealTermsDto?
                var refused: String? = null
                var over = false
                var repeat = RepeatDraft()
                if (dealId != null) {
                    val page = (deals.page(dealId) as? NetworkResult.Success)?.data?.takeIf { it.role == DealPageResponse.ROLE_HELPER }
                    revision = page?.revision
                    over = page?.state == DealPageResponse.OVER
                    read = page?.terms
                    terms = page?.terms
                    clock = page?.terms?.repeat?.let(::DealFields)
                    clock?.let { repeat = RepeatDraft.from(it, saved = true).renewed() }
                } else {
                    // Empty terms: the server's own first ones, with "Choose at least one kind of job" which isn't said yet. After
                    // something that went well they are filled in with what that was.
                    val again = saved.get<Boolean>(REPEAT_KEY) == true && (learning.on.value || learning.checkAgain())
                    val handed = RepeatHandOver.take(RepeatRole.Helper).takeIf { again }
                    repeat = RepeatDraft.from(handed?.repeat).copy(on = again)
                    val first = deals.preview(DealRole.Helper, handed?.let { repeats.asTerms(it.terms) } ?: DealTermsDto(), asksAge = false)
                    terms = (first as? NetworkResult.Success)?.data?.terms
                    filled = DealTermsDto(categories = terms?.categories, learned = terms?.learned)
                    refused = (first as? NetworkResult.Failure)?.error?.standing
                }
                if (terms == null) switches.refresh()
                _ui.update { ui ->
                    val typed = WorkTerms.fromJson(saved[TERMS])
                    ui.copy(
                        terms = typed ?: terms?.let { WorkTerms.from(it).starting(over || dealId == null).repeating(repeat) } ?: ui.terms,
                        repeats = clock != null,
                        untilShown = terms?.until,
                        loading = false,
                        failed = terms == null,
                        refused = refused,
                        warning = warning,
                    )
                }
                readBack.anew(readable())
            }
        }

        fun change(terms: WorkTerms) {
            said = said.without(MINIMUM to (terms.minimum != _ui.value.terms.minimum))
            saved[SAID] = ArrayList(said)
            _ui.update { it.copy(terms = terms, said = said, problems = emptyList(), warning = null, existing = null) }
            saved[TERMS] = terms.toJson()
            follow()
        }

        fun find() {
            val now = _ui.value
            if (now.busy) return
            // What was read is what is turned on, and nothing else.
            val read = now.reading.read?.takeIf { now.reading.settled && (it.cardId != null || it.asksOnlyAge) }
            if (read == null) {
                _ui.update { it.copy(tries = it.tries + 1, problems = it.reading.read?.found().orEmpty()) }
                return
            }
            _ui.update { it.copy(busy = true, warning = null, problems = emptyList(), existing = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val (terms, repeat) = ask(now)
                    when (val result = saver.turnOn(DealRole.Helper, read, terms, ruleId = dealId, revision = revision, repeat = repeat)) {
                        is DealSaved.Done -> {
                            saved.remove<String>(TERMS)
                            _ui.update { it.copy(busy = false, openDeal = result.dealId) }
                        }
                        is DealSaved.Problems -> _ui.update { it.copy(busy = false, problems = result.list) }
                        is DealSaved.Exists -> _ui.update { it.copy(busy = false, warning = result.words, existing = result.dealId) }
                        is DealSaved.Refused -> {
                            if (result.off) switches.refresh()
                            _ui.update { it.copy(busy = false, warning = result.words) }
                            // Changed on another device: what was typed was about the older search, and would write over the newer.
                            if (result.elsewhere) saved.remove<String>(TERMS)
                            // A card that has run out is no reason to be refused twice: the terms are read once more.
                            if (result.changed) {
                                if (dealId != null) {
                                    load(result.words)
                                } else {
                                    readBack.again()
                                }
                            }
                        }
                    }
                }
            }
        }

        companion object {
            const val DEAL_KEY = "dealId"

            /** It opens with "Repeat this" on. */
            const val REPEAT_KEY = "repeat"
            private const val TERMS = "work.terms"
            private const val SAID = "work.said"
            const val MINIMUM = "min_net_cents_per_hour"
        }
    }
