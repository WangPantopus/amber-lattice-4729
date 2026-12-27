@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.InboxOfferDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemTalksRepository
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What is asked before a step that ends or promises something. */
enum class InboxAsk { Accept, Pass, PaidAnotherWay, HandedOver, LowerCounter }

data class OfferInboxUi(
    val loading: Boolean = true,
    /** It couldn't be read, and there is nothing to show. */
    val failed: Boolean = false,
    /** Somebody else's listing, or it is gone. */
    val hidden: Boolean = false,
    val inbox: OfferInboxDto? = null,
    /** The step that is on its way. */
    val busy: InboxStep? = null,
    val held: Boolean = false,
    val problem: String? = null,
    val asking: InboxAsk? = null,
    /** "Sell with Pantopus" is there (`deal_agent`). */
    val sells: Boolean = false,
    /** The discussion that was just begun: its page opens. */
    val openTalk: String? = null,
    /** "Ask for another price", as it is typed; null while it is closed. */
    val counter: String? = null,
    /** What that price leaves them. */
    val leaves: SumOf? = null,
) {
    val isFree: Boolean get() = busy == null && !held
    val counterCents: Int? get() = counter?.let(::dollarsToCents)?.takeIf { it > 0 }

    override fun toString(): String = "OfferInboxUi"
}

enum class InboxStep { Accept, Pass, Counter, Finish }

/** "$365", or "Free" */
internal val InboxOfferDto.price: String get() = if (totalCents > 0) inDollars(totalCents) else "Free"

/** What the buyer's price leaves the seller, as the server's own last row says it. */
internal val InboxOfferDto.leaves: String? get() = money?.rows?.receives

/** "You asked for $210. You receive $197 after the card fee.": each sum stands by its own price. */
internal val InboxOfferDto.askedInstead: String?
    get() {
        val asked = counterCents?.takeIf { status == InboxOfferDto.COUNTERED } ?: return null
        return listOfNotNull("You asked for ${inDollars(asked)}", money?.counter?.line?.takeIf { it.isNotBlank() }).joinToString(". ") + "."
    }

/** "You receive $192.25 after the card fee". "You received" is of something that wasn't paid by card: nothing came off. */
internal val List<LabeledValueDto>.receives: String?
    get() =
        firstOrNull { it.strong && it.label.startsWith(YOU_RECEIVE) }?.let {
            "${it.label} ${it.value}" + if (it.label == YOU_RECEIVE) " after the card fee" else ""
        }

private const val YOU_RECEIVE = "You receive"

internal fun inDollars(cents: Int): String = "$" + typedDollars(cents / 100.0)

/**
 * A seller's offers on one item, in the server's order (docs/product/deal-agent/07-items-contract.md, section 8), and one of them
 * whole. The order, the reasons and what they are left with are the seller's own: they are read when the page needs them, and
 * nowhere else.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class OfferInboxViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val offers: ListingOffersRepository,
        talks: ItemTalksRepository,
        private val switches: DealSwitches,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val listingId: String = checkNotNull(saved[LISTING_KEY])

        /** The one that is open; null on the list. */
        val offerId: String? = saved[OFFER_KEY]
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(OfferInboxUi(counter = saved[COUNTER]))
        private val sum = SellerSum(viewModelScope, talks::youReceive)
        val ui: StateFlow<OfferInboxUi> = _ui.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        private var following: Job? = null

        /** "Suggest a change" on a waiting offer: the first offer for discussion about it. */
        internal val beginner =
            ItemTalkBeginner(
                listingId,
                talks,
                saved,
                viewModelScope,
                find = { id ->
                    when (val now = items.inbox(ThingRefDto.listing(listingId))) {
                        is NetworkResult.Success -> NetworkResult.Success(now.data.offers.firstOrNull { it.id == id }?.talk?.id)
                        is NetworkResult.Failure -> now
                    }
                },
                onOpen = { id -> _ui.update { it.copy(openTalk = id) } },
                onStale = { words ->
                    _ui.update { it.copy(problem = words) }
                    viewModelScope.launch { read() }
                },
            )

        init {
            // A price that was being typed when the app was put away.
            sum.of(_ui.value.counterCents) { line -> _ui.update { it.copy(leaves = line) } }
            viewModelScope.launch { switches.itemDealsOn.collect { on -> _ui.update { it.copy(sells = on) } } }
        }

        /** Read when it opens, when the person comes back, and once a minute while it is looked at: offers run out. */
        fun follow() {
            if (following?.isActive == true) return
            following =
                viewModelScope.launch {
                    while (isActive) {
                        if (_ui.value.busy == null) read()
                        delay(A_MINUTE)
                    }
                }
        }

        fun unfollow() {
            following?.cancel()
        }

        fun retry() {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch { read() }
        }

        private suspend fun read(): OfferInboxDto? =
            when (val answer = items.inbox(ThingRefDto.listing(listingId))) {
                is NetworkResult.Success -> {
                    _ui.update { it.copy(loading = false, failed = false, hidden = false, inbox = answer.data) }
                    dropStaleQuestion()
                    // The app was put away with "Suggest a change" open.
                    current()?.takeIf { beginner.writer.waiting == ItemTalkBeginner.OFFER + it.id }?.let(::propose)
                    answer.data
                }
                is NetworkResult.Failure -> {
                    val hidden = answer.error == NetworkError.NotFound || answer.error is NetworkError.Forbidden
                    if (answer.error == NetworkError.NotFound) switches.refresh()
                    // What was read stays on the page while it can't be read again.
                    _ui.update { it.copy(loading = false, failed = it.inbox == null, hidden = hidden && it.inbox == null) }
                    null
                }
            }

        /** The one that is open; on the list, the one that was accepted. */
        private fun current(): InboxOfferDto? =
            _ui.value.inbox?.offers?.firstOrNull { if (offerId == null) it.isTaken else it.id == offerId }

        /** Somebody else is waiting for an answer too. */
        val othersWait: Boolean get() = _ui.value.inbox?.offers.orEmpty().any { it.id != offerId && it.isWaiting }

        /** The offer as it stood when its question opened: another one under an open question was read by nobody. */
        private var askedAbout: String? = null

        fun ask(what: InboxAsk) {
            if (!_ui.value.isFree) return
            askedAbout = current()?.asRead
            _ui.update { it.copy(asking = what, problem = null) }
        }

        private val InboxOfferDto.asRead: String get() = listOf(status, termsKey, totalCents, updatedAt, payment?.state).joinToString("|")

        /** A newer offer came under the open question: it closes, and nothing is sent. */
        private fun dropStaleQuestion() {
            if (_ui.value.asking == null || current()?.asRead == askedAbout) return
            _ui.update { it.copy(asking = null, problem = "This offer has changed. Look at it first.") }
        }

        fun dontAsk() = _ui.update { it.copy(asking = null) }

        fun yes() {
            val offer = current() ?: return
            when (_ui.value.asking) {
                InboxAsk.Accept -> accept(offer)
                InboxAsk.Pass -> pass(offer)
                InboxAsk.PaidAnotherWay -> finish(offer, paidAnotherWay = true)
                InboxAsk.HandedOver -> finish(offer, paidAnotherWay = false)
                InboxAsk.LowerCounter -> sendCounter(offer)
                null -> Unit
            }
        }

        private fun accept(offer: InboxOfferDto) {
            val said = if (othersWait) "Accepted. Everyone else is told." else "Accepted. ${offer.name} is told."
            step(InboxStep.Accept, said, went = { it?.isTaken == true }) { offers.accept(listingId, offer.id, offer.termsKey) }
        }

        private fun pass(offer: InboxOfferDto) =
            step(InboxStep.Pass, "Passed.", went = { it?.isWaiting != true }) { offers.decline(listingId, offer.id) }

        /** The seller's own word that it is done. The hold on a card is let go then, and nobody is charged. */
        private fun finish(
            offer: InboxOfferDto,
            paidAnotherWay: Boolean,
        ) = step(InboxStep.Finish, "Done. It’s sold.", went = { it?.status == InboxOfferDto.COMPLETED }) {
            offers.finishSale(listingId, offer.id, paidAnotherWay)
        }

        /** While their card is held only the buyer's own yes charges it: they are asked, and nothing else happens. */
        fun askToConfirm() {
            val offer = current() ?: return
            step(InboxStep.Finish, "Done. It’s sold.", went = { it?.status == InboxOfferDto.COMPLETED }) {
                offers.finishSale(listingId, offer.id, paidAnotherWay = false)
            }
        }

        // ---- a discussion ----

        fun propose(offer: InboxOfferDto) {
            val form = offer.propose?.form ?: return
            if (beginner.writer.ui.value.writing == null) beginner.offer(offer.id, offer.name, form, offer.title)
        }

        fun talkOpened() = _ui.update { it.copy(openTalk = null) }

        // ---- another price ----

        fun openCounter() = setCounter("")

        fun setCounter(typed: String?) {
            saved[COUNTER] = typed
            _ui.update { it.copy(counter = typed, problem = null) }
            sum.of(_ui.value.counterCents) { line -> _ui.update { it.copy(leaves = line) } }
        }

        /** It goes out at once and can't be taken back: no more than they offered is hardly what is meant. */
        fun counter() {
            val offer = current() ?: return
            val cents = _ui.value.counterCents ?: return
            if (cents <= offer.totalCents) ask(InboxAsk.LowerCounter) else sendCounter(offer)
        }

        private fun sendCounter(offer: InboxOfferDto) {
            val cents = _ui.value.counterCents ?: return
            step(
                InboxStep.Counter,
                "Sent. You asked for ${inDollars(cents)}.",
                went = { it?.status == InboxOfferDto.COUNTERED && it.counterCents == cents },
            ) { offers.counter(listingId, offer.id, cents / 100.0, null) }
        }

        // ---- one step ----

        /** One step: said only once the server said it, or once the list as it is now shows it. */
        private fun step(
            what: InboxStep,
            said: String,
            went: (InboxOfferDto?) -> Boolean,
            send: suspend () -> NetworkResult<*>,
        ) {
            if (!_ui.value.isFree) return
            _ui.update { it.copy(busy = what, asking = null, problem = null) }
            val about = current()?.id
            viewModelScope.launch {
                val error = (send() as? NetworkResult.Failure)?.error
                val now = read()
                val refused = error is NetworkError.ClientError || error is NetworkError.Forbidden || error == NetworkError.NotFound
                val done = error == null || (!refused && now != null && went(now.offers.firstOrNull { it.id == about }))
                when {
                    done -> {
                        if (what == InboxStep.Counter) setCounter(null)
                        _toast.value = ToastMessage(said, ToastKind.Success)
                    }
                    // Not a failure: the buyer was asked.
                    error?.dealCode == BUYER_CONFIRMS -> _toast.value = ToastMessage(error.message, ToastKind.Info)
                    else -> _ui.update { it.copy(problem = if (refused) error?.message else DealWords.UNHEARD) }
                }
                _ui.update { it.copy(busy = null, held = true) }
                delay(HOLD)
                _ui.update { it.copy(held = false) }
            }
        }

        fun toastShown() {
            _toast.value = null
        }

        companion object {
            const val LISTING_KEY = "listingId"
            const val OFFER_KEY = "offerId"
            private const val COUNTER = "inbox.counter"
            private const val BUYER_CONFIRMS = "BUYER_CONFIRMS"
            private const val A_MINUTE = 60_000L
            private const val HOLD = 1_500L
        }
    }

internal val InboxOfferDto.name: String get() = buyer?.firstName ?: "Someone"
