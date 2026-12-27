@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.work

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.ComparedBidDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.WouldOfferDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.HoldsRepository
import app.pantopus.android.data.deals.TalksRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.DealSaver
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.found
import app.pantopus.android.ui.screens.deals.handle.TermsProblem
import app.pantopus.android.ui.screens.deals.hold.HoursEnd
import app.pantopus.android.ui.screens.deals.hold.HoursSaid
import app.pantopus.android.ui.screens.deals.talk.TalkBeginner
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** The buttons a deal has here and in Taken care of (contract section 11). */
object DealControls {
    const val OPEN = "deal_open"
    const val EDIT = "deal_edit"
    const val PAUSE = "deal_pause"
    const val RESUME = "deal_resume"
    const val END = "deal_end"

    /** "See the discussions": opens its link. */
    const val TALK = "deal_talk"
    const val DELETE = "delete_rule"
}

/** What may be done here. On a kind of deal this build doesn't know, only what needs nothing from its terms. */
internal val DealPageResponse.offered: List<AICareControlDto>
    get() = if (isKnown) controls else controls.filter { it.kind in WITHOUT_TERMS }

private val WITHOUT_TERMS = setOf(DealControls.PAUSE, DealControls.END, DealControls.DELETE)

/** "Review and start again": what it would do, read back from the server before anything runs. */
data class ReviewAgainUi(
    val preview: DealPreviewResponse? = null,
    val failed: String? = null,
    val busy: Boolean = false,
    val problems: List<TermsProblem> = emptyList(),
)

data class DealUi(
    val page: DealPageResponse? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** It isn't theirs, was deleted, or the switch is off. */
    val gone: Boolean = false,
    /** Deleted here: the page closes. */
    val closed: Boolean = false,
    /** What became of taking the permission back, and of changing its hours, under it. */
    val permissionSaid: String? = null,
    val hoursEnd: HoursEnd? = null,
    /** The control that is being saved. */
    val working: String? = null,
    val said: String? = null,
    val review: ReviewAgainUi? = null,
    /** The bid whose question is being looked up. */
    val opening: String? = null,
    /** The discussion that was just begun: its page opens. */
    val openTalk: String? = null,
)

/**
 * A deal's own page (docs/product/deal-agent/02-pilot-contract.md, section 10): a helper's search with the jobs that fit, or
 * a poster's comparison. Pausing, stopping and starting again count only once the server has said so.
 */
@HiltViewModel
class DealViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        talks: TalksRepository,
        private val holds: HoldsRepository,
        private val switches: DealSwitches,
        private val socket: SocketManager,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val dealId: String = checkNotNull(saved[DEAL_KEY])
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(DealUi())
        val ui: StateFlow<DealUi> = _ui.asStateFlow()
        private var reading: Job? = null
        private val saver = DealSaver(deals)

        /** "Look at it": what Pantopus would have sent, for its owner to change and send. */
        internal val beginner =
            TalkBeginner(
                { _ui.value.page?.terms?.gigId.orEmpty() },
                talks,
                saved,
                viewModelScope,
                find = { bidId ->
                    when (val bids = bids()) {
                        is NetworkResult.Success -> NetworkResult.Success(bids.data.firstOrNull { it.id == bidId }?.talk?.id)
                        is NetworkResult.Failure -> bids
                    }
                },
                onOpen = { id -> _ui.update { it.copy(openTalk = id) } },
                onStale = { words ->
                    _ui.update { it.copy(said = words) }
                    load()
                },
            )

        private suspend fun bids(): NetworkResult<List<ComparedBidDto>> =
            when (val result = deals.compare(_ui.value.page?.terms?.gigId.orEmpty())) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.bids)
                is NetworkResult.Failure -> result
            }

        fun look(item: WouldOfferDto) {
            val form = item.form
            if (form != null) {
                beginner.offer(item.bidId, item.name, form, table = null)
                return
            }
            if (item.about.isEmpty() || _ui.value.opening != null) return
            // The names of what is asked are the task's own.
            _ui.update { it.copy(opening = item.bidId, said = null) }
            viewModelScope.launch {
                val bid = (bids() as? NetworkResult.Success)?.data?.firstOrNull { it.id == item.bidId }
                _ui.update { it.copy(opening = null) }
                val asks = bid?.propose?.canAsk.orEmpty().filter { it.id in item.about }
                if (bid == null || asks.isEmpty()) {
                    _ui.update { it.copy(said = DealWords.NOT_CHECKED) }
                } else {
                    beginner.ask(bid.id, item.name, bid.totalLine.substringBefore(" total"), asks)
                }
            }
        }

        /** The app was put away with one of these sheets open. */
        private fun writeOn(page: DealPageResponse) {
            val waiting = beginner.writer.waiting ?: return
            if (beginner.writer.ui.value.writing != null) return
            page.wouldOffer.firstOrNull { waiting.endsWith(it.bidId) }?.let(::look) ?: beginner.writer.close()
        }

        fun talkOpened() = _ui.update { it.copy(openTalk = null) }

        /** The page is in front, also after the hours' sheet over it. */
        fun shown() {
            _ui.update { it.copy(hoursEnd = HoursSaid.take()) }
            load()
        }

        private var following: Job? = null

        /** While it is open: whatever becomes of a booking that Pantopus tries is told by one event. */
        fun follow() {
            if (following?.isActive == true) return
            following =
                viewModelScope.launch {
                    socket.eventsOf(GIG_CHANGED).collect { json ->
                        val mine = _ui.value.page?.terms?.gigId
                        if (mine != null && json.optString("gigId") == mine && _ui.value.working == null) read()
                    }
                }
        }

        fun unfollow() {
            following?.cancel()
            following = null
        }

        /** What they allowed for this task is over at once; an answer that got lost is looked up. */
        fun takeBack() {
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = PERMISSION, permissionSaid = null, said = null, hoursEnd = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val answer = holds.takeBack(dealId)
                    val before = _ui.value.page
                    read()
                    val now = _ui.value.page
                    val error = (answer as? NetworkResult.Failure)?.error
                    val happened = error == null || (error.isUnheard && now !== before && now?.permission?.stands != true)
                    _ui.update { it.copy(working = null, permissionSaid = error?.takeUnless { happened }?.let(::wordsFor)) }
                }
            }
        }

        fun load() {
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading =
                viewModelScope.launch {
                    read()
                    // Opened by "Review and start again" on its row.
                    if (saved.get<Boolean>(REVIEW_KEY) == true) {
                        saved[REVIEW_KEY] = false
                        if (_ui.value.page?.offered.orEmpty().any { it.kind == DealControls.RESUME }) reviewAgain()
                    }
                }
        }

        private suspend fun read() {
            when (val result = deals.page(dealId)) {
                is NetworkResult.Success -> {
                    _ui.update { it.copy(page = result.data, loading = false, failed = false, gone = false) }
                    writeOn(result.data)
                }
                is NetworkResult.Failure -> {
                    val gone = result.error == NetworkError.NotFound
                    if (gone) switches.refresh()
                    _ui.update {
                        it.copy(
                            loading = false,
                            failed = !gone && it.page == null,
                            gone = gone,
                            page = if (gone) null else it.page,
                        )
                    }
                }
            }
        }

        fun run(control: AICareControlDto) {
            if (_ui.value.working != null) return
            _ui.update { it.copy(working = control.kind, said = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val result: NetworkResult<Any>? =
                        when (control.kind) {
                            DealControls.PAUSE -> deals.pause(dealId)
                            DealControls.END -> deals.end(dealId)
                            DealControls.DELETE -> deals.delete(dealId)
                            else -> null
                        }
                    val error = (result as? NetworkResult.Failure)?.error
                    val deleted = control.kind == DealControls.DELETE && (error == null || error == NetworkError.NotFound)
                    if (!deleted) read()
                    _ui.update { it.copy(working = null, closed = deleted, said = error?.takeUnless { deleted }?.let(::wordsFor)) }
                }
            }
        }

        private fun wordsFor(error: NetworkError): String = if (error.isUnheard) DealWords.UNHEARD else error.message

        // ---- review and start again ----

        fun reviewAgain() {
            val page = _ui.value.page?.takeIf { it.isKnown } ?: return
            _ui.update { it.copy(review = ReviewAgainUi(busy = true), said = null) }
            viewModelScope.launch {
                val role = if (page.isHelper) DealRole.Helper else DealRole.Poster
                // The pages' reader drops a null: what goes first was answered here with "nothing", and no preference stands in for that.
                val terms = if (page.isHelper) page.terms else page.terms.copy(preferTime = page.terms.preferTime ?: RawJson("null"))
                val result = deals.preview(role, terms, page.terms.gigId, page.id, page.revision)
                _ui.update { ui ->
                    if (ui.review == null) return@update ui
                    when (result) {
                        is NetworkResult.Success -> ui.copy(review = ReviewAgainUi(result.data, problems = result.data.found()))
                        is NetworkResult.Failure -> ui.copy(review = ReviewAgainUi(failed = wordsFor(result.error)))
                    }
                }
                // Another device changed it: the page under the sheet reads it again.
                if ((result as? NetworkResult.Failure)?.error?.dealCode == "DEAL_CHANGED") read()
            }
        }

        fun startAgain() {
            val review = _ui.value.review ?: return
            val card = review.preview?.cardId ?: return
            if (review.busy) return
            _ui.update { it.copy(review = review.copy(busy = true, failed = null)) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val result = saver.turnOn(card)) {
                        is DealSaved.Done -> {
                            read()
                            _ui.update { it.copy(review = null) }
                        }
                        is DealSaved.Refused -> {
                            if (result.changed) read()
                            _ui.update {
                                it.copy(
                                    review =
                                        review.copy(
                                            busy = false,
                                            failed = result.words,
                                            preview =
                                                review.preview.takeUnless {
                                                        _ ->
                                                    result.changed
                                                },
                                        ),
                                )
                            }
                        }
                        else -> _ui.update { it.copy(review = review.copy(busy = false)) }
                    }
                }
            }
        }

        fun closeReview() = _ui.update { it.copy(review = null) }

        companion object {
            private const val PERMISSION = "permission"
            private const val GIG_CHANGED = "gig:status-change"
            const val DEAL_KEY = "dealId"
            const val REVIEW_KEY = "review"
        }
    }
