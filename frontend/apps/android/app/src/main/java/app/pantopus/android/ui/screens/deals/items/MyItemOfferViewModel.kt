@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.HandoverRepository
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.DealWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

enum class MyOfferStep { Keep, TakeBack, Agree, Finish, Release }

data class MyItemOfferUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val listing: ListingDto? = null,
    /** Their offer that still stands; null with [listing]: there is none any more. */
    val offer: ListingOfferDto? = null,
    val busy: MyOfferStep? = null,
    val held: Boolean = false,
    /** The step that is asked about first. */
    val asking: MyOfferStep? = null,
    val problem: String? = null,
    /** "That’s $240, over the $230 you said you’d pay.": theirs alone, and asked once more. */
    val overLimit: String? = null,
) {
    val isFree: Boolean get() = busy == null && !held

    override fun toString(): String = "MyItemOfferUi"
}

internal val ListingOfferDto.isAccepted: Boolean get() = status == "accepted"
internal val ListingOfferDto.isCountered: Boolean get() = status == "countered"

/** Waiting, answered with another price, or accepted. */
internal val ListingOfferDto.stands: Boolean get() = status == "pending" || isCountered || isAccepted

/** "$365", or null for something free. */
internal val ListingOfferDto.price: String? get() = view?.totalCents?.takeIf { it > 0 }?.let(::inDollars)

/** What the seller asks for instead: "$400". */
internal val ListingOfferDto.counterPrice: String get() = inDollars(Math.round((counterAmount ?: 0.0) * 100).toInt())

/**
 * A buyer's own offer on an item, wherever it stands (docs/product/deal-agent/07-items-contract.md, sections 3.4 and 5):
 * waiting, answered with another price, corrected under it by the seller, or accepted.
 */
@HiltViewModel
class MyItemOfferViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val offers: ListingOffersRepository,
        private val listings: ListingsRepository,
        private val auth: AuthRepository,
        private val switches: DealSwitches,
        private val handover: HandoverRepository,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        val listingId: String = checkNotNull(saved[LISTING_KEY])
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(MyItemOfferUi())
        val ui: StateFlow<MyItemOfferUi> = _ui.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        fun load() {
            if (_ui.value.busy != null) return
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch { read() }
        }

        /** Their own offers, newest reading; null when it couldn't be read. */
        private suspend fun read(): List<ListingOfferDto>? {
            val me = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id
            val listing = (listings.detail(listingId) as? NetworkResult.Success)?.data?.listing
            val mine =
                (offers.listOffers(listingId) as? NetworkResult.Success)?.data?.offers?.filter { (it.buyerId ?: it.buyer?.id) == me }
            if (listing?.item == null) switches.refresh()
            _ui.update { now ->
                now.copy(
                    loading = false,
                    failed = (mine == null || listing == null) && now.listing == null,
                    listing = listing ?: now.listing,
                    offer = if (mine == null) now.offer else mine.firstOrNull { it.stands },
                )
            }
            return mine
        }

        fun ask(what: MyOfferStep) {
            if (_ui.value.isFree) _ui.update { it.copy(asking = what, problem = null) }
        }

        fun dontAsk() = _ui.update { it.copy(asking = null) }

        fun yes() {
            when (_ui.value.asking) {
                MyOfferStep.TakeBack -> takeBack()
                MyOfferStep.Finish -> finish()
                MyOfferStep.Release -> release()
                MyOfferStep.Agree -> agree(overLimit = true)
                else -> dontAsk()
            }
        }

        fun keep() {
            val offer = _ui.value.offer ?: return
            val version = offer.view?.outdated?.factsVersion ?: return
            step(MyOfferStep.Keep, "Your offer stays as it is.", went = { it?.stands == true && it.view?.outdated == null }) {
                items.reviewOffer(listingId, offer.id, version, keep = true)
            }
        }

        private fun takeBack() {
            val offer = _ui.value.offer ?: return
            val version = offer.view?.outdated?.factsVersion
            step(MyOfferStep.TakeBack, "Withdrawn.", went = { it != null && !it.stands }) {
                if (offer.isAccepted && version != null) {
                    items.reviewOffer(listingId, offer.id, version, keep = false)
                } else {
                    offers.withdraw(listingId, offer.id)
                }
            }
        }

        /** Nothing is held yet: it is on sale again, and nobody is asked why. */
        private fun release() {
            val offer = _ui.value.offer ?: return
            step(MyOfferStep.Release, "Released.", went = { it != null && !it.stands }) { handover.letGo(listingId, offer.id, null) }
        }

        /** A yes to the seller's other price, for the offer that was read. Over their own limit it is asked once more (63B). */
        fun agree(overLimit: Boolean = false) {
            val offer = _ui.value.offer ?: return
            step(MyOfferStep.Agree, "You agreed on ${offer.counterPrice}.", went = { it?.isAccepted == true }) {
                offers.accept(listingId, offer.id, offer.view?.termsKey, overLimit)
            }
        }

        /** They have it: their held card is charged for exactly what was read, or a sale without a card is done. */
        private fun finish() {
            val offer = _ui.value.offer ?: return
            val confirm: ListingConfirmDto? = offer.checkout?.confirm
            val said = confirm?.let { "Paid ${inDollars(it.totalCents)}. It’s yours." } ?: "Done. It’s yours."
            step(MyOfferStep.Finish, said, went = { it?.status == "completed" }) {
                if (confirm == null) offers.finishSale(listingId, offer.id) else offers.confirmReceived(listingId, offer.id, confirm)
            }
        }

        /** One step: said only once the server said it, or once the offer as it is now shows it. */
        private fun step(
            what: MyOfferStep,
            said: String,
            went: (ListingOfferDto?) -> Boolean,
            send: suspend () -> NetworkResult<*>,
        ) {
            val id = _ui.value.offer?.id
            if (!_ui.value.isFree) return
            _ui.update { it.copy(busy = what, asking = null, problem = null) }
            viewModelScope.launch {
                val error = (send() as? NetworkResult.Failure)?.error
                val mine = read()
                val refused = error is NetworkError.ClientError || error is NetworkError.Forbidden || error == NetworkError.NotFound
                val done = error == null || (!refused && mine != null && went(mine.firstOrNull { it.id == id }))
                if (done) _toast.value = ToastMessage(said, ToastKind.Success)
                val over = error?.takeIf { it.dealCode == OVER_LIMIT }?.message
                val problem = if (done || over != null) null else error?.message.takeIf { refused } ?: DealWords.UNHEARD
                _ui.update { it.copy(busy = null, held = true, problem = problem, overLimit = over, asking = what.takeIf { over != null }) }
                delay(HOLD)
                _ui.update { it.copy(held = false) }
            }
        }

        fun toastShown() {
            _toast.value = null
        }

        companion object {
            const val LISTING_KEY = "listingId"
            private const val HOLD = 1_500L
            private const val OVER_LIMIT = "OVER_LIMIT"
        }
    }
