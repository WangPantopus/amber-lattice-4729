@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.ItemRule
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.ReadingOf
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip
import app.pantopus.android.ui.screens.deals.permission
import app.pantopus.android.ui.screens.deals.without
import app.pantopus.android.ui.screens.settings.rules.CarePage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** Instructions that couldn't be turned on with the listing: its page opens with them. Handed over here, never in an address. */
object SellHandOver {
    internal class Handed(val draft: SellDraft, val said: List<String>)

    private var waiting: Pair<String, Handed>? = null

    fun give(
        listingId: String,
        draft: SellDraft,
        /** The fields that their words in the chat filled in. */
        said: List<String> = emptyList(),
    ) {
        waiting = listingId to Handed(draft, said)
    }

    internal fun take(listingId: String): Handed? = waiting?.takeIf { it.first == listingId }?.also { waiting = null }?.second
}

data class SellUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Refused with a reason that a second try doesn't change: "Pantopus can handle 5 at a time. Stop one first." */
    val refused: String? = null,
    val form: SellForm = SellForm(),
    /** The instructions that run now are changed. */
    val changes: Boolean = false,
    val working: Boolean = false,
    val warning: String? = null,
    /** On, as the server said: the page closes and says this. */
    val done: String? = null,
) {
    override fun toString(): String = "SellUi"
}

/** "Sell with Pantopus" for an item that is posted: read back as it stands on the screen, then turned on exactly as it was read. */
@HiltViewModel
class SellViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val deals: DealsRepository,
        private val listings: ListingsRepository,
        private val goods: GoodsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val thing = saved.thing()
        private var rule: ItemRule? = null
        private var offered: Set<String> = SellDraft.LEVELS
        private val readBack = ReadBack<SellDraft, ItemPreviewResponse>(viewModelScope, { it.level }) { read(it) }

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(SellUi())
        val ui: StateFlow<SellUi> = _ui.asStateFlow()

        init {
            load()
            viewModelScope.launch { online.collect { if (it) readBack.afterOffline() } }
            viewModelScope.launch {
                readBack.reading.collect { now ->
                    _ui.update { it.copy(form = it.form.copy(reading = now)) }
                    fillFirst(now)
                }
            }
            viewModelScope.launch {
                val photo =
                    if (thing.isPrivate) {
                        (goods.item(thing.id) as? NetworkResult.Success)?.data?.scope?.itemSpecs?.photos?.firstOrNull()?.url
                    } else {
                        (listings.detail(thing.id) as? NetworkResult.Success)?.data?.listing?.mediaUrls?.firstOrNull()
                    }
                _ui.update { it.copy(form = it.form.copy(photo = photo)) }
            }
        }

        /** The typical price as the first offer, where the server has one and they haven't typed theirs. */
        private fun fillFirst(now: ReadingOf<ItemPreviewResponse>) {
            val draft = _ui.value.form.draft
            val filled = draft.withFirst(now)
            if (filled != draft) change(filled)
        }

        private suspend fun read(draft: SellDraft): NetworkResult<ItemPreviewResponse> =
            items.previewSell(thing, draft.terms(offered), rule)

        fun load() {
            _ui.update { it.copy(loading = true, failed = false, refused = null) }
            viewModelScope.launch {
                val first = items.previewSell(thing, SellDraft.NOTHING, null)
                val opening = (first as? NetworkResult.Success)?.data
                val before = opening?.ruleId?.let { items.goal(it) }
                val there = (before as? NetworkResult.Success)?.data?.takeIf { !it.isBuyer }
                // What was stopped or has ended is started again with its own terms, but not with its own end.
                val own = there?.takeIf { !it.isOver }
                val error = (first as? NetworkResult.Failure)?.error
                // Instructions that run and can't be read aren't "none": a new set would write over them.
                val lost = opening == null || (before as? NetworkResult.Failure)?.error?.let { it != NetworkError.NotFound } == true
                if (error == NetworkError.NotFound) switches.refresh()
                if (lost) {
                    _ui.update { it.copy(loading = false, failed = true, refused = error?.standing) }
                    return@launch
                }
                rule = own?.let { ItemRule(it.id, it.revision) }
                offered = opening.offeredLevels
                val typed = SellDraft.fromJson(saved[DRAFT])
                val handed = if (typed == null) SellHandOver.take(thing.id) else null
                handed?.let { saved[SAID] = ArrayList(it.said) }
                val draft =
                    typed
                        ?: handed?.draft
                        ?: there?.let { SellDraft.from(it.terms, saved = !it.isOver).copy(loadingSaid = true) }
                        ?: opening?.let { SellDraft.from(it.terms, saved = false) }
                        ?: SellDraft()
                _ui.update {
                    it.copy(
                        loading = false,
                        changes = own != null,
                        form =
                            it.form.copy(
                                title = opening.title,
                                draft = draft,
                                isPrivate = thing.isPrivate,
                                said = saved.get<ArrayList<String>>(SAID).orEmpty(),
                            ),
                    )
                }
                readBack.anew(draft.takeIf { it.isReadable })
            }
        }

        private fun follow(draft: SellDraft) = readBack.follow(draft.takeIf { it.isReadable })

        fun change(draft: SellDraft) {
            saved[DRAFT] = draft.toJson()
            val before = _ui.value.form
            val said = before.said.without(SellForm.MIN to (draft.min != before.draft.min), SellForm.BY to (draft.by != before.draft.by))
            saved[SAID] = ArrayList(said)
            _ui.update { it.copy(form = it.form.copy(draft = draft, said = said), warning = null) }
            follow(draft)
        }

        fun readAgain() = readBack.again()

        /** A page that was opened from here may have changed what this rests on. What was typed stays, and says when it can't. */
        fun returned() = if (rule != null && saved.get<String>(DRAFT) == null) load() else readAgain()

        /** What is saved now, in place of what was typed over an older one. */
        fun reload() {
            saved.remove<String>(DRAFT)
            load()
        }

        /** What was read is what is turned on, and nothing else. */
        fun turnOn() {
            val now = _ui.value
            val read = now.form.read
            if (now.working) return
            if (!now.form.isReady || read == null) {
                _ui.update { it.copy(form = it.form.copy(tries = it.form.tries + 1)) }
                return
            }
            _ui.update { it.copy(working = true, warning = null) }
            viewModelScope.launch { withContext(NonCancellable) { save(now.form.draft, read) } }
        }

        private suspend fun save(
            draft: SellDraft,
            read: ItemPreviewResponse,
        ) {
            // An older reading's card may have run out: read once more, and only the same permission counts.
            val fresh = if (read.isFresh) read else (read(draft) as? NetworkResult.Success)?.data
            val card = fresh?.cardId
            if (card == null || fresh.permission != read.permission || fresh.endsLine != read.endsLine) {
                readBack.again()
                _ui.update { it.copy(working = false, warning = if (fresh == null) DealWords.NOT_CHECKED else CHANGED) }
                return
            }
            when (val answer = deals.save(card)) {
                is NetworkResult.Success -> {
                    saved.remove<String>(DRAFT)
                    _ui.update { it.copy(working = false, done = listOfNotNull("On.", fresh.endsLine).joinToString(" ")) }
                }
                is NetworkResult.Failure -> {
                    _ui.update { it.copy(working = false, warning = answer.error.standing ?: DealWords.UNHEARD) }
                    if (answer.error.dealCode == ELSEWHERE) {
                        // It was changed on another device: what was typed was about the older one.
                        saved.remove<String>(DRAFT)
                        load()
                    } else {
                        readBack.again()
                    }
                }
            }
        }

        companion object {
            private const val DRAFT = "sell.draft"
            private const val SAID = "sell.said"
            private const val ELSEWHERE = "DEAL_CHANGED"
            private const val CHANGED = "What I may do has changed. Read it once more."
        }
    }

/** The seller's instructions for an item (04A, 35A). */
@Composable
fun SellScreen(
    onBack: () -> Unit,
    onDone: (said: String) -> Unit,
    onTakenCareOf: () -> Unit,
    /** One remembered preference. */
    onPreference: (memoryId: String) -> Unit,
    viewModel: SellViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.done) { ui.done?.let(onDone) }
    CarePage(
        title = "Sell with Pantopus",
        onBack = onBack,
        modifier = Modifier.testTag("sell.page"),
    ) {
        when {
            ui.refused != null ->
                DealCard(
                    ui.refused.orEmpty(),
                    "See what runs now in Taken care of.",
                    Modifier.testTag("sell.refused"),
                    onClick = onTakenCareOf,
                )
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 5)
            else -> {
                val toPreference = rememberPreferenceTrip(onPreference, viewModel::returned)
                SellFields(
                    ui.form,
                    starts = if (ui.changes) "I’ll use the new instructions from now on." else "I’ll start now.",
                    onChange = viewModel::change,
                    onReadAgain = viewModel::readAgain,
                    learning = { SellLearning(ui.form, toPreference, viewModel::change, viewModel::readAgain) },
                    onReload = viewModel::reload,
                )
                ui.warning?.let { DealSaid(it, Modifier.testTag("sell.warning")) }
                DealButtons(
                    DealAction(
                        "Use these instructions",
                        viewModel::turnOn,
                        enabled = online && ui.form.reading.settled && ui.form.draft.isReadable,
                        busy = ui.working,
                        tag = "sell.yes",
                    ),
                    quiet = DealAction(if (ui.changes) "Leave it as it is" else "Not now", onBack, tag = "sell.no"),
                    why = if (online) ui.form.missing else DealWords.OFFLINE,
                )
            }
        }
    }
}
