@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.deals.bid

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.BidPreviewBody
import app.pantopus.android.data.api.models.deals.BidPreviewResponse
import app.pantopus.android.data.api.models.deals.BidTripDto
import app.pantopus.android.data.api.models.deals.ExtraOfferDto
import app.pantopus.android.data.api.models.deals.GigRequirementDto
import app.pantopus.android.data.api.models.deals.RequirementOfferDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigMyBidResponse
import app.pantopus.android.data.api.models.gigs.PlaceBidBody
import app.pantopus.android.data.api.models.gigs.ViewerBidStatus
import app.pantopus.android.data.api.models.offers.BidDto
import app.pantopus.android.data.api.models.offers.UpdateBidBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.BidDraftStore
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.gigs.GigViewerBidRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.offers.OffersRepository
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.gigs.offerWord
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import javax.inject.Inject
import kotlin.math.abs

data class BidFormUi(
    val gig: GigDto? = null,
    val purpose: BidPurpose = BidPurpose.Bid,
    /** Their bid that is out already: it is changed, not sent a second time. */
    val mine: BidDto? = null,
    val extras: List<ExtraOfferDto> = emptyList(),
    /** The category's own rows: what the poster sees when one is left out. */
    val offers: List<RequirementOfferDto> = emptyList(),
    val form: BidForm = BidForm(),
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** The task can't be bid on any more, or was never theirs to: why. */
    val closed: String? = null,
    /** The task's list changed under the form, or after the bid: said over the rows. */
    val changed: Boolean = false,
    /** "Review your bid" (02A) is on show. */
    val reviewing: Boolean = false,
    val preview: BidPreviewResponse? = null,
    val previewing: Boolean = false,
    val previewFailed: Boolean = false,
    val sending: Boolean = false,
    val problem: String? = null,
    /** They have to set up how they get paid first. */
    val payoutsFirst: Boolean = false,
    /** "Bid submitted.", once the server said so, or that a draft was saved: the page closes. */
    val sent: String? = null,
) {
    /** What the helper is asked for; what the poster has themself isn't. */
    val asked: List<GigRequirementDto> get() = gig?.requirements.orEmpty().filter { it.isForHelper }

    fun excludedLine(row: GigRequirementDto): String =
        offers.firstOrNull { it.key == row.key }?.excludedLine ?: "The poster sees that it’s not included."

    /** What the task's page says once it is out, as after the older sheet. */
    val doneLine: String
        get() {
            val word = offerWord(gig?.priceStyle, category = gig?.category)
            val done =
                if (mine != null) {
                    "updated"
                } else if (word == "bid") {
                    "submitted"
                } else {
                    "sent"
                }
            return "${word.replaceFirstChar { it.uppercase() }} $done."
        }

    val price: Double? get() = if (purpose == BidPurpose.Yes) gig?.price else form.amountValue

    /** Another price has to be above the posted one, and say why. */
    val tooLow: Boolean get() = purpose == BidPurpose.Suggest && form.amountValue?.let { it <= (gig?.price ?: 0.0) } == true

    val canReview: Boolean
        get() {
            val saysWhy = purpose != BidPurpose.Suggest || form.note.isNotBlank()
            return price != null && !tooLow && saysWhy && (form.startsAt == null) == (form.endsAt == null)
        }
}

/**
 * "Send a bid" and "Review your bid" (docs/product/deal-agent/02-pilot-contract.md, sections 4 and 5): the helper's price and
 * time, an answer for each thing the task asks for, paid extras and a note, then what they would take home. The trip numbers
 * and the estimate are theirs alone: they go nowhere but the preview's own request, and never into a log.
 */
@HiltViewModel
class BidFormViewModel
    @Inject
    constructor(
        private val gigs: GigsRepository,
        private val myBids: GigViewerBidRepository,
        private val offers: OffersRepository,
        private val deals: DealsRepository,
        private val drafts: BidDraftStore,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val gigId: String = checkNotNull(saved[GIG_KEY])

        /** The task as it was shown when this form opened. A task that changed under it doesn't change what they read. */
        private val readKey: String? = saved[READ_KEY]
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(BidFormUi(reviewing = saved[REVIEWING] ?: false))
        val ui: StateFlow<BidFormUi> = _ui.asStateFlow()

        private var previewJob: Job? = null

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch { read(keep = false) }
        }

        /** Why the form is read again: the task asks for something else now, or only to see how it stands. */
        private enum class Why { Opening, TaskChanged, Refused }

        /** The task and their own bid on it. [keep]: what is typed here stays, for the rows that are still asked for. */
        private suspend fun read(
            keep: Boolean,
            why: Why = Why.Opening,
        ) {
            val task = gigs.detail(gigId)
            val gig = (task as? NetworkResult.Success)?.data?.gig
            // A bid that can't be read isn't "none yet": sending would make a second one.
            val answer = (myBids.myBid(gigId) as? NetworkResult.Success)?.data
            if (gig == null || answer == null) {
                _ui.update { it.copy(loading = false, failed = !keep) }
                return
            }
            val mine = answer.bid?.takeIf { it.status?.lowercase() in ViewerBidStatus.MUTABLE }
            val purpose = BidPurpose.of(saved[PURPOSE_KEY], gig)
            val list = gig.category?.let { (deals.requirements(it) as? NetworkResult.Success)?.data }
            val known = gig.requirements.orEmpty().map { it.key }.toSet()
            _ui.update { now ->
                val kept = if (keep) now.form else BidForm.fromJson(saved[FORM]) ?: draftFor(mine)
                val typed = kept ?: opening(mine, purpose)
                now.copy(
                    gig = gig,
                    purpose = purpose,
                    mine = mine,
                    extras = list?.extras.orEmpty(),
                    offers = list?.items.orEmpty(),
                    form =
                        typed.copy(
                            answers = typed.answers.filterKeys { it in known },
                            // Another kind of work has other extras; one it doesn't have would refuse the whole bid.
                            extras =
                                if (list == null) {
                                    typed.extras
                                } else {
                                    typed.extras.filterKeys {
                                            key ->
                                        list.extras.any { it.key == key }
                                    }
                                },
                        ),
                    loading = false,
                    failed = false,
                    closed = closedBecause(gig, answer, mine),
                    changed = why == Why.TaskChanged || mine?.scopeOutdated == true || (now.changed && keep),
                )
            }
            keepForm()
            if (_ui.value.reviewing) preview()
        }

        /** What was put aside, while their bid is still the one it was written over: a newer one is never hidden by it. */
        private fun draftFor(mine: BidDto?): BidForm? {
            val text = drafts.read(gigId) ?: return null
            val over = runCatching { JSONObject(text).optString(OVER) }.getOrDefault("")
            if (over == mine?.updatedAt.orEmpty()) return BidForm.fromJson(text)
            drafts.remove(gigId)
            return null
        }

        private fun opening(
            mine: BidDto?,
            purpose: BidPurpose,
        ): BidForm {
            val form = mine?.let(BidForm::from) ?: BidForm()
            // A yes to the posted price has no reason with it; the price they suggested, and why, can be sent once more.
            val same = purpose == BidPurpose.Bid || (purpose == BidPurpose.Suggest && mine?.isSuggestedPrice == true)
            return if (same) form else form.copy(amount = "", note = "")
        }

        private fun closedBecause(
            gig: GigDto,
            answer: GigMyBidResponse,
            mine: BidDto?,
        ): String? =
            when {
                gig.status?.lowercase() != "open" -> "This task isn’t open any more."
                // The suggestion that is out already can be confirmed or changed; a second one can't be made.
                saved.get<String>(PURPOSE_KEY) == BidPurpose.Suggest.wire &&
                    answer.priceSuggested == true &&
                    mine?.isSuggestedPrice != true ->
                    "You’ve suggested another price already. That works once."
                else -> null
            }

        // ---- the form ----

        fun change(edit: (BidForm) -> BidForm) {
            _ui.update { it.copy(form = edit(it.form), problem = null) }
            keepForm()
        }

        private fun keepForm() {
            saved[FORM] = _ui.value.form.toJson()
        }

        fun setAmount(typed: String) = change { it.copy(amount = cleanDollars(typed)) }

        fun setNote(note: String) = change { it.copy(note = note.take(MOST_WORDS)) }

        fun setTime(
            startsAt: String?,
            endsAt: String?,
        ) = change { it.copy(startsAt = startsAt, endsAt = endsAt) }

        fun answer(
            key: String,
            /** Null clears it. */
            answer: String?,
        ) = change { it.copy(answers = if (answer == null) it.answers - key else it.answers + (key to answer)) }

        fun setExtra(
            key: String,
            extra: TypedExtra?,
        ) = change { it.copy(extras = if (extra == null) it.extras - key else it.extras + (key to extra)) }

        /** Put aside on this phone: the page closes and says so, and nothing was sent. */
        fun saveDraft() {
            drafts.save(gigId, JSONObject(_ui.value.form.toJson()).put(OVER, _ui.value.mine?.updatedAt.orEmpty()).toString())
            _ui.update { it.copy(sent = "Draft saved on this phone.") }
        }

        // ---- the review ----

        fun review() {
            if (!_ui.value.canReview) return
            saved[REVIEWING] = true
            _ui.update { it.copy(reviewing = true, preview = null, problem = null) }
            preview()
        }

        fun edit() {
            saved[REVIEWING] = false
            _ui.update { it.copy(reviewing = false, problem = null) }
        }

        private val trip: BidTripDto?
            get() =
                saved.get<ArrayList<Double>>(TRIP)?.let { said ->
                    val (minutes, miles, cents) = said
                    BidTripDto(minutes.toInt(), miles, cents.toInt(), said.last().toInt())
                }

        /** "Use for this bid": the estimate again, with the helper's own numbers. */
        fun useTrip(trip: BidTripDto) {
            saved[TRIP] = arrayListOf(trip.minutes.toDouble(), trip.miles, trip.centsPerMile.toDouble(), trip.otherMinutes.toDouble())
            preview()
        }

        fun preview() {
            val now = _ui.value
            val price = now.price ?: return
            previewJob?.cancel()
            _ui.update { it.copy(previewing = true, previewFailed = false) }
            previewJob =
                viewModelScope.launch {
                    val body = BidPreviewBody(price, now.form.startsAt, now.form.endsAt, scopeOf(now), trip)
                    when (val result = deals.bidPreview(gigId, body)) {
                        is NetworkResult.Success -> _ui.update { it.copy(preview = result.data, previewing = false) }
                        is NetworkResult.Failure -> refusedPreview(result.error)
                    }
                }
        }

        private suspend fun refusedPreview(error: NetworkError) {
            if (error == NetworkError.NotFound) switches.refresh()
            when {
                error.dealCode == SCOPE_CHANGED -> taskChanged()
                // Something in the form: back to it, with why.
                error.code == BAD_REQUEST || error.code == CONFLICT -> {
                    saved[REVIEWING] = false
                    _ui.update { it.copy(previewing = false, reviewing = false, problem = error.message) }
                }
                else ->
                    _ui.update { now ->
                        // The last answer stays on the page, with why there is no newer one.
                        val kept = now.preview != null
                        now.copy(previewing = false, previewFailed = !kept, problem = if (kept) error.message else null)
                    }
            }
        }

        private fun scopeOf(now: BidFormUi) =
            now.gig?.takeIf { it.requirements != null }?.let { now.form.scope(now.asked, it.scopeVersion) }

        /** Its list is another one now: read it again, keep the answers to what is still asked, and say so over them. */
        private suspend fun taskChanged() {
            saved[REVIEWING] = false
            _ui.update { it.copy(reviewing = false, previewing = false, sending = false, preview = null) }
            read(keep = true, why = Why.TaskChanged)
        }

        // ---- sending ----

        /** Out once pressed, also when the page is left; it counts as sent only when the server says so. */
        fun send() {
            val now = _ui.value
            val price = now.price ?: return
            if (now.sending || now.preview == null) return
            _ui.update { it.copy(sending = true, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val result = submit(now, price)) {
                        is NetworkResult.Success -> done()
                        is NetworkResult.Failure -> refused(result.error, price)
                    }
                }
            }
        }

        private suspend fun submit(
            now: BidFormUi,
            price: Double,
        ): NetworkResult<Any> {
            val form = now.form
            val note = form.note.trim().ifEmpty { null }
            val mine = now.mine
            // Without a list the time and the extras still count; an answer has nothing to stand on.
            val scope = scopeOf(now)
            return if (mine != null) {
                offers.updateBid(
                    gigId,
                    mine.id,
                    UpdateBidBody(
                        bidAmount = price,
                        message = note.orEmpty(),
                        // Their own words about when, from the older sheet, stay until they choose a time.
                        proposedTime = mine.proposedTime.takeIf { form.startsAt == null },
                        startsAt = form.startsAt,
                        endsAt = form.endsAt,
                        scope = scope,
                        readKey = readKey,
                    ),
                )
            } else {
                gigs.placeBid(
                    gigId,
                    PlaceBidBody(
                        bidAmount = price,
                        message = note,
                        atPostedPrice = true.takeIf { now.purpose == BidPurpose.Yes },
                        startsAt = form.startsAt,
                        endsAt = form.endsAt,
                        scope = scope,
                        readKey = readKey,
                    ),
                )
            }
        }

        private fun done() {
            drafts.remove(gigId)
            saved.remove<String>(FORM)
            _ui.update { it.copy(sending = false, sent = it.doneLine) }
        }

        private suspend fun refused(
            error: NetworkError,
            price: Double,
        ) {
            when {
                error.dealCode == SCOPE_CHANGED -> taskChanged()
                error.dealCode in PAYOUTS_FIRST -> _ui.update { it.copy(sending = false, payoutsFirst = true) }
                error.isUnheard && wentThrough(price) -> done()
                else -> {
                    // The task may have moved on meanwhile: how it stands now, under the server's own sentence.
                    if (error.code == CONFLICT) read(keep = true, why = Why.Refused)
                    _ui.update { it.copy(sending = false, problem = if (error.isUnheard) DealWords.UNHEARD else error.message) }
                }
            }
        }

        /** No answer isn't a no: their bid, as the server has it now, tells. */
        private suspend fun wentThrough(price: Double): Boolean {
            val before = _ui.value.mine
            val now = (myBids.myBid(gigId) as? NetworkResult.Success)?.data?.bid ?: return false
            val same = abs((now.bidAmount ?: 0.0) - price) < A_CENT && now.status?.lowercase() in ViewerBidStatus.MUTABLE
            return same && now.updatedAt != before?.updatedAt
        }

        fun payoutsShown() = _ui.update { it.copy(payoutsFirst = false) }

        companion object {
            const val GIG_KEY = "gigId"
            const val PURPOSE_KEY = "purpose"
            const val READ_KEY = "read"
            private const val FORM = "bid.form"

            /** In a draft: the bid it was written over, by when that was last changed; empty before there was one. */
            private const val OVER = "over"
            private const val REVIEWING = "bid.reviewing"
            private const val TRIP = "bid.trip"
            private const val SCOPE_CHANGED = "SCOPE_CHANGED"
            private const val BAD_REQUEST = 400
            private const val CONFLICT = 409
            private const val MOST_WORDS = 1000
            private const val A_CENT = 0.005
            private val PAYOUTS_FIRST = setOf("payout_onboarding_required", "payout_required")
        }
    }
