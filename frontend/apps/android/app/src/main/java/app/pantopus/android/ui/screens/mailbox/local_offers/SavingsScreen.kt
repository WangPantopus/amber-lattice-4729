@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.ResultsRowDto
import app.pantopus.android.data.api.models.mailoffers.SavingsPageDto
import app.pantopus.android.data.api.models.mailoffers.SavingsPlaceDto
import app.pantopus.android.data.api.models.mailoffers.SavingsReadyDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.mail_offers.Body
import app.pantopus.android.ui.screens.businesses.mail_offers.Over
import app.pantopus.android.ui.screens.businesses.mail_offers.Quiet
import app.pantopus.android.ui.screens.businesses.mail_offers.ResultsCard
import app.pantopus.android.ui.screens.businesses.mail_offers.ResultsRow
import app.pantopus.android.ui.screens.businesses.mail_offers.Strong
import app.pantopus.android.ui.screens.businesses.mail_offers.Tiles
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SavingsUiState(
    /** The last answer stays while a newer one is read. */
    val page: SavingsPageDto? = null,
    val error: String? = null,
)

/** "Your savings": the person's own, in the server's words (`GET /api/mailbox/v2/offers/savings`). */
@HiltViewModel
class SavingsViewModel
    @Inject
    constructor(
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(SavingsUiState())
        val state: StateFlow<SavingsUiState> = _state.asStateFlow()
        private var reading: Job? = null

        fun load() {
            reading?.cancel()
            _state.update { it.copy(error = null) }
            reading =
                viewModelScope.launch {
                    when (val result = offers.savings()) {
                        is NetworkResult.Success -> _state.value = SavingsUiState(result.data)
                        is NetworkResult.Failure ->
                            _state.update { it.copy(error = result.error.moneyMessage("Couldn't add up your savings just now.")) }
                    }
                }
        }
    }

/**
 * "Your savings", from the line under the Local Offers shelf: what this person saved this year, what is ready to use, and
 * where it came from. Theirs alone: nobody else at home and no business sees it. Every amount and word is the server's.
 */
@Composable
fun SavingsScreen(
    onBack: () -> Unit,
    onOpenOffer: (deliveryId: String) -> Unit,
    onOpenBusiness: (username: String) -> Unit,
    viewModel: SavingsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var settingsHome by rememberSaveable { mutableStateOf<String?>(null) }
    // Also back from an offer, which may have been used there.
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("savings")) {
        ContentDetailTopBar(title = "Your savings", onBack = onBack)
        val page = state.page
        val error = state.error
        when {
            page != null ->
                Column(
                    modifier =
                        Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState())
                            .padding(Spacing.s4)
                            .navigationBarsPadding(),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    if (error != null) StaleLine(error, viewModel::load)
                    SavingsBody(page, onBack, onOpenOffer, onOpenBusiness, onSettings = { settingsHome = it })
                }
            error != null ->
                EmptyState(
                    icon = PantopusIcon.AlertCircle,
                    headline = "Couldn't load your savings",
                    subcopy = error,
                    ctaTitle = "Try again",
                    onCta = viewModel::load,
                    modifier = Modifier.testTag("savings.error"),
                )
            else ->
                Column(
                    Modifier.padding(Spacing.s4).testTag("savings.loading"),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    listOf(150, 220, 130).forEach { tall ->
                        Shimmer(width = 360.dp, height = tall.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                    }
                }
        }
    }
    settingsHome?.let { home ->
        HouseholdOfferSettingsSheet(
            homeId = home,
            onDismiss = {
                settingsHome = null
                viewModel.load()
            },
        )
    }
}

/** What is on screen is from before: a newer read failed. */
@Composable
private fun StaleLine(
    error: String,
    onRetry: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.testTag("savings.stale")) {
        Box(Modifier.weight(1f)) { Quiet(error) }
        TextButton(onClick = onRetry) { Text("Try again", color = PantopusColors.primary600, fontSize = 13.sp) }
    }
}

@Composable
private fun SavingsBody(
    page: SavingsPageDto,
    onBack: () -> Unit,
    onOpenOffer: (deliveryId: String) -> Unit,
    onOpenBusiness: (username: String) -> Unit,
    onSettings: (homeId: String) -> Unit,
) {
    page.year?.let { year ->
        ResultsCard(Modifier.testTag("savings.year")) {
            Over(year.label)
            Text(
                year.text,
                color = if (year.good) PantopusColors.success else PantopusColors.appText,
                fontSize = 24.sp,
                lineHeight = 31.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.testTag("savings.total"),
            )
            if (year.tiles.isNotEmpty()) Tiles(year.tiles)
        }
    }
    page.empty?.let { empty ->
        ResultsCard(Modifier.testTag("savings.empty")) {
            Over("Your savings")
            Text(empty.title, color = PantopusColors.appText, fontSize = 20.sp, lineHeight = 27.sp, fontWeight = FontWeight.Bold)
            Body(empty.body)
            // The offers are on the shelf this page was opened from.
            empty.button?.let { GhostButton(it, onBack, Modifier.fillMaxWidth().testTag("savings.seeOffers")) }
        }
    }
    if (page.ready.isNotEmpty()) ReadyCard(page.ready, onOpenOffer)
    if (page.sources.isNotEmpty()) RowsCard("Where it came from", page.sources, "savings.sources")
    if (page.places.isNotEmpty()) PlacesCard(page.places, onOpenBusiness)
    page.household?.let { household ->
        RowsCard("What you get", household.rows, "savings.household") {
            GhostButton(
                household.button,
                { onSettings(household.homeId) },
                Modifier.fillMaxWidth().testTag("savings.settings"),
            )
        }
    }
    page.off?.let { off ->
        ResultsCard(Modifier.testTag("savings.off")) {
            Strong(off.title)
            Body(off.body)
            GhostButton(off.button, { onSettings(off.homeId) }, Modifier.fillMaxWidth().testTag("savings.settings"))
        }
    }
}

@Composable
private fun RowsCard(
    title: String,
    rows: List<ResultsRowDto>,
    testTag: String,
    under: @Composable () -> Unit = {},
) {
    ResultsCard(Modifier.testTag(testTag)) {
        Over(title)
        rows.forEach { ResultsRow(it) }
        under()
    }
}

/** Coupons saved at home that can still be used, the soonest to end first; each opens its offer. */
@Composable
private fun ReadyCard(
    ready: List<SavingsReadyDto>,
    onOpenOffer: (deliveryId: String) -> Unit,
) {
    ResultsCard(Modifier.testTag("savings.ready")) {
        Over("Kept for later")
        Column {
            ready.forEachIndexed { index, offer ->
                if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
                LinkRow("savings.ready.${offer.deliveryId}", onClick = { onOpenOffer(offer.deliveryId) }) { weight ->
                    Column(modifier = weight) {
                        Text(
                            offer.title,
                            color = PantopusColors.appText,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Quiet(offer.business)
                    }
                    Text(
                        offer.endsText,
                        color = if (offer.soon) PantopusColors.warning else PantopusColors.appTextSecondary,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

/** Where the person used the most offers; one with a page opens it. */
@Composable
private fun PlacesCard(
    places: List<SavingsPlaceDto>,
    onOpenBusiness: (username: String) -> Unit,
) {
    ResultsCard(Modifier.testTag("savings.places")) {
        Over("Your places")
        Column {
            places.forEach { place ->
                val username = place.username?.takeIf { it.isNotBlank() }
                LinkRow("savings.place.${username ?: place.label}", onClick = username?.let { { onOpenBusiness(it) } }) { weight ->
                    Text(place.label, color = PantopusColors.appText, fontSize = 14.sp, lineHeight = 20.sp, modifier = weight)
                    Text(place.value, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

/** A row that opens something, with a chevron; just its words when there is nothing to open. */
@Composable
private fun LinkRow(
    testTag: String,
    onClick: (() -> Unit)?,
    content: @Composable (weight: Modifier) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
                .heightIn(min = 48.dp)
                .padding(vertical = Spacing.s2)
                .testTag(testTag),
    ) {
        content(Modifier.weight(1f))
        if (onClick != null) {
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}
