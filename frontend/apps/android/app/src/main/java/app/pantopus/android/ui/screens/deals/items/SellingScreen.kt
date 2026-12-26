@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.InboxOfferDto
import app.pantopus.android.data.api.models.deals.SellingDto
import app.pantopus.android.data.api.models.deals.SellingItemDto
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.AudienceLabel
import app.pantopus.android.ui.screens.deals.BigPrice
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.ThingPhoto
import app.pantopus.android.ui.screens.deals.WhyThisOne
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SellingUi(
    val page: SellingDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
) {
    override fun toString(): String = "SellingUi"
}

/**
 * Everything a person sells, public and private together (docs/product/deal-agent/08-private-matches-contract.md, section 5).
 * It only reads: an answer is given on the offer itself, and goes to the service that owns it.
 */
@HiltViewModel
class SellingViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val switches: DealSwitches,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(SellingUi())
        val ui: StateFlow<SellingUi> = _ui.asStateFlow()
        private var reading: Job? = null

        fun load() {
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading =
                viewModelScope.launch {
                    when (val answer = items.selling()) {
                        is NetworkResult.Success -> _ui.update { SellingUi(answer.data, loading = false) }
                        is NetworkResult.Failure -> {
                            if (answer.error == NetworkError.NotFound) switches.refresh()
                            // What was read stays while it can't be read again.
                            _ui.update { it.copy(loading = false, failed = it.page == null) }
                        }
                    }
                }
        }
    }

/** The ways from the one inbox. */
class SellingRoutes(
    val onBack: () -> Unit,
    /** The page of a thing, whichever kind it is. */
    val onThing: (ThingRefDto) -> Unit,
    /** One offer on it. */
    val onOffer: (ThingRefDto, offerId: String) -> Unit,
    val onSellSomething: () -> Unit,
)

/** The one inbox (40): both kinds, what waits for an answer first, in the server's order. No list has a yes in it. */
@Composable
fun SellingScreen(
    routes: SellingRoutes,
    viewModel: SellingViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val page = ui.page
    CarePage(
        title = "Selling",
        onBack = routes.onBack,
        modifier = Modifier.testTag("selling.page"),
        pull = rememberCarePull(ui.loading, viewModel::load),
        footer = page?.let { { DealFooter(DealAction("Sell something", routes.onSellSomething, tag = "selling.new")) } },
    ) {
        when {
            page != null -> {
                page.countLine?.let { DealHeading(it, Modifier.testTag("selling.count")) }
                page.empty?.let { DealCard(it.title, it.line, Modifier.testTag("selling.empty")) }
                page.items.forEach { item -> key(item.ref.key) { SellingItem(item, routes) } }
            }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
}

private val CARD = RoundedCornerShape(14.dp)

/** One thing, who can see it, and its offers under it. */
@Composable
private fun SellingItem(
    item: SellingItemDto,
    routes: SellingRoutes,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, CARD)
            .testTag("selling.item.${item.ref.id}"),
) {
    ThingRow(item) { routes.onThing(item.ref) }
    item.noPick?.let { DealCard(it, null, Modifier.padding(horizontal = 12.dp).padding(bottom = 12.dp), tone = DealTone.Warn) }
    item.offers.forEach { offer ->
        CareRowDivider(startsAtWords = false)
        val stands = offer.id == item.recommendation?.offerId
        SellingOffer(offer, stands) { routes.onOffer(item.ref, offer.id) }
        if (stands) WhyThisOne(item.recommendation?.line, Modifier.padding(horizontal = 14.dp).testTag("selling.why"))
    }
}

@Composable
private fun ThingRow(
    item: SellingItemDto,
    onOpen: () -> Unit,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
    Box(modifier = Modifier.size(56.dp).clip(RoundedCornerShape(10.dp))) { ThingPhoto(item.photo, Modifier.fillMaxSize()) }
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        AudienceLabel(item.audienceLine, isPrivate = item.ref.isPrivate)
        Text(
            item.title,
            fontSize = 17.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        listOfNotNull(item.askingLine, item.statusLine).joinToString(" · ").ifEmpty { null }?.let { Said(it) }
        // With offers under it, each has its own.
        DealBadge(item.badge.takeIf { item.offers.isEmpty() }, Modifier.padding(top = 3.dp))
    }
    PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
}

/** One offer. On a private match it has no face, no name and no message: "A verified neighbor · about 2 mi". */
@Composable
private fun SellingOffer(
    offer: InboxOfferDto,
    /** The one Pantopus would accept. */
    stands: Boolean,
    onOpen: () -> Unit,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .background(if (stands) PantopusColors.primary50 else PantopusColors.appSurface)
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}
            .heightIn(min = 56.dp)
            .padding(horizontal = 14.dp, vertical = 11.dp)
            .testTag("selling.offer.${offer.id}"),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
) {
    // The price first, then where it stands, when, and who (17-founder-review.md, 2.2).
    val card = offer.card ?: cardFrom(offer.title, offer.line)
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        BigPrice(card.price, card.priceNote)
        // What they receive stands right under what the buyer pays (17-founder-review.md, 1.5).
        offer.leaves?.let { Said(it, PantopusColors.primary700, bold = true) }
        card.difference?.let { Said(it, PantopusColors.success, bold = true) }
        // The price above is theirs; what was asked back stands beside where that is.
        offer.askedInstead?.let { Said(it, PantopusColors.appText, bold = true) }
        DealBadge(offer.badge)
        (card.whenLine ?: offer.line)?.let { Said(it, PantopusColors.appText) }
        card.completeLine?.takeIf { it != offer.line }?.let { Said(it) }
        Said(offer.whoLine ?: offer.buyer?.name ?: "Someone")
        if (offer.outdated != null) Said("They have to look at what you corrected first.", PantopusColors.warning, bold = true)
        offer.noteLine?.let { Said(it, PantopusColors.warning, bold = true) }
        (offer.note ?: offer.heldLine)?.takeIf { offer.isTaken }?.let { Said(it) }
    }
    PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
}

@Composable
private fun Said(
    text: String,
    color: Color = PantopusColors.appTextSecondary,
    bold: Boolean = false,
) = Text(text, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = if (bold) FontWeight.SemiBold else null, color = color)
