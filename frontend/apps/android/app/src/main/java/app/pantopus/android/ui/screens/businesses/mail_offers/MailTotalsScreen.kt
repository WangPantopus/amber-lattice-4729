@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.MailSummaryCardDto
import app.pantopus.android.data.api.models.mailoffers.MailTotalsCardDto
import app.pantopus.android.data.api.models.mailoffers.MailTotalsPageDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.businesses.orders.OrderingSettingsViewModel
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Which days the totals add up. */
enum class TotalsPeriod(
    val key: String,
    val label: String,
    val title: String,
) {
    Ninety("90", "90 days", "90-day totals"),
    All("all", "All time", "All-time totals"),
}

data class MailTotalsUiState(
    val period: TotalsPeriod = TotalsPeriod.Ninety,
    /** What was read for each; the last answer stays while a newer one is read. */
    val pages: Map<TotalsPeriod, MailTotalsPageDto> = emptyMap(),
    /** Why the days on screen couldn't be read. */
    val error: String? = null,
) {
    val page: MailTotalsPageDto? get() = pages[period]
}

/** A business's mail added up, for 90 days or all time, in the server's words (`GET …/mail-campaigns/totals`). */
@HiltViewModel
class MailTotalsViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val offers: MailOffersRepository,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(MailCampaignComposerViewModel.BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow(MailTotalsUiState())
        val state: StateFlow<MailTotalsUiState> = _state.asStateFlow()

        fun load() {
            val period = _state.value.period
            _state.update { it.copy(error = null) }
            viewModelScope.launch {
                val result = offers.mailTotals(businessId, period.key)
                _state.update {
                    when (result) {
                        is NetworkResult.Success ->
                            it.copy(pages = it.pages + (period to result.data), error = if (it.period == period) null else it.error)
                        // Only for the days still on screen.
                        is NetworkResult.Failure ->
                            if (it.period == period) {
                                it.copy(error = mailOffersMessage(result.error, "Couldn't add up your mail just now."))
                            } else {
                                it
                            }
                    }
                }
            }
        }

        fun choose(period: TotalsPeriod) {
            if (_state.value.period == period) return
            _state.update { it.copy(period = period) }
            load()
        }
    }

/**
 * 90-day and all-time totals, from Mail & Offers: who is new, who came back, one pattern and when people open. Every word
 * and number is the server's; nothing is worked out here. "Start a … draft" opens a new coupon of that kind.
 */
@Composable
fun MailTotalsScreen(
    businessName: String,
    access: MailOffersAccess,
    onBack: () -> Unit,
    onOpenCampaign: (campaignId: String) -> Unit,
    viewModel: MailTotalsViewModel = hiltViewModel(),
    composer: MailCampaignComposerViewModel = hiltViewModel(),
    ordering: OrderingSettingsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("mailTotals")) {
        ContentDetailTopBar(title = state.period.title, onBack = onBack)
        Column(
            modifier =
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(Spacing.s4)
                    .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            MoneySegmented(
                options = TotalsPeriod.entries.map { it.label },
                selectedIndex = state.period.ordinal,
                onSelect = { viewModel.choose(TotalsPeriod.entries[it]) },
                testTagPrefix = "mailTotals.period",
            )
            val page = state.page
            val error = state.error
            when {
                page != null -> {
                    if (error != null) StaleLine(error, viewModel::load)
                    TotalsBody(page, onNewDraft = if (access.manages) composer::openWith else null)
                }
                error != null ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load your totals",
                        subcopy = error,
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("mailTotals.error"),
                    )
                else ->
                    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("mailTotals.loading")) {
                        listOf(90, 170, 260, 150).forEach { tall ->
                            Shimmer(width = 360.dp, height = tall.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                        }
                    }
            }
        }
    }
    MailComposerHost(
        businessName = businessName,
        composer = composer,
        ordering = ordering,
        setsOrdering = access.setsOrdering,
        onClosed = {},
        onMade = { made -> if (made != null) onOpenCampaign(made) },
    )
}

/** The totals on screen are from before: a newer read failed. */
@Composable
private fun StaleLine(
    error: String,
    onRetry: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.testTag("mailTotals.stale")) {
        Box(Modifier.weight(1f)) { Quiet(error) }
        TextButton(onClick = onRetry) { Text("Try again", color = PantopusColors.primary600, fontSize = 13.sp) }
    }
}

@Composable
private fun TotalsBody(
    page: MailTotalsPageDto,
    /** Starts a coupon of a kind; null for someone who can't write one. */
    onNewDraft: ((kind: String) -> Unit)?,
) {
    ResultsCard(Modifier.testTag("mailTotals.happened")) {
        Answer(page.happened.text)
        page.happened.note?.let { Quiet(it) }
        if (page.happened.tiles.isNotEmpty()) Tiles(page.happened.tiles)
    }
    page.cards.forEach { TotalsCard(it, onNewDraft) }
    page.footer?.let { NoteLine(it.icon, it.text, Modifier.testTag("mailTotals.footer")) }
}

@Composable
private fun TotalsCard(
    card: MailTotalsCardDto,
    onNewDraft: ((kind: String) -> Unit)?,
) {
    ResultsCard(Modifier.testTag("mailTotals.${card.key}")) {
        Over(card.title)
        card.text?.let { Answer(it) }
        card.fraction?.let { Bar(it, PantopusColors.success, 8.dp) }
        if (card.tiles.isNotEmpty()) Tiles(card.tiles)
        card.lines.forEach { Quiet(it) }
        card.rows.forEach { ResultsRow(it) }
        card.note?.let { NoteLine(it.icon, it.text) }
        val action = card.action
        val kind = action?.change
        if (action?.kind == "new_draft" && kind != null && onNewDraft != null) {
            SuggestedButton(action.label, acting = false, Modifier.testTag("mailTotals.newDraft")) { onNewDraft(kind) }
        }
    }
}

/** The card on top of Mail & Offers: the last 90 days in one sentence, as the server wrote it. */
@Composable
internal fun NinetyDaysCard(
    card: MailSummaryCardDto,
    onOpen: () -> Unit,
) {
    ResultsCard(Modifier.testTag("mailOffers.ninety")) {
        Over(card.label)
        Answer(card.text)
        if (card.tiles.isNotEmpty()) Tiles(card.tiles)
        card.note?.let { Quiet(it) }
        GhostButton(card.button, onOpen, Modifier.fillMaxWidth().testTag("mailOffers.totals"))
    }
}
