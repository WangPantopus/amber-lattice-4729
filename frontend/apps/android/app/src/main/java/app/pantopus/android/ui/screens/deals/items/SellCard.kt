@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealTone
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether Pantopus handles the offers of one listing, for its seller's own page of it. */
@HiltViewModel
class SellCardViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val thing = saved.thing()
        val on: StateFlow<Boolean> = switches.itemDealsOn
        private val _inbox = MutableStateFlow<OfferInboxDto?>(null)
        val inbox: StateFlow<OfferInboxDto?> = _inbox.asStateFlow()

        fun load() {
            if (!switches.itemDealsOn.value) return
            viewModelScope.launch { (items.inbox(thing) as? NetworkResult.Success)?.let { _inbox.value = it.data } }
        }
    }

/** The ways of "Sell with Pantopus". */
class SellRoutes(
    val onSell: () -> Unit,
    val onDeal: (dealId: String) -> Unit,
)

/** On the seller's own listing (29B): the way in, or what runs now. */
@Composable
internal fun SellCardHere(
    routes: SellRoutes,
    viewModel: SellCardViewModel = hiltViewModel(),
) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    val inbox by viewModel.inbox.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    if (on) inbox?.let { SellCard(it, routes) }
}

@Composable
internal fun SellCard(
    inbox: OfferInboxDto,
    routes: SellRoutes,
) {
    val deal = inbox.deal?.takeIf { it.state != DealPageResponse.OVER }
    when {
        inbox.status !in STANDING -> Unit
        deal != null -> {
            // On a private match it only compares: each offer is answered by hand.
            val isPrivate = inbox.ref?.isPrivate == true
            val does = if (isPrivate) "Pantopus compares your offers" else "Pantopus handles your offers"
            val pick = (inbox.recommendation?.line ?: inbox.noPick).takeIf { isPrivate }
            DealCard(
                if (deal.state == DealPageResponse.ON) does else "Paused: $does",
                pick ?: "See what it does, change it or stop it.",
                Modifier.testTag("sell.running"),
                tone = DealTone.Info,
                onClick = { routes.onDeal(deal.id) },
            )
        }
        // Something free has no minimum to keep, and no prices to compare. A private match says "Free" where a listing says nothing.
        inbox.status in TAKING && inbox.askingLine?.startsWith("Free") == false ->
            DealCard(
                "Sell with Pantopus",
                "Set a private minimum and let me compare offers. You accept.",
                Modifier.testTag("sell.card"),
                tone = DealTone.Info,
                onClick = routes.onSell,
            )
    }
}

/** Offers can still come: a listing, or a private match. */
private val TAKING = setOf("active", "routing", "offers_ready")
private val STANDING = TAKING + "pending_pickup"
