@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handover

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HandoverCodeDto
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.KeptCheckoutDto
import app.pantopus.android.data.api.models.deals.KeptConfirmDto
import app.pantopus.android.data.api.models.deals.KeptOfferDto
import app.pantopus.android.data.api.models.deals.KeptReservationDto
import app.pantopus.android.data.api.models.listing_offers.ListingCheckoutSummaryDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.payments.CreatePaymentIntentRequest
import app.pantopus.android.data.api.models.payments.PaymentIntentSheetParamsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.deals.HandoverCodeStore
import app.pantopus.android.data.deals.HandoverRepository
import app.pantopus.android.data.deals.HandoverStep
import app.pantopus.android.data.deals.HandoverWent
import app.pantopus.android.data.deals.OfferNews
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.payments.PaymentsRepository
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.hold.HoursEnd
import app.pantopus.android.ui.screens.deals.hold.HoursSaid
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import javax.inject.Inject

/** Why a step didn't happen, and which: a wrong code is said at its field. Or that it arrived, where the page alone wouldn't say so. */
data class HandoverSaid(
    val what: String,
    val words: String,
)

data class HandoverUi(
    val offer: KeptOfferDto? = null,
    /** The item's title. */
    val title: String? = null,
    /** Its first picture, and what to draw without one. */
    val photo: String? = null,
    val category: String? = null,
    val isSeller: Boolean = false,
    val loading: Boolean = true,
    /** The offers were read at least once: without this one among them there is nothing here. */
    val isRead: Boolean = false,
    val failed: Boolean = false,
    /** The step that is under way. */
    val busy: String? = null,
    val said: HandoverSaid? = null,
    /** What became of changing the hours. It stays when the page becomes another one: the card may be held by that. */
    val hoursEnd: HoursEnd? = null,
    /** The page has just become another one: no button answers for a moment. */
    val rests: Boolean = false,
    /** Counts how often it became another one: the page goes back to its top. */
    val turns: Int = 0,
    /** "Pacific Time", when the phone is on another clock than the item. */
    val clock: String? = null,
    /** The buyer's code that counts now, or, while the page can't be read, the last one that did. */
    val code: HandoverCodeDto? = null,
    val looksForCode: Boolean = false,
    /** The card was given to the bank, and its answer isn't here yet. */
    val waitsForBank: Boolean = false,
    /** What the buyer has looked at, for the terms their yes would be about. It is never sent. */
    val ticked: Set<String> = emptySet(),
    /** Counts the moments a button's time came without a connection: the page is drawn again. */
    val ticks: Int = 0,
) {
    val now: HandoverNowDto? get() = offer?.reservation?.now

    /** The seller corrected something, and this buyer hasn't looked at it yet. */
    val isCorrected: Boolean get() = !isSeller && offer?.view?.outdated != null

    /** The other one's first name, or who they are. */
    val other: String get() = if (isSeller) offer?.buyer?.first ?: "the buyer" else offer?.seller?.first ?: "the seller"

    val otherId: String? get() = if (isSeller) offer?.buyerId else offer?.sellerId

    /** The seller said yes and no card is held yet: the one step that is missing leads the page (83A). */
    val isToPay: Boolean get() = !isSeller && now == null && offer?.reservation?.pay != null && offer.view?.outdated == null

    override fun toString(): String = "HandoverUi(${now?.state})"
}

/**
 * An item that is kept for its buyer, from the seller's yes to the money (docs/product/deal-agent/09-commitment-contract.md,
 * section 5; drawings 58 to 62, 82 and 83). The server says every sentence and which buttons there are. A step is sent once,
 * and then the page is read again whatever came of it: somebody else may have been first, and the page as it is now says so.
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LongParameterList")
class HandoverViewModel
    @Inject
    constructor(
        private val handover: HandoverRepository,
        private val codes: HandoverCodeStore,
        private val listings: ListingsRepository,
        private val payments: PaymentsRepository,
        private val auth: AuthRepository,
        private val news: OfferNews,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        val listingId: String = checkNotNull(saved[LISTING_KEY])

        /** Null on the buyer's own page of a listing: theirs is the one that counts. */
        private val givenId: String? = saved[OFFER_KEY]
        private val offerId: String get() = givenId ?: _ui.value.offer?.id.orEmpty()

        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(HandoverUi())
        val ui: StateFlow<HandoverUi> = _ui.asStateFlow()

        /** The card's own form is ready to be shown, once. */
        private val _cardForm = MutableStateFlow<PaymentIntentSheetParamsDto?>(null)
        val cardForm: StateFlow<PaymentIntentSheetParamsDto?> = _cardForm.asStateFlow()

        private var reading: Job? = null
        private var following: Job? = null
        private var resting: Job? = null

        /** The hold and terms the code in hand is for. A yes that didn't go through uses the code up. */
        private var codeFor: String? = null
        private var usedUp = 0

        /** Whether the phone may still have one from before. */
        private var mayKeepOne = true

        /** Which reading was asked for last, and which one is on the page. */
        private var askedLast = 0
        private var drawnLast = 0

        private val me: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        // ---- Reading ----

        /** The page is in front, also after the hours' sheet over it. */
        fun shown() {
            _ui.update { it.copy(hoursEnd = HoursSaid.take()) }
            load()
        }

        fun load() {
            if (reading?.isActive == true) return
            _ui.update { it.copy(loading = true) }
            reading = viewModelScope.launch { read() }
            if (_ui.value.title == null) readTitle()
        }

        private fun readTitle() {
            viewModelScope.launch {
                val listing = (listings.detail(listingId) as? NetworkResult.Success)?.data?.listing ?: return@launch
                val photo = listing.mediaUrls?.firstOrNull() ?: listing.firstImage
                _ui.update { it.copy(title = listing.title, photo = photo, category = listing.category) }
            }
        }

        /** The offer as the server has it now; null when that couldn't be read. */
        private suspend fun read(): KeptOfferDto? {
            val asked = ++askedLast
            return when (val result = handover.offers(listingId)) {
                is NetworkResult.Success -> {
                    val offer = result.data.theOne()
                    // An answer that was asked for before the one on the page is an older one.
                    if (asked > drawnLast) {
                        drawnLast = asked
                        draw(offer)
                    }
                    offer
                }
                is NetworkResult.Failure -> {
                    // Not theirs, or gone: that is an answer. Anything else leaves the page that is there.
                    val gone = result.error is NetworkError.Forbidden || result.error == NetworkError.NotFound
                    if (gone) {
                        draw(null)
                    } else {
                        // At a door without a connection the code is all that is needed, also when the app was closed meanwhile.
                        val kept = if (_ui.value.isRead) null else codes.read(listingId)
                        _ui.update { it.copy(loading = false, failed = !it.isRead, code = if (it.isRead) it.code else kept) }
                    }
                    null
                }
            }
        }

        /** The buyer's own: the one the seller said yes to; none while another waits for an answer; else what became of the last. */
        private fun List<KeptOfferDto>.theOne(): KeptOfferDto? {
            if (givenId != null) return firstOrNull { it.id == givenId }
            val mine = filter { it.buyerId == me }
            val agreed = mine.firstOrNull { it.status == KeptOfferDto.ACCEPTED }
            return when {
                agreed != null -> agreed
                mine.any { it.status in WAITING } -> null
                else -> mine.filter { it.reservation != null || it.receipt != null }.maxByOrNull { it.updatedAt.orEmpty() }
            }
        }

        private fun draw(offer: KeptOfferDto?) {
            val before = _ui.value
            offer?.let(::settleWithTheListing)
            val waiting = offer != null && offer.checkout.waitsStill && payments.isListingConfirmationPending(me, listingId)
            _ui.update {
                it.copy(
                    offer = offer,
                    isSeller = offer != null && offer.sellerId == me,
                    loading = false,
                    isRead = true,
                    failed = false,
                    clock = offer?.view?.terms?.window?.zone.otherClockName(),
                    waitsForBank = waiting,
                    code = it.code.takeIf { offer.codeKey == codeFor },
                    ticked =
                        it.ticked.takeIf {
                                _ ->
                            offer?.checkout?.confirm?.termsKey == before.offer?.checkout?.confirm?.termsKey
                        }.orEmpty(),
                )
            }
            if (before.isRead && before.offer.mark != offer.mark) turned()
            if (offer.codeKey == null) forgetCode() else fetchCodeIfNew()
        }

        /** It is paid, called off or over, or somebody looks at it: no code counts then. */
        private fun forgetCode() {
            if (!mayKeepOne) return
            mayKeepOne = false
            viewModelScope.launch { codes.forget(listingId) }
        }

        /** The listing's own page remembers a card that was just given to the bank, too: once that is answered, neither waits. */
        private fun settleWithTheListing(offer: KeptOfferDto) {
            val checkout = offer.checkout ?: return
            val summary = ListingCheckoutSummaryDto(checkout.state, checkout.canContinue, checkout.paymentStatus)
            me?.let { payments.reconcileListingConfirmation(it, listingId, ListingOfferDto(id = offer.id, checkout = summary)) }
        }

        /** Another page than a moment ago: a second press meant for the one before does nothing. */
        private fun turned() {
            resting?.cancel()
            // What was said was about the page before.
            _ui.update { it.copy(rests = true, turns = it.turns + 1, said = null) }
            resting =
                viewModelScope.launch {
                    delay(REST)
                    _ui.update { it.copy(rests = false) }
                }
        }

        /**
         * Read again by itself while the page is open: every few seconds while the bank is asked or somebody stands at the door,
         * else once a minute, and in the moment a button's time comes.
         */
        fun follow() {
            if (following?.isActive == true) return
            following =
                viewModelScope.launch {
                    // The card is held, or the other one did something: read at once, not in a minute.
                    launch { news.offers.filter { it == offerId && _ui.value.busy == null }.collect { read() } }
                    while (isActive) {
                        // Asked again each second: how soon is known only once the page is read, and a step can change it.
                        val since = Instant.now()
                        while (Instant.now() < since.plusMillis(_ui.value.nextLook(since))) delay(SECOND)
                        if (_ui.value.busy != null) continue
                        if (online.value) read() else _ui.update { it.copy(ticks = it.ticks + 1) }
                    }
                }
        }

        fun unfollow() {
            following?.cancel()
            following = null
        }

        // ---- The steps ----

        private val isFree: Boolean get() = _ui.value.let { it.busy == null && !it.rests } && online.value

        /** One step, then the page as the server has it. [onDone]: whether it went. */
        fun send(
            what: String,
            step: HandoverStep,
            onDone: (Boolean) -> Unit = {},
        ) {
            if (!isFree) return
            _ui.update { it.copy(busy = what, said = null, hoursEnd = null) }
            viewModelScope.launch {
                // Whoever leaves the page meanwhile has still sent it.
                withContext(NonCancellable) {
                    val before = _ui.value.offer.mark
                    val title = _ui.value.now?.title
                    val went = handover.send(listingId, offerId, step)
                    // The seller may have typed it, or the bank said no: another code counts from here on.
                    if (went != HandoverWent.Went && step is HandoverStep.Confirm) usedUp += 1
                    reading?.cancel()
                    val now = read()
                    // Somebody was first, or only the answer got lost: then the page as it is now says it all.
                    val moved = now != null && now.mark != before
                    val about = step as? HandoverStep.NewTime
                    // A suggestion that is gone may have been answered or taken back: only the hour itself says which.
                    val done = went == HandoverWent.Went || if (about != null) about.arrived(went, now) else moved
                    val words =
                        when {
                            about != null && !done && moved -> about.missed(now, _ui.value.other, went)
                            went is HandoverWent.Refused && !moved -> went.words
                            !done -> DealWords.UNHEARD
                            now == null -> UNREAD
                            else -> step.toldUnder(title, now)
                        }
                    _ui.update { it.copy(busy = null, said = words?.let { line -> HandoverSaid(what, line) }) }
                    onDone(done)
                }
            }
        }

        fun tick(key: String) = _ui.update { it.copy(ticked = if (key in it.ticked) it.ticked - key else it.ticked + key) }

        fun saidRead() = _ui.update { it.copy(said = null) }

        // ---- The buyer's code ----

        private val KeptOfferDto?.codeKey: String?
            get() {
                val seen = this?.checkout?.confirm?.takeIf { reservation?.now?.code?.fetch == true } ?: return null
                return "${seen.termsKey ?: return null}:${seen.totalCents}:$usedUp"
            }

        private val KeptConfirmDto.about: String get() = "$termsKey:$totalCents"

        /** Fetched as soon as there is a hold, so that it is on the phone at a door without a connection. */
        private fun fetchCodeIfNew() {
            val key = _ui.value.offer.codeKey ?: return
            if (key == codeFor && _ui.value.code != null) return
            val seen = _ui.value.offer?.checkout?.confirm ?: return
            viewModelScope.launch {
                // One for a time that doesn't count any more is never shown at the door, also when the new one can't be fetched.
                codes.forgetOlder(listingId, seen.about)
                if (online.value && !_ui.value.looksForCode) fetchCode()
            }
        }

        private suspend fun fetchCode() {
            val offer = _ui.value.offer ?: return
            val key = offer.codeKey ?: return
            val seen = offer.checkout?.confirm ?: return
            when (val result = handover.code(listingId, offerId, seen)) {
                is NetworkResult.Success -> {
                    codeFor = key
                    _ui.update { it.copy(code = result.data) }
                    mayKeepOne = true
                    codes.keep(listingId, result.data, seen.about)
                }
                // A refusal takes the old one away; without a connection it stays.
                is NetworkResult.Failure ->
                    if (result.error.code in NO_CODE) {
                        codeFor = null
                        _ui.update { it.copy(code = null) }
                        codes.forget(listingId)
                    }
            }
        }

        /**
         * The code is about to be shown: whether it still counts is asked for a few seconds at most, so that a poor connection at
         * the door still shows the one that is here.
         */
        fun lookForCode() {
            if (!online.value || _ui.value.looksForCode) return
            _ui.update { it.copy(looksForCode = true) }
            viewModelScope.launch {
                withTimeoutOrNull(CODE_WAIT) { fetchCode() }
                _ui.update { it.copy(looksForCode = false) }
            }
        }

        // ---- Holding the card ----

        /** The card is typed into Stripe's own form. Nothing is charged by it. */
        fun holdCard() {
            if (!isFree || _ui.value.waitsForBank) return
            _ui.update { it.copy(busy = HOLD, said = null) }
            viewModelScope.launch {
                val result = payments.createPaymentIntent(CreatePaymentIntentRequest(listingId = listingId, offerId = offerId))
                val form = (result as? NetworkResult.Success)?.data?.takeIf { !it.clientSecret.isNullOrBlank() }
                if (form != null) {
                    _cardForm.value = form
                    return@launch
                }
                val before = _ui.value.offer.mark
                val now = read()
                val words = (result as? NetworkResult.Failure)?.error?.takeIf { it.code in REFUSED }?.message ?: NOT_OPENED
                _ui.update { it.copy(busy = null, said = HandoverSaid(HOLD, words).takeIf { now == null || now.mark == before }) }
            }
        }

        fun cardFormShown() {
            _cardForm.value = null
        }

        /** The form is closed. "Held" is said once the server has read it at the bank, never because the form is done. */
        fun cardFormClosed(outcome: CheckoutOutcome) {
            viewModelScope.launch {
                val said =
                    when (outcome) {
                        CheckoutOutcome.Paid -> {
                            me?.let { payments.markListingConfirmationPending(it, listingId, offerId) }
                            withContext(NonCancellable) { waitForHold() }
                            null
                        }
                        CheckoutOutcome.Canceled -> null
                        is CheckoutOutcome.Declined -> outcome.message?.trim()?.trimEnd('.')?.plus(".") ?: "The card didn’t go through."
                    }
                val now = if (outcome != CheckoutOutcome.Paid) read() else null
                // That nothing is held is the server's to say, not the form's.
                val isHeld = now?.reservation?.now?.state.let { it != null && it != HandoverNowDto.HOLD_ENDED }
                val isOpen = now?.reservation?.state == KeptReservationDto.RESERVED
                val words = said?.let { if (isOpen) "$it $NOTHING_HELD" else it }?.takeUnless { isHeld }
                _ui.update { it.copy(busy = null, said = words?.let { line -> HandoverSaid(HOLD, line) }) }
            }
        }

        private suspend fun waitForHold() {
            repeat(HOLD_LOOKS) {
                val offer = read()
                // "The hold has ended" is about the one before.
                val held = offer?.reservation?.now?.state.let { it != null && it != HandoverNowDto.HOLD_ENDED }
                if (offer != null && (held || offer.status != KeptOfferDto.ACCEPTED)) return
                delay(HOLD_LOOK_EVERY)
            }
        }

        override fun onCleared() {
            unfollow()
        }

        companion object {
            const val LISTING_KEY = "listingId"
            const val OFFER_KEY = "offerId"
            const val HOLD = "hold"
            private const val NOT_OPENED = "We couldn’t open the card form. Nothing was held. Try again."
            private const val NOTHING_HELD = "Nothing is held, and nothing was charged."
            private const val REST = 1_200L
            private const val CODE_WAIT = 3_000L
            private const val HOLD_LOOKS = 8
            private const val HOLD_LOOK_EVERY = 1_500L
            private const val UNREAD = "That arrived, but I couldn’t read this page again. Pull down to see how it stands."
            private val REFUSED = 400..499

            /** Only these say that there is no code: a sign-in that ran out or too many tries say nothing about it. */
            private val NO_CODE = setOf(403, 404, 409)
            private val WAITING = setOf("pending", "countered")
        }
    }

/** What stands on the page, in short: when it differs, the page is another one. */
internal val KeptOfferDto?.mark: String?
    get() = this?.let { "${it.status}:${it.reservation?.state}:${it.reservation?.now?.mark}:${it.view?.outdated != null}" }

/**
 * The server has it, and the page keeps the title it had: by itself it wouldn't say so. Under "Checking payment" the server's own
 * line changes and says it.
 */
private fun HandoverStep.toldUnder(
    title: String?,
    now: KeptOfferDto,
): String? {
    val page = now.reservation?.now?.takeIf { it.title == title } ?: return null
    return when {
        this is HandoverStep.Problem && page.problem == null -> "You’ve told us what’s wrong."
        this == HandoverStep.HandedOver && page.handedOver?.done == true -> "You’ve told us that they have it."
        else -> null
    }
}

/** Its answer got lost, and the page has it. */
private fun HandoverStep.NewTime.arrived(
    went: HandoverWent,
    now: KeptOfferDto?,
): Boolean = went == HandoverWent.Unheard && stands(now)

/** The bank was given the card, and the server still reads as if nothing had come of it. */
private val KeptCheckoutDto?.waitsStill: Boolean
    get() = this != null && canContinue && state != "retry"

private const val SECOND = 1_000L
private const val SECONDS_CHECKING = 4_000L
private const val SECONDS_AT_DOOR = 6_000L
private const val SECONDS_ASKED = 15_000L
private const val MINUTE = 60_000L
private const val A_MOMENT = 500L

/** In how many milliseconds the page is worth another look. */
internal fun HandoverUi.nextLook(at: Instant = Instant.now()): Long {
    val now = now
    val confirm = offer?.checkout?.confirm
    // From the handover time on, whatever was said meanwhile: somebody waits at the door for "Paid".
    val atDoor =
        now != null && now.state != HandoverNowDto.PAID &&
            listOf(now.handedOver?.enabled, now.handedOver?.done, now.code?.enabled, now.problem?.enabled, confirm?.enabled)
                .any { it == true }
    val every =
        when {
            now?.state == HandoverNowDto.CHECKING || waitsForBank -> SECONDS_CHECKING
            atDoor -> SECONDS_AT_DOOR
            now?.time?.open != null -> SECONDS_ASKED
            else -> MINUTE
        }
    val next =
        listOf(confirm?.opensAt, now?.cancel?.freeUntil, now?.code?.showFrom, code?.showFrom, now?.time?.open?.expiresAt)
            .mapNotNull { gigInstant(it)?.toEpochMilli()?.minus(at.toEpochMilli()) }
            .filter { it > 0 }
            .minOrNull()
    return minOf(every, next?.plus(A_MOMENT) ?: every)
}
