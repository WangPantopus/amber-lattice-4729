@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HandoverDto
import app.pantopus.android.data.api.models.deals.HeldItemDto
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealTone
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * A thing that is kept for a buyer (docs/product/deal-agent/09-commitment-contract.md, section 5; drawings 58 and 83), on the
 * pages it already has. All of it is what the server sent; without `deal_reserve` nothing of this is there.
 */

/** For the buyer after the seller's yes (83A): what is kept until when, and what becomes of it. Its button is the page's. */
@Composable
internal fun HeldForBuyer(
    held: HeldItemDto,
    onHandover: () -> Unit,
) = DealGroup(Modifier.testTag("held.buyer")) {
    DealCard(held.title, listOfNotNull(held.lead, held.line).joinToString(". ") { it.trimEnd('.') } + ".", Modifier.testTag("held.title"))
    held.now?.let { HandoverWay(it, onHandover) }
    held.pay?.let { pay ->
        pay.line?.let { DealCard(it, pay.note, Modifier.testTag("held.pay"), tone = DealTone.Warn) }
        pay.other?.let { other -> Opens(other.label, other.line.orEmpty(), "held.otherWays") }
    }
    held.beforeHold?.let { DealNote(it, Modifier.testTag("held.beforeHold")) }
    held.whatHappens?.let { DealCard(it.title, it.line, Modifier.testTag("held.whatHappens")) }
    held.othersSee?.let { DealCard(it.title, it.line, Modifier.testTag("held.othersSee")) }
}

/** To the page where it changes hands, with where that stands. */
@Composable
internal fun HandoverWay(
    now: HandoverDto,
    onOpen: () -> Unit,
) {
    val tone =
        when (now.state) {
            HandoverDto.PAID -> DealTone.Good
            HandoverDto.HELD -> DealTone.Info
            else -> DealTone.Warn
        }
    DealCard(now.title, now.line, Modifier.testTag("held.handover"), tone = tone, onClick = onOpen, live = true)
}

/** A quiet row that says what is missing then, before anybody chooses it. */
@Composable
private fun Opens(
    label: String,
    line: String,
    tag: String,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    DealNoteAction(null, label, { open = !open }, Modifier.testTag(tag), arrow = !open)
    if (open) DealNote(line)
}

/** What a seller reads on their own pages while the thing is kept: read beside the offer, whose list doesn't have it. */
@HiltViewModel
class HeldItemViewModel
    @Inject
    constructor(
        private val offers: ListingOffersRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val listingId: String = checkNotNull(saved["listingId"])
        private val _kept = MutableStateFlow<ListingOfferDto?>(null)
        val kept: StateFlow<ListingOfferDto?> = _kept.asStateFlow()

        fun load() {
            viewModelScope.launch {
                val all = (offers.listOffers(listingId) as? NetworkResult.Success)?.data?.offers ?: return@launch
                _kept.value = all.firstOrNull { it.reservation != null }
            }
        }
    }

/** For the seller (58B): for whom it is reserved, and the way to the handover once a card is held. False: there is nothing of it. */
@Composable
internal fun HeldForSeller(
    /** Null: whichever it is, on the listing's own page. */
    offerId: String?,
    onHandover: (offerId: String) -> Unit,
    viewModel: HeldItemViewModel = hiltViewModel(),
): Boolean {
    val kept by viewModel.kept.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val offer = kept?.takeIf { offerId == null || it.id == offerId } ?: return false
    val held = offer.reservation ?: return false
    DealGroup(Modifier.testTag("held.seller")) {
        held.now?.warning?.let { DealCard(it, null, Modifier.testTag("held.warning"), tone = DealTone.Warn) }
        if (held.title.isNotBlank()) DealCard(held.title, held.line, Modifier.testTag("held.title"))
        held.now?.let { now -> HandoverWay(now) { onHandover(offer.id) } }
    }
    return true
}
