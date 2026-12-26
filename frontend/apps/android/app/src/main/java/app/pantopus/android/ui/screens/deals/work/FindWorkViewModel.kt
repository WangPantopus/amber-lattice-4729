@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.work

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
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
    val tried: Boolean = false,
) {
    val negotiates: Boolean get() = canNegotiate && terms.negotiates

    /** The permission is read before it is given: the button waits until it is about exactly what is on the screen. */
    val canFind: Boolean get() = !busy && reading.settled && reading.read != null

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
        get() = reading.read?.takeIf { reading.settled }?.found().orEmpty().firstOrNull { it.field == "auto" }?.line

    val until: String? get() = terms.until ?: untilShown

    private companion object {
        const val RADIUS = "radius_miles"
    }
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

        private val said: List<String>? = saved.get<ArrayList<String>>(SAID)

        /** The search there is, as it was read: an edit changes only what the page shows. */
        private var read: DealTermsDto? = null
        private val saver = DealSaver(deals)
        private val readBack =
            ReadBack<DealTermsDto, DealPreviewResponse>(viewModelScope, { it.level to it.auto }) {
                deals.preview(DealRole.Helper, it, ruleId = dealId, revision = revision, asksAge = false, said = said)
            }

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(FindWorkUi(dealId = dealId))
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
                    val terms = _ui.value.takeIf { it.negotiates }?.terms ?: return@collect
                    val filled = terms.withFirst(now)
                    if (filled != terms) change(filled)
                }
            }
            viewModelScope.launch { online.collect { if (it) readBack.afterOffline() } }
        }

        /** The permission is read again a moment after every change. */
        private fun follow() = readBack.follow(_ui.value.takeIf { !it.loading && !it.failed }?.let(::dto))

        private fun dto(now: FindWorkUi) = now.terms.toDto(read ?: DealTermsDto(), withLevel = now.canNegotiate)

        fun readAgain() = readBack.again()

        fun load(warning: String? = null) {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch {
                val terms: DealTermsDto?
                var refused: String? = null
                var over = false
                if (dealId != null) {
                    val page = (deals.page(dealId) as? NetworkResult.Success)?.data?.takeIf { it.role == DealPageResponse.ROLE_HELPER }
                    revision = page?.revision
                    over = page?.state == DealPageResponse.OVER
                    read = page?.terms
                    terms = page?.terms
                } else {
                    // Empty terms: the server's own first ones, with "Choose at least one kind of job" which isn't said yet.
                    val first = deals.preview(DealRole.Helper, DealTermsDto(), asksAge = false)
                    terms = (first as? NetworkResult.Success)?.data?.terms
                    refused = (first as? NetworkResult.Failure)?.error?.standing
                }
                if (terms == null) switches.refresh()
                _ui.update { ui ->
                    val typed = WorkTerms.fromJson(saved[TERMS])
                    ui.copy(
                        terms = typed ?: terms?.let { WorkTerms.from(it).starting(over || dealId == null) } ?: ui.terms,
                        untilShown = terms?.until,
                        loading = false,
                        failed = terms == null,
                        refused = refused,
                        warning = warning,
                    )
                }
                readBack.anew(_ui.value.takeIf { !it.failed }?.let(::dto))
            }
        }

        fun change(terms: WorkTerms) {
            _ui.update { it.copy(terms = terms, problems = emptyList(), warning = null, existing = null) }
            saved[TERMS] = terms.toJson()
            follow()
        }

        fun find() {
            val now = _ui.value
            if (now.busy) return
            // What was read is what is turned on, and nothing else.
            val read = now.reading.read?.takeIf { now.reading.settled && (it.cardId != null || it.asksOnlyAge) }
            if (read == null) {
                _ui.update { it.copy(tried = true, problems = it.reading.read?.found().orEmpty()) }
                return
            }
            _ui.update { it.copy(busy = true, warning = null, problems = emptyList(), existing = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val terms = dto(now)
                    when (val result = saver.turnOn(DealRole.Helper, read, terms, ruleId = dealId, revision = revision)) {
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
            private const val TERMS = "work.terms"
            private const val SAID = "work.said"
        }
    }
