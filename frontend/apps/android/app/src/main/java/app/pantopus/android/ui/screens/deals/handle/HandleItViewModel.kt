@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handle

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealLevelThenDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.SuggestionActionDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.AskedInChat
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.DealSaver
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.asksOnlyAge
import app.pantopus.android.ui.screens.deals.bid.zone
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.isFull
import app.pantopus.android.ui.screens.deals.learning.SuggestionHere
import app.pantopus.android.ui.screens.deals.learning.UsedHere
import app.pantopus.android.ui.screens.deals.learning.answeredWords
import app.pantopus.android.ui.screens.deals.learning.has
import app.pantopus.android.ui.screens.deals.learning.learningIsOn
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class HandleItTaskUi(
    val sheet: HandleItUi? = null,
    val failed: Boolean = false,
    /** Refused with a reason that a second try doesn't change: "Pantopus can handle 5 at a time. Stop one first." */
    val refused: String? = null,
    /** Five run already: the way to them helps, not another try. */
    val full: Boolean = false,
    val loading: Boolean = true,
    /** Saved, or nothing to do here any more. */
    val done: Boolean = false,
    /** Saved, and the level has a page of its own that comes next: the instruction's id. */
    val next: String? = null,
    /** The kind of work it is, for "Repeat this". */
    val category: String? = null,
)

/** "Let Pantopus handle it" for a task that is posted: its instructions as they run now, or the server's first ones. */
@HiltViewModel
class HandleItViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        private val gigs: GigsRepository,
        private val switches: DealSwitches,
        private val learning: LearningSwitch,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private var gigId: String = checkNotNull(saved[GIG_KEY])
        private var ruleId: String? = null
        private var revision: Int? = null

        init {
            // "Adjust preferences" on a card of the assistant's: everything it had is kept, and what nobody said stays the server's.
            AskedInChat.work(AskedInChat.handleIt(gigId))?.let { asked ->
                val terms = HandleItTerms.from(asked.terms)
                saved[TYPED] = (if (asked.keepsUntil || HandleItTerms.UNTIL in asked.said) terms else terms.copy(until = null)).toWords()
                saved[SAID] = ArrayList(asked.said)
            }
        }

        private var said: List<String> = saved.get<ArrayList<String>>(SAID).orEmpty()

        /** The instructions there are, as they were read: an edit changes only what the sheet shows. */
        private var read: DealTermsDto? = null
        private val saver = DealSaver(deals)
        private val readBack =
            ReadBack<DealTermsDto, DealPreviewResponse>(
                viewModelScope,
                { it.level to it.auto },
            ) { deals.preview(DealRole.Poster, it, gigId, ruleId, revision, asksAge = false, said = said.ifEmpty { null }) }

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(HandleItTaskUi())
        val ui: StateFlow<HandleItTaskUi> = _ui.asStateFlow()

        init {
            load(warning = null)
            viewModelScope.launch {
                readBack.reading.collect { now ->
                    _ui.update { it.copy(sheet = it.sheet?.copy(reading = now)) }
                    val terms = _ui.value.sheet?.takeIf { it.negotiates }?.terms ?: return@collect
                    val filled = terms.copy(negotiate = terms.negotiate.withFirst(now))
                    if (filled != terms) change(filled)
                }
            }
            viewModelScope.launch { online.collect { if (it) readBack.afterOffline() } }
        }

        /** The permission is read again a moment after every change. */
        private fun follow(sheet: HandleItUi?) = readBack.follow(sheet?.let(::dto))

        private fun dto(sheet: HandleItUi) =
            sheet.terms.toDto(
                sheet.asked,
                read ?: DealTermsDto(),
                withLevel = sheet.levels.any { it.id != DealLevelDto.ASSIST && it.offered },
                bids = !sheet.offers,
            )

        fun readAgain() = readBack.again()

        fun load(warning: String? = null) {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch {
                // Empty terms: the server fills in its own, and says when there are instructions for this task already.
                val first = deals.preview(DealRole.Poster, DealTermsDto(), gigId, asksAge = false)
                val opening = (first as? NetworkResult.Success)?.data
                val gig = (gigs.detail(gigId) as? NetworkResult.Success)?.data?.gig
                val before = opening?.ruleId?.let { deals.page(it) }
                val running = (before as? NetworkResult.Success)?.data
                // Instructions that are there and can't be read are never written over with the first ones; emptied ones are gone.
                val unread = (before as? NetworkResult.Failure)?.error?.let { it.code != NOT_FOUND } == true
                if (opening == null || gig == null || unread) {
                    val error = (first as? NetworkResult.Failure)?.error
                    if (error?.code == NOT_FOUND) switches.refresh()
                    // With the sheet still there it says why, and it can be closed: a busy one can't.
                    if (warning != null && _ui.value.sheet != null) {
                        still { it.copy(warning = warning) }
                        _ui.update { it.copy(loading = false) }
                        readBack.again()
                    } else {
                        _ui.update { it.copy(loading = false, failed = true, refused = error?.standing, full = error?.isFull == true) }
                    }
                    return@launch
                }
                ruleId = running?.id
                revision = running?.revision
                read = running?.terms
                val short =
                    gig.category?.let {
                        (
                            deals.requirements(
                                it,
                            ) as? NetworkResult.Success
                        )?.data?.items
                    }.orEmpty().associateBy { it.key }
                val asked =
                    gig.requirements.orEmpty().filter { it.isForHelper }.map { row ->
                        MustRow(row.key, row.label, short[row.key]?.short, short[row.key]?.core == true, supply = row.kind == "supply")
                    }
                // A way that isn't offered may be the switch, gone off since the phone last read it: then there is only the first
                // way, as before. A reason that lies in the task stays, in gray.
                if (opening.levels.any { !it.offered }) switches.checkAgain(DealSwitches.Need.Deals)
                val levels = opening.levels.takeIf { switches.talksOn.value }.orEmpty()
                val terms = HandleItTerms.fromWords(saved.get<ArrayList<String>>(TYPED)) ?: startingFrom(running, opening.terms)
                _ui.update {
                    HandleItTaskUi(
                        sheet =
                            HandleItUi(
                                terms = terms,
                                asked = asked,
                                untilShown = opening.terms.until,
                                zone = gig.zone,
                                about = aboutTask(gig.title, gig.timeWindowStart.zoned(gig.zone), gig.timeWindowEnd.zoned(gig.zone)),
                                offers = gig.priceStyle == GigPriceStyle.SET_PRICE,
                                posted = true,
                                editing = running != null && running.state != DealPageResponse.OVER,
                                problems = opening.problems.filter { one -> one.field == null }.map { one -> TermsProblem(null, one.line) },
                                warning = warning,
                                levels = levels,
                                prefers = learning.on.value,
                                said = said,
                                learnedTime = running?.terms?.takeIf { it.learned.has("prefer_time") }?.preferTime.word(),
                            ),
                        loading = false,
                        category = gig.category,
                    )
                }
                readBack.anew(_ui.value.sheet?.let(::dto))
            }
        }

        /** A page that was opened from here may have changed what this rests on. What was typed stays, and says when it can't. */
        fun returned() = if (ruleId != null && saved.get<ArrayList<String>>(TYPED) == null) load() else readAgain()

        /** What is saved now, in place of what was typed over an older one. */
        fun reload() {
            saved.remove<ArrayList<String>>(TYPED)
            load()
        }

        /** What runs now; what is over is started again with the same instructions, but not with the time that has passed. */
        private fun startingFrom(
            running: DealPageResponse?,
            first: DealTermsDto,
        ): HandleItTerms {
            // What runs has its answer already, also when that is none.
            val terms = HandleItTerms.from(running?.terms ?: first).copy(preferSaid = running != null)
            if (running != null && running.state != DealPageResponse.OVER) return terms
            // One yes by itself was for the instruction that is over: a new one asks for it anew.
            val level = terms.negotiate.level.takeIf { it != DealLevelDto.HANDLE } ?: running?.terms?.level ?: DealLevelDto.ASSIST
            return terms.copy(until = null, negotiate = terms.negotiate.at(level))
        }

        fun change(terms: HandleItTerms) {
            _ui.value.sheet?.let { said = terms.still(said, it.terms) }
            saved[SAID] = ArrayList(said)
            _ui.update { ui -> ui.copy(sheet = ui.sheet?.copy(terms = terms, said = said, problems = emptyList(), warning = null)) }
            saved[TYPED] = terms.toWords()
            follow(_ui.value.sheet)
        }

        fun use() {
            val sheet = _ui.value.sheet ?: return
            if (sheet.busy) return
            val now = sheet.reading.read?.takeIf { sheet.reading.settled && (it.cardId != null || it.asksOnlyAge) }
            if (sheet.wrong.isNotEmpty() || now == null) {
                _ui.update { it.copy(sheet = sheet.copy(tries = sheet.tries + 1)) }
                return
            }
            _ui.update { it.copy(sheet = sheet.copy(busy = true, warning = null, problems = emptyList())) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val terms = dto(sheet)
                    // What was read is what is turned on, and nothing else.
                    when (val result = saver.turnOn(DealRole.Poster, now, terms, gigId, ruleId, revision)) {
                        is DealSaved.Done -> {
                            val level = sheet.levels.firstOrNull { it.id == sheet.level }
                            val asksNext = level?.then?.kind == DealLevelThenDto.HOLD_PERMISSION
                            _ui.update { it.copy(done = true, next = result.dealId.takeIf { asksNext }) }
                        }
                        is DealSaved.Problems -> still { it.copy(problems = result.list) }
                        is DealSaved.Exists -> still { it.copy(warning = result.words) }
                        is DealSaved.Refused -> {
                            if (result.off) switches.refresh()
                            // Changed on another device: what was typed was about the older ones, and would write over the newer.
                            if (result.elsewhere) saved.remove<ArrayList<String>>(TYPED)
                            if (result.changed) load(result.words) else still { it.copy(warning = result.words) }
                        }
                    }
                }
            }
        }

        private fun still(edit: (HandleItUi) -> HandleItUi) =
            _ui.update { ui ->
                ui.copy(
                    sheet = ui.sheet?.let { edit(it.copy(busy = false)) },
                )
            }

        companion object {
            const val GIG_KEY = "gigId"
            private const val NOT_FOUND = 404
            private const val TYPED = "handle.typed"
            private const val SAID = "handle.said"
        }
    }

/** What a preference decides here (68), and a suggestion about the time of day (67B). */
@Composable
internal fun TimeOfDayLearning(
    read: DealPreviewResponse?,
    onPreference: ((memoryId: String) -> Unit)?,
    onTime: (String) -> Unit,
    onAgain: () -> Unit,
) {
    UsedHere(read?.uses.orEmpty(), "prefer_time", onPreference)
    // What became of it stays in its place while the terms are read again without it.
    var answered by remember { mutableStateOf<String?>(null) }
    SuggestionHere(
        read?.suggestion,
        answered,
        onAnswered = { suggestion, answer ->
            answered = answeredWords(answer)
            if (answer == SuggestionActionDto.ONCE) onTime(suggestion.id.substringAfterLast(':')) else onAgain()
        },
        onStale = onAgain,
    )
}

/** All that was learned for a task that is posted, and "Repeat this" for the next ones (69). */
@Composable
private fun HandleItLearning(
    sheet: HandleItUi,
    category: String?,
    viewModel: HandleItViewModel,
    onPreference: (memoryId: String) -> Unit,
    onRepeat: (terms: DealFields, repeat: DealFields) -> Unit,
) {
    TimeOfDayLearning(
        sheet.reading.read,
        rememberPreferenceTrip(onPreference, viewModel::returned),
        onTime = { viewModel.change(sheet.terms.copy(preferTime = it, preferSaid = true)) },
        onAgain = viewModel::readAgain,
    )
    if (sheet.editing) return
    DealCard(
        "Repeat this",
        "Use these for each new task you post. You still pick and pay each time.",
        Modifier.testTag("handleIt.repeat"),
        onClick = {
            onRepeat(
                DealFields(mapOf("limit_cents" to sheet.terms.limitCents, "priority" to sheet.terms.priority.wire)),
                DealFields(mapOf("categories" to listOfNotNull(category))),
            )
        },
    )
}

private const val FULL = "full"

/** The sheet over whatever it was opened from. */
@Composable
fun HandleItTaskSheet(
    onClose: () -> Unit,
    onTakenCareOf: () -> Unit,
    /** One remembered preference. */
    onPreference: (memoryId: String) -> Unit,
    /** The form of something that repeats, filled in with these. */
    onRepeat: (terms: DealFields, repeat: DealFields) -> Unit,
    /** What Pantopus may do beyond the level is allowed on a page of its own, after this one. */
    onPermission: (dealId: String) -> Unit,
    viewModel: HandleItViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.done) {
        if (ui.done) {
            onClose()
            ui.next?.let(onPermission)
        }
    }
    val sheet = ui.sheet
    if (sheet != null) {
        HandleItSheet(
            sheet.copy(online = online),
            viewModel::change,
            viewModel::use,
            onManual = onClose,
            onClose = onClose,
            onAgain = viewModel::readAgain,
            onTakenCareOf = onTakenCareOf,
            onReload = viewModel::reload,
            learning =
                if (learningIsOn()) {
                    { HandleItLearning(sheet, ui.category, viewModel, onPreference, onRepeat) }
                } else {
                    null
                },
        )
    } else {
        // Its place while it is read, with the way back when it can't be.
        DecisionSheet(
            ui =
                DecisionUi(
                    icon = PantopusIcon.Sparkles,
                    tone = CareTone.Sky,
                    title = DealWords.HANDLE_IT,
                    subtitle = "One moment…".takeIf { ui.loading },
                    warning = DecisionFact(PantopusIcon.AlertCircle, ui.refused ?: DealWords.COULDNT_LOAD).takeIf { ui.failed },
                    primary =
                        when {
                            !ui.failed -> null
                            ui.full -> DecisionButton("See what runs now", FULL)
                            ui.refused != null -> null
                            else -> DecisionButton(DealWords.TRY_AGAIN, "again", busy = ui.loading, enabled = !ui.loading)
                        },
                    quiet = listOf(DecisionButton("Not now", "close")),
                ),
            onButton = {
                when (it.key) {
                    "again" -> viewModel.load()
                    FULL -> onTakenCareOf()
                    else -> onClose()
                }
            },
            onClose = onClose,
        )
    }
}
