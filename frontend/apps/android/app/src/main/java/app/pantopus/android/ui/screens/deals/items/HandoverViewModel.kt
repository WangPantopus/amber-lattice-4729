@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HandoverDto
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.deals.HandoverCodeStore
import app.pantopus.android.data.deals.HandoverRepository
import app.pantopus.android.data.deals.HandoverRepository.Step
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.DealWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.OffsetDateTime
import javax.inject.Inject

/** What is open over the page. */
enum class HandoverAsk { Confirm, Cancel, Problem, ShowCode, TypeCode, StillHave, HandedOver, DontHave }

data class HandoverUi(
    val title: String = "",
    val offer: ListingOfferDto? = null,
    /** They sell it; else they buy it. */
    val sells: Boolean = false,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** What the buyer looked at. It stays on the phone. */
    val ticks: Set<String> = emptySet(),
    val asking: HandoverAsk? = null,
    val busy: HandoverAsk? = null,
    /** Right after a step the buttons rest. */
    val held: Boolean = false,
    /** What the last step answered, in the page's own place: being second is no failure. */
    val said: String? = null,
    /** The buyer's code, on this phone. */
    val code: HandoverCodeStore.Code? = null,
    // What is chosen on an open sheet.
    val reason: Int? = null,
    val what: String? = null,
    val hasIt: Boolean? = null,
    val typed: String = "",
) {
    val now: HandoverDto? get() = offer?.reservation?.now
    val confirm: ListingConfirmDto? get() = offer?.checkout?.confirm
    val isFree: Boolean get() = busy == null && !held
    val otherName: String
        get() = (if (sells) offer?.buyer?.displayName else offer?.seller?.displayName)?.substringBefore(' ')?.ifBlank { null } ?: "them"

    override fun toString(): String = "HandoverUi"
}

/**
 * A thing changes hands while the buyer's card is held for it (docs/product/deal-agent/09-commitment-contract.md, section 5.1):
 * one page for both, each with their own words. Every step is the server's to answer; "Paid" is only what it says.
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LongParameterList")
class HandoverViewModel
    @Inject
    constructor(
        private val steps: HandoverRepository,
        private val offers: ListingOffersRepository,
        private val listings: ListingsRepository,
        private val codes: HandoverCodeStore,
        private val auth: AuthRepository,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val listingId: String = checkNotNull(saved[LISTING_KEY])
        val offerId: String = checkNotNull(saved[OFFER_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(HandoverUi(ticks = saved.get<ArrayList<String>>(TICKS).orEmpty().toSet()))
        val ui: StateFlow<HandoverUi> = _ui.asStateFlow()
        private var following: Job? = null

        /** Read when it opens and on return, every few seconds while a payment is checked, and else once a minute. */
        fun follow() {
            following?.cancel()
            following =
                viewModelScope.launch {
                    while (isActive) {
                        if (_ui.value.busy == null) read()
                        delay(if (_ui.value.now?.isChecking == true) CHECKING_MS else A_MINUTE)
                    }
                }
        }

        fun unfollow() {
            following?.cancel()
        }

        private suspend fun read() {
            val me = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id
            if (_ui.value.title.isEmpty()) {
                (listings.detail(listingId) as? NetworkResult.Success)?.data?.listing?.let { listing ->
                    _ui.update { it.copy(title = listing.title.orEmpty(), sells = listing.userId == me) }
                }
            }
            val all = (offers.listOffers(listingId) as? NetworkResult.Success)?.data?.offers
            val offer = all?.firstOrNull { it.id == offerId }
            _ui.update {
                it.copy(
                    loading = false,
                    failed = all == null && it.offer == null,
                    offer = if (all == null) it.offer else offer,
                    sells = offer?.sellerId?.let { seller -> seller == me } ?: it.sells,
                )
            }
            readCode(isRead = all != null)
        }

        /** The code comes as soon as there is a hold, to be on the phone at a door without a connection; and it goes with the hold. */
        private suspend fun readCode(isRead: Boolean) {
            val now = _ui.value
            if (now.sells) return
            val confirm = now.confirm
            val terms = confirm?.terms
            if (!isRead) {
                if (now.code == null) codes.read(offerId, null)?.let { kept -> _ui.update { it.copy(code = kept) } }
                return
            }
            if (confirm == null || terms == null || now.now?.code?.fetch != true) {
                if (now.now?.state in ENDED || now.now == null) codes.forget(offerId)
                _ui.update { it.copy(code = null) }
                return
            }
            val kept = codes.read(offerId, terms)
            val fresh =
                kept ?: (steps.code(listingId, offerId, confirm) as? NetworkResult.Success)?.data?.let { answer ->
                    HandoverCodeStore.Code(answer.code, answer.showFrom, answer.warning, terms).also { codes.keep(offerId, it) }
                }
            _ui.update { it.copy(code = fresh) }
        }

        private val ListingConfirmDto.terms: String? get() = termsKey?.let { "$totalCents:$it" }

        // ---- what is open ----

        fun ask(what: HandoverAsk) {
            if (_ui.value.isFree) _ui.update { it.copy(asking = what, said = null, reason = null, what = null, hasIt = null, typed = "") }
        }

        fun close() = _ui.update { it.copy(asking = null) }

        fun tick(key: String) {
            val ticks = _ui.value.ticks.let { if (key in it) it - key else it + key }
            saved[TICKS] = ArrayList(ticks)
            _ui.update { it.copy(ticks = ticks) }
        }

        fun chooseReason(at: Int) = _ui.update { it.copy(reason = at) }

        fun chooseProblem(key: String) =
            // These two say by themselves that they don't have it.
            _ui.update { it.copy(what = key, hasIt = if (key in WITHOUT_IT) false else it.hasIt) }

        fun chooseHasIt(has: Boolean) = _ui.update { it.copy(hasIt = has) }

        fun type(code: String) = _ui.update { it.copy(typed = code.filter(Char::isDigit).take(DIGITS)) }

        // ---- the steps ----

        /** The buyer's own word that they have it, for exactly what was read. Only this, and the code they give, charges the card. */
        fun confirm() {
            val confirm = _ui.value.confirm ?: return
            step(HandoverAsk.Confirm) {
                val answer = offers.confirmReceived(listingId, offerId, confirm)
                // A charge that didn't go through has another code.
                if (answer is NetworkResult.Failure) codes.forget(offerId)
                answer
            }
        }

        fun cancel(reason: String?) = step(HandoverAsk.Cancel) { steps.letGo(listingId, offerId, reason) }

        fun report() {
            val now = _ui.value
            val what = now.what ?: return
            val hasIt = now.hasIt ?: return
            step(HandoverAsk.Problem) { steps.problem(listingId, offerId, what, hasIt) }
        }

        fun confirmCode() {
            val typed = _ui.value.typed.takeIf { it.length == DIGITS } ?: return
            step(HandoverAsk.TypeCode) { steps.confirmCode(listingId, offerId, typed) }
        }

        fun stillHave() = step(HandoverAsk.StillHave) { steps.say(listingId, offerId, Step.StillHave) }

        fun handedOver() = step(HandoverAsk.HandedOver) { steps.say(listingId, offerId, Step.HandedOver) }

        fun dontHave() = step(HandoverAsk.DontHave) { steps.say(listingId, offerId, Step.DontHave) }

        /**
         * One step, and the page as it is after it. What happened stands at the top of the page, in the server's words; only a
         * refusal is said besides, and a wrong code keeps its field open.
         */
        private fun step(
            what: HandoverAsk,
            send: suspend () -> NetworkResult<*>,
        ) {
            if (!_ui.value.isFree) return
            _ui.update { it.copy(busy = what, said = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val error = (send() as? NetworkResult.Failure)?.error
                    read()
                    val words = error?.let { if (it.isUnheard) UNHEARD else it.message }
                    val stays = what == HandoverAsk.TypeCode && error is NetworkError.ClientError
                    _ui.update { it.copy(busy = null, held = true, said = words, asking = what.takeIf { stays }) }
                    delay(HOLD)
                    _ui.update { it.copy(held = false) }
                }
            }
        }

        companion object {
            const val LISTING_KEY = "listingId"
            const val OFFER_KEY = "offerId"
            const val DIGITS = 6
            private const val TICKS = "handover.ticks"
            private const val CHECKING_MS = 4_000L
            private const val A_MINUTE = 60_000L
            private const val HOLD = 1_200L
            private const val UNHEARD = "${DealWords.UNHEARD} This page shows how it stands."
            private val WITHOUT_IT = setOf("no_show", "not_received")
            private val ENDED = setOf(HandoverDto.PAID, HandoverDto.CANCELED, "hold_ended")
        }
    }

/** Whether the code may be shown now, also without asking the server. */
internal val HandoverCodeStore.Code.isOpen: Boolean
    get() = showFrom?.let { at -> runCatching { OffsetDateTime.parse(at) }.getOrNull()?.isBefore(OffsetDateTime.now()) } != false
