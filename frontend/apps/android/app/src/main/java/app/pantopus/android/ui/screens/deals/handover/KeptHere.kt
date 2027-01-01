@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.KeptOfferDto
import app.pantopus.android.data.api.models.deals.KeptReservationDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.HandoverCodeStore
import app.pantopus.android.data.deals.HandoverRepository
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.settings.rules.CarePage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * An offer's page at the address it always had: once the server says that the item is kept for its buyer, this is where it
 * stands and what can be done; [otherwise] is the page as it was. Nothing of either is drawn before that is known, so that no
 * button of the one stands where the other's comes a moment later. [otherwise] is also where a buyer looks at what the seller
 * corrected, and keeps their offer or withdraws it: `looked` is called once they have.
 */
@Composable
fun HandoverOr(
    routes: HandoverRoutes,
    viewModel: HandoverViewModel = hiltViewModel(),
    otherwise: @Composable (looked: () -> Unit) -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var looks by rememberSaveable { mutableStateOf(false) }
    val mine =
        remember(routes) {
            HandoverRoutes(
                routes.onBack,
                routes.onListing,
                routes.onMessage,
                onLookAgain = { looks = true },
                onReceipt = routes.onReceipt,
                onHours = routes.onHours,
            )
        }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val looked = {
        looks = false
        viewModel.load()
    }
    when {
        // Nothing can be paid before that. With a card held the handover stays, where something wrong can be said too, and leads here.
        ui.isCorrected && (looks || ui.isBeforeTheHold) -> otherwise(looked)
        // One that ended while its page was open stays there and says so. One that couldn't be read is never drawn as the older
        // page, which knows nothing of a held card.
        ui.offer?.reservation != null || ui.offer?.receipt != null || ui.turns > 0 || ui.failed -> HandoverScreen(mine, viewModel)
        ui.isRead -> otherwise(looked)
        else ->
            CarePage(title = "", onBack = routes.onBack, modifier = Modifier.testTag("handover.asking")) {
                CareRowsPlaceholder(rows = 4)
            }
    }
}

@HiltViewModel
class CodeHereViewModel
    @Inject
    constructor(
        private val codes: HandoverCodeStore,
    ) : ViewModel() {
        private val _isHere = MutableStateFlow(false)
        val isHere: StateFlow<Boolean> = _isHere.asStateFlow()

        fun look(listingId: String) {
            viewModelScope.launch { _isHere.value = codes.read(listingId) != null }
        }
    }

/** On a listing that can't be read: the buyer may stand at the door, and their code is on this phone. */
@Composable
fun CodeHere(
    listingId: String,
    onOpen: () -> Unit,
    viewModel: CodeHereViewModel = hiltViewModel(),
) {
    val isHere by viewModel.isHere.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.look(listingId) }
    if (!isHere) return
    DealCard(
        "Your code for the seller is on this phone",
        "Open it when you’re at the door.",
        Modifier.testTag("listingDetail.codeHere"),
        tone = DealTone.Info,
        onClick = onOpen,
    )
}

@HiltViewModel
class KeptHereViewModel
    @Inject
    constructor(
        private val handover: HandoverRepository,
    ) : ViewModel() {
        private val _kept = MutableStateFlow<KeptOfferDto?>(null)
        val kept: StateFlow<KeptOfferDto?> = _kept.asStateFlow()
        private val _hasBadge = MutableStateFlow<Boolean?>(null)

        /** Whether its badge stands here; null until that is known. */
        val hasBadge: StateFlow<Boolean?> = _hasBadge.asStateFlow()

        fun load(listingId: String) {
            viewModelScope.launch {
                (handover.offers(listingId) as? NetworkResult.Success)?.data?.let { offers ->
                    // What goes on comes first. Without that, what became of the last one, as on the iPhone: its time may have
                    // ended after the seller gave the item away.
                    val open = offers.filter { it.reservation.isOpen }
                    _kept.value = open.ifEmpty { offers.filter { it.reservation?.now != null } }.maxByOrNull { it.updatedAt.orEmpty() }
                }
                _hasBadge.value = _kept.value?.badge != null
            }
        }
    }

/** What was canceled is no longer kept: where there is another offer, that is the one that matters now. */
private val KeptReservationDto?.isOpen: Boolean
    get() = this != null && now?.state != HandoverNowDto.CANCELED

/** On the seller's own listing: whom it is kept for, whether their card is held, and the way to the handover. */
@Composable
fun KeptHere(
    listingId: String,
    onOpen: (offerId: String) -> Unit,
    /** Whether this card has the server's badge: then the page says nothing of its own about how it stands. */
    onBadge: (Boolean) -> Unit,
    viewModel: KeptHereViewModel = hiltViewModel(),
) {
    val offer by viewModel.kept.collectAsStateWithLifecycle()
    val hasBadge by viewModel.hasBadge.collectAsStateWithLifecycle()
    LaunchedEffect(hasBadge) { hasBadge?.let(onBadge) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load(listingId) }
    val kept = offer?.reservation ?: return
    val now = kept.now
    // What waits for this seller's answer comes first: a notice about it opens here.
    val asked = now?.time?.open?.takeUnless { it.mine }
    DealCard(
        asked?.title ?: now?.title ?: kept.title ?: return,
        asked?.hours ?: now?.warning ?: now?.line ?: kept.line,
        Modifier.testTag("listingDetail.kept"),
        tone = toneOf(now?.state, isSeller = true).takeIf { now != null } ?: DealTone.Plain,
        onClick = { offer?.id?.let(onOpen) },
        live = true,
    ) { DealBadge(offer?.badge) }
}
