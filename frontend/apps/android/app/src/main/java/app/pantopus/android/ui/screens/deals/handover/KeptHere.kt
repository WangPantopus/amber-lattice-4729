@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
 * button of the one stands where the other's comes a moment later.
 */
@Composable
fun HandoverOr(
    routes: HandoverRoutes,
    viewModel: HandoverViewModel = hiltViewModel(),
    otherwise: @Composable () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    when {
        // One that ended while its page was open stays there and says so. Without a connection the code is there.
        ui.offer?.reservation != null || ui.turns > 0 || (ui.failed && ui.code != null) -> HandoverScreen(routes, viewModel)
        ui.isRead || ui.failed -> otherwise()
        else ->
            CarePage(title = "", onBack = routes.onBack, modifier = Modifier.testTag("handover.asking")) {
                CareRowsPlaceholder(rows = 4)
            }
    }
}

@HiltViewModel
class KeptHereViewModel
    @Inject
    constructor(
        private val handover: HandoverRepository,
    ) : ViewModel() {
        private val _kept = MutableStateFlow<KeptOfferDto?>(null)
        val kept: StateFlow<KeptOfferDto?> = _kept.asStateFlow()

        fun load(listingId: String) {
            viewModelScope.launch {
                val offers = (handover.offers(listingId) as? NetworkResult.Success)?.data ?: return@launch
                _kept.value = offers.filter { it.reservation.isOpen }.maxByOrNull { it.updatedAt.orEmpty() }
            }
        }
    }

/** What was canceled is no longer kept: another offer may be the one that matters now. */
private val KeptReservationDto?.isOpen: Boolean
    get() = this != null && now?.state != HandoverNowDto.CANCELED

/** On the seller's own listing: whom it is kept for, whether their card is held, and the way to the handover. */
@Composable
fun KeptHere(
    listingId: String,
    onOpen: (offerId: String) -> Unit,
    viewModel: KeptHereViewModel = hiltViewModel(),
) {
    val offer by viewModel.kept.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load(listingId) }
    val kept = offer?.reservation ?: return
    val now = kept.now
    DealCard(
        now?.title ?: kept.title ?: return,
        now?.warning ?: now?.line ?: kept.line,
        Modifier.testTag("listingDetail.kept"),
        tone = toneOf(now?.state, isSeller = true).takeIf { now != null } ?: DealTone.Plain,
        onClick = { offer?.id?.let(onOpen) },
        live = true,
    ) { DealBadge(offer?.badge) }
}
