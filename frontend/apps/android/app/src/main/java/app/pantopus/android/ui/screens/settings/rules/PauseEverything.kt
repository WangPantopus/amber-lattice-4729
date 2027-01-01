@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings.rules

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.deals.PauseCardDto
import app.pantopus.android.data.api.models.deals.PausePreviewResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class PauseEverythingUi(
    val shown: PausePreviewResponse? = null,
    val loading: Boolean = true,
    /** It couldn't be read what would stop. */
    val failed: Boolean = false,
    val pausing: Boolean = false,
    /** The pause was asked for and nothing confirmed it. */
    val unconfirmed: Boolean = false,
    val done: Boolean = false,
)

@HiltViewModel
class PauseEverythingViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(PauseEverythingUi())
        val ui: StateFlow<PauseEverythingUi> = _ui.asStateFlow()

        /** Asked each time the question comes up: what would stop may be something else by now. */
        fun read() {
            _ui.value = PauseEverythingUi()
            viewModelScope.launch {
                val answer = (deals.pausePreview() as? NetworkResult.Success)?.data
                _ui.update { it.copy(shown = answer, loading = false, failed = answer == null) }
            }
        }

        /** The sheet closed: the next one starts from nothing, not from what became of this one. */
        fun closed() {
            _ui.value = PauseEverythingUi()
        }

        fun pause(send: suspend () -> Boolean) {
            if (_ui.value.pausing) return
            _ui.update { it.copy(pausing = true, unconfirmed = false) }
            viewModelScope.launch {
                val confirmed = send()
                _ui.update { it.copy(pausing = false, unconfirmed = !confirmed, done = confirmed) }
            }
        }
    }

/** "Pause automatic work?" (08A): what stops and what doesn't, in the server's words, and paused only once it says so. */
@Composable
@Suppress("CyclomaticComplexMethod")
internal fun PauseEverythingSheet(
    onClose: () -> Unit,
    /** Something that stays, opened to end it by hand. */
    onOpenLink: (String) -> Unit,
    taken: TakenCareViewModel,
    viewModel: PauseEverythingViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by taken.online.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.read() }
    DisposableEffect(Unit) { onDispose { viewModel.closed() } }
    LaunchedEffect(ui.done) { if (ui.done) onClose() }
    val shown = ui.shown
    val warning =
        when {
            ui.unconfirmed -> "I couldn’t confirm the pause. Check your active deals."
            !online -> "You’re offline, so nothing can be paused right now."
            ui.failed -> DealWords.COULDNT_LOAD
            else -> null
        }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Pause,
                tone = CareTone.Sky,
                title = shown?.title?.ifEmpty { null } ?: "Pause automatic work?",
                warning = warning?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
                primary =
                    DecisionButton(
                        if (ui.unconfirmed) DealWords.TRY_AGAIN else shown?.yes?.ifEmpty { null } ?: "Pause all now",
                        "yes",
                        busy = ui.pausing,
                        enabled = online && !ui.loading && !ui.pausing,
                    ),
                quiet =
                    listOfNotNull(
                        // What stops couldn't be read; stopping it all is still possible.
                        DecisionButton("See what stops", "again", enabled = online && !ui.pausing).takeIf { ui.failed },
                        // Nobody knows now whether it still runs, so the way out promises nothing.
                        DecisionButton(
                            if (ui.unconfirmed) "Close" else shown?.no?.ifEmpty { null } ?: "Keep running",
                            "no",
                            enabled = !ui.pausing,
                        ),
                    ),
            ),
        onButton = {
            when {
                it.key == "no" -> {
                    if (ui.unconfirmed) taken.load()
                    onClose()
                }
                it.key == "again" -> viewModel.read()
                else -> viewModel.pause(taken::pauseAllNow)
            }
        },
        onClose = onClose,
        picture = {
            if (shown != null) {
                shown.cards.firstOrNull()?.let { PauseCard(it, Modifier.testTag("takenCare.pauseCards")) }
            } else if (ui.loading) {
                CareRowsPlaceholder(rows = 1)
            }
        },
        // What stays never stands between somebody and stopping it all (the founder's review, 1.6).
        below = {
            val stays = shown?.cards.orEmpty().drop(1)
            if (stays.isNotEmpty() || shown?.note != null) {
                DealGroup(Modifier.testTag("takenCare.stays")) {
                    if (stays.isNotEmpty()) DealLabel("What stays")
                    stays.forEach {
                        PauseCard(
                            it,
                            onOpen =
                                it.link?.takeIf(DeepLinkRouter::canRoute)?.let {
                                        link ->
                                    { onOpenLink(link) }
                                },
                        )
                    }
                    shown?.note?.let { DealNote(it) }
                }
            }
        },
    )
}

@Composable
private fun PauseCard(
    card: PauseCardDto,
    modifier: Modifier = Modifier,
    onOpen: (() -> Unit)? = null,
) = DealCard(
    card.title,
    card.line,
    modifier,
    tone = if (card.tone == "warn") DealTone.Warn else DealTone.Plain,
    onClick = onOpen,
) {
    // What a tap leads to, as the server calls it: "See the sale", "Pay or release".
    card.button?.takeIf { onOpen != null }?.let {
        Text(it, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary700)
    }
}
