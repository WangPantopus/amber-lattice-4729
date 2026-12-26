@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.ItemChangeDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.OfferFormDto
import app.pantopus.android.data.api.models.deals.OfferReviewDto
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.gigs.gigInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/** Something about the listing that isn't as it was read: what it said, where that is known, beside what it says now. */
data class SeenChange(
    val key: String,
    val was: String?,
    val now: String,
    /** [was] is the day and the hour they had chosen. */
    val chosen: Boolean = false,
)

/** Exactly what "Send $365 offer" sends, and how the server reads it. */
data class SeenOffer(
    val terms: ItemTermsDto,
    val review: OfferReviewDto,
)

internal data class ItemOfferUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** No offer can be made on it now, in the server's words. */
    val closed: String? = null,
    val form: OfferFormDto? = null,
    val draft: ItemTermsDraft = ItemTermsDraft(),
    val seen: SeenOffer? = null,
    val changes: List<SeenChange>? = null,
    val problem: String? = null,
    val needsHome: Boolean = false,
    val working: Boolean = false,
    /** A step was just taken: the next button can stand where the last one was, so nothing takes a tap for a moment. */
    val held: Boolean = false,
    /** It is with the seller: the page closes, and the listing says this. */
    val sent: String? = null,
) {
    val wrong: String?
        get() = form?.let { draft.problem(it, it.free, anyTime = true) ?: draft.untilProblem(it, it.expires?.mostHours ?: 0) }
    val isFree: Boolean get() = !working && !held

    override fun toString(): String = "ItemOfferUi"
}

/** Terms to begin with, as a search found them: they are reviewed at once. Handed over here, never in an address. */
object ItemOfferStart {
    private var start: Triple<String, ItemTermsDto, Long>? = null

    fun handOver(
        listingId: String,
        terms: ItemTermsDto,
    ) {
        start = Triple(listingId, terms, System.currentTimeMillis())
    }

    internal fun take(listingId: String): ItemTermsDto? =
        start?.also { start = null }?.takeIf { it.first == listingId && System.currentTimeMillis() - it.third < SOON }?.second

    private const val SOON = 15_000L
}

/**
 * A buyer's offer on an item (docs/product/deal-agent/07-items-contract.md, section 5): the form (30A), then the whole of it as
 * the server reads it (05A), then the send. Where the listing changed meanwhile both are shown and nothing goes out (30B). It
 * is never kept to be sent later.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class ItemOfferViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val offers: ListingOffersRepository,
        private val listings: ListingsRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val listingId: String = checkNotNull(saved[LISTING_KEY])
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(ItemOfferUi())
        internal val ui: StateFlow<ItemOfferUi> = _ui.asStateFlow()

        /** The listing as it was when this opened: what a change is shown beside. */
        private var read: ListingDto? = null

        /** Terms a search found: the review opens with them, before the form. */
        private var start: ItemTermsDto? = ItemOfferStart.take(listingId)

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch {
                read = (listings.detail(listingId) as? NetworkResult.Success)?.data?.listing ?: read
                when (val answer = items.offerForm(listingId)) {
                    is NetworkResult.Success -> opened(answer.data)
                    is NetworkResult.Failure -> refused(answer.error)
                }
            }
        }

        private fun opened(form: OfferFormDto) {
            val found = start
            val draft = ItemTermsDraft.fromJson(saved[DRAFT]) ?: ItemTermsDraft.from(form, found ?: form.terms)
            // With terms from a search the form isn't drawn first: they are read back at once.
            _ui.update { it.copy(loading = found != null, form = form, draft = draft) }
            if (found == null) return
            start = null
            saved[DRAFT] = draft.toJson()
            look(found)
        }

        private fun refused(error: NetworkError) {
            if (error == NetworkError.NotFound) switches.refresh()
            val closed = error.message.takeIf { error.dealCode in ItemsRepository.NO_OFFER }
            _ui.update { it.copy(loading = false, working = false, failed = closed == null, closed = closed) }
        }

        internal fun change(draft: ItemTermsDraft) {
            saved[DRAFT] = draft.toJson()
            _ui.update { it.copy(draft = draft, problem = null, needsHome = false) }
        }

        /** "Review your offer": the whole of it, in the server's words. */
        fun look() {
            val now = _ui.value
            val form = now.form ?: return
            if (!now.isFree || now.wrong != null) return
            look(now.draft.terms(form, form.free))
        }

        private fun look(terms: ItemTermsDto) {
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                when (val answer = items.previewOffer(listingId, terms)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(loading = false, working = false, seen = SeenOffer(terms, answer.data), changes = null) }
                        hold()
                    }
                    is NetworkResult.Failure -> {
                        said(answer.error, DealWords.NOT_CHECKED)
                        _ui.update { it.copy(loading = false) }
                    }
                }
            }
        }

        fun edit() {
            if (_ui.value.working) return
            _ui.update { it.copy(seen = null, problem = null) }
            hold()
        }

        fun send() {
            val now = _ui.value
            val seen = now.seen ?: return
            if (!now.isFree) return
            _ui.update { it.copy(working = true, problem = null) }
            viewModelScope.launch {
                val sentAt = Instant.now()
                when (val answer = items.sendOffer(listingId, seen.terms, now.draft.note)) {
                    is NetworkResult.Success -> done(seen)
                    is NetworkResult.Failure ->
                        if (answer.error.isUnheard || answer.error is NetworkError.Server) {
                            lookFor(seen, sentAt)
                        } else {
                            said(answer.error, DealWords.NOT_SENT)
                        }
                }
            }
        }

        private fun done(seen: SeenOffer) {
            saved.remove<String>(DRAFT)
            val price = seen.review.totalCents.takeIf { it > 0 }?.let { "$" + typedDollars(it / 100.0) }
            val words = if (price == null) "Sent. The seller knows you’re interested." else "Sent. Your $price offer is with the seller."
            _ui.update { it.copy(working = false, sent = words) }
        }

        /** Only the answer may have been lost: their own offers say whether it is there. */
        private suspend fun lookFor(
            seen: SeenOffer,
            sentAt: Instant,
        ) {
            val mine = (offers.listOffers(listingId) as? NetworkResult.Success)?.data?.offers
            val since = sentAt.minus(1, ChronoUnit.HOURS)
            val there =
                mine?.any {
                    it.status == "pending" &&
                        it.view?.totalCents == seen.review.totalCents &&
                        gigInstant(it.createdAt)?.isAfter(since) == true
                }
            if (there == true) {
                done(seen)
            } else {
                _ui.update { it.copy(working = false, problem = if (mine == null) DealWords.UNHEARD else DealWords.NOT_SENT) }
            }
        }

        /** What stands in the way: something to put right on the form, a listing that changed, or no offer at all. */
        private suspend fun said(
            error: NetworkError,
            otherwise: String,
        ) {
            when (error.dealCode) {
                ItemsRepository.LISTING_CHANGED -> changed(items.changesIn(error), error.message)
                in ItemsRepository.NO_OFFER -> refused(error)
                else -> {
                    if (error == NetworkError.NotFound) switches.refresh()
                    val needsHome = error.dealCode == ItemsRepository.HOME_NEEDED
                    val words = error.standing ?: error.message.takeIf { needsHome || error.code == UNPROCESSABLE } ?: otherwise
                    _ui.update { it.copy(working = false, problem = words, needsHome = needsHome) }
                }
            }
        }

        /** Both, side by side, and the form again with their price and note kept. Only a day out of other hours is chosen again. */
        private suspend fun changed(
            changes: List<ItemChangeDto>,
            words: String,
        ) {
            val was = _ui.value
            val next = (items.offerForm(listingId) as? NetworkResult.Success)?.data
            if (next == null) {
                _ui.update { it.copy(working = false, seen = null, problem = words) }
                return
            }
            val before = before(was)
            val hour = was.chosenHour()
            val moved = changes.any { it.key == HANDOFF }
            val draft = was.draft
            val kept =
                when {
                    next.way(draft.way)?.enabled != true -> draft.copy(way = next.terms.handoff, pick = null)
                    moved && draft.pick != ItemTermsDraft.ANY -> draft.copy(pick = null)
                    else -> draft
                }
            change(kept)
            val said =
                changes.map { one ->
                    // Beside other hours stands the hour they chose; without one, the hours they read.
                    if (one.key == HANDOFF && hour != null) {
                        SeenChange(one.key, hour, one.line, chosen = true)
                    } else {
                        SeenChange(one.key, before[one.key], one.line)
                    }
                }
            _ui.update { it.copy(working = false, seen = null, form = next, changes = said) }
            hold()
        }

        private fun ItemOfferUi.chosenHour(): String? {
            val start = form?.let(draft::start) ?: return null
            val end = form.let(draft::end) ?: return null
            return "${nearDay(start)} · ${rangeWords(start, end)}"
        }

        /** What they had read, by what it is about. */
        private fun before(was: ItemOfferUi): Map<String, String> {
            val hand = read?.item?.handoff
            return buildMap {
                read?.item?.facts.orEmpty().forEach { put(it.key, it.text) }
                was.form?.askingLine?.let { put("price", it) }
                read?.condition?.let { put("condition", "Condition: ${it.replace('_', ' ')}") }
                listOfNotNull(hand?.pickup?.line, hand?.delivery?.let { "${it.line}, ${it.whenLine}" })
                    .joinToString("; ")
                    .ifEmpty { null }
                    ?.let { put(HANDOFF, it) }
            }
        }

        private fun hold() {
            _ui.update { it.copy(held = true) }
            viewModelScope.launch {
                delay(HOLD)
                _ui.update { it.copy(held = false) }
            }
        }

        companion object {
            const val LISTING_KEY = "listingId"
            private const val DRAFT = "itemOffer.draft"
            private const val HANDOFF = "handoff"
            private const val HOLD = 1_500L
            private const val UNPROCESSABLE = 422
        }
    }
