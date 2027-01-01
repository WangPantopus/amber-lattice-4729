package app.pantopus.android.ui.screens.crewday.crew

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
fun CrewDayEditorScreen(
    onBack: () -> Unit,
    /** Saved: on to the day's page, or ([preview]) to the invitation as homes will see it. */
    onSaved: (dayId: String, preview: Boolean) -> Unit,
    /** An offer for a street that asked went out: back to the list, where it waits. */
    onOffered: () -> Unit,
    viewModel: CrewDayEditorViewModel = hiltViewModel(),
) {
    CrewCalendarPrompt(viewModel.calendarReview)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LaunchedEffect(Unit) { viewModel.saved.collect { onSaved(it.dayId, it.preview) } }
    LaunchedEffect(Unit) { viewModel.offered.collect { onOffered() } }
    val editing = viewModel.purpose == CrewDayEditorViewModel.Purpose.Edit
    val title =
        when (viewModel.purpose) {
            CrewDayEditorViewModel.Purpose.Edit -> "Edit this Crew Day"
            CrewDayEditorViewModel.Purpose.Fill -> "Fill a gap"
            CrewDayEditorViewModel.Purpose.Repeat -> "Repeat this route"
            CrewDayEditorViewModel.Purpose.Offer -> "Make an offer"
            CrewDayEditorViewModel.Purpose.New -> "Create a Crew Day"
        }
    val steps = (state.loaded?.editable == null)
    val at by viewModel.step.collectAsStateWithLifecycle()
    val leave: () -> Unit = if (steps && at == CrewDayEditorViewModel.PRICES) viewModel::back else onBack
    BackHandler(enabled = steps && at == CrewDayEditorViewModel.PRICES, onBack = viewModel::back)
    CrewDayPage(title, leave, state, viewModel::load, "crewDay.editor", toast, crew = true) { ui ->
        Column(modifier = Modifier.fillMaxSize()) {
            // Each step starts at its own top.
            key(at) {
                CrewDayColumn(modifier = Modifier.weight(1f)) {
                    if (steps) CrewDayCreateSteps(at, if (viewModel.offering) OFFER_STEPS else STEPS)
                    if (!steps || at == CrewDayEditorViewModel.WORK) {
                        CrewDayQuiet(
                            when {
                                !steps ->
                                    "The street, date and hours stay as homes agreed to them. To move the day, use Move for rain. " +
                                        "Homes that reserved keep their prices."
                                viewModel.offerDaysOf(ui) != null ->
                                    "It opens nothing and doesn't block your calendar. Each home says for itself whether it works. You " +
                                        "read when several do, and open your day when you like. Other crews never see it."
                                viewModel.offering ->
                                    "The homes compare it with other crews' offers. It opens nothing and doesn't block your " +
                                        "calendar: if they choose you, you check your calendar first."
                                viewModel.fill ->
                                    "Offer homes nearby the time you have left that day. You come whoever books, and your other " +
                                        "customers stay private."
                                else -> "One street, one date, one invitation. Homes see the offer; each one books privately."
                            },
                        )
                        // Who hears when it opens, and what they said.
                        ui.list.requests.firstOrNull { it.id == viewModel.requestId }?.setupNote?.let {
                            CrewDayCard { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
                        }
                    }
                    CrewDayFormFields(ui, viewModel, at.takeIf { steps })
                    if (!steps || at == CrewDayEditorViewModel.PRICES) {
                        CrewDayQuiet(
                            "Homes can cancel free any time before you start the work. " + ui.whenHeld(),
                        )
                    }
                }
            }
            CrewDayBottomBar {
                val refused by viewModel.refusedAt.collectAsStateWithLifecycle()
                // Said at its field, it isn't said here once more.
                if (refused?.text != problem) CrewDayProblem(problem)
                if (ui.retryTeams) {
                    CrewDayButton(
                        "Try loading teams again",
                        viewModel::retryTeams,
                        Modifier.testTag("crewDay.editor.retryTeams"),
                        busy = busy != null,
                    )
                    return@CrewDayBottomBar
                }
                Next(ui, at.takeIf { steps }, busy, viewModel)
                // An offer isn't a day: there is no draft of it to keep.
                if (!viewModel.offering) {
                    val second = steps && (ui.opens || at == CrewDayEditorViewModel.WORK)
                    CrewDayButton(
                        if (editing) "Save changes" else "Save as a draft",
                        { viewModel.save(preview = false) },
                        Modifier.testTag("crewDay.editor.save"),
                        if (second) CrewDayButtonStyle.Quiet else CrewDayButtonStyle.Primary,
                        busy = busy == CrewDayEditorViewModel.SAVE,
                        enabled = busy != CrewDayEditorViewModel.PREVIEW,
                    )
                }
            }
        }
    }
}

@Composable
private fun Next(
    ui: CrewDayEditorUi,
    at: Int?,
    busy: String?,
    viewModel: CrewDayEditorViewModel,
) {
    if (viewModel.offering && at == CrewDayEditorViewModel.PRICES) {
        CrewDayQuiet("Other crews never see it.")
        CrewDayButton(
            "Send this offer",
            viewModel::sendOffer,
            Modifier.testTag("crewDay.offer.send"),
            busy = busy == CrewDayEditorViewModel.OFFER,
        )
    } else if (at == CrewDayEditorViewModel.WORK) {
        CrewDayButton("Next: prices", viewModel::next, Modifier.testTag("crewDay.editor.next"), enabled = busy == null)
    } else if (ui.opens) {
        CrewDayButton(
            "Next: preview",
            { viewModel.save(preview = true) },
            Modifier.testTag("crewDay.editor.preview"),
            busy = busy == CrewDayEditorViewModel.PREVIEW,
            enabled = busy != CrewDayEditorViewModel.SAVE,
        )
    }
}

private val STEPS = listOf("Work and time", "Prices", "Preview")
private val OFFER_STEPS = STEPS.take(2)

/** "1. Work and time", "2. Prices", "3. Preview": where this is, said once to a screen reader. */
@Composable
internal fun CrewDayCreateSteps(
    at: Int,
    steps: List<String> = STEPS,
) {
    Row(
        modifier =
            Modifier.fillMaxWidth().clearAndSetSemantics {
                contentDescription = "Step $at of ${steps.size}, ${steps[at - 1]}"
            },
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        steps.forEachIndexed { index, name ->
            val here = index + 1 == at
            val reached = index + 1 <= at
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(Spacing.s1)
                        .clip(CircleShape)
                        .background(if (reached) PantopusColors.business else PantopusColors.appBorderStrong),
                )
                Text(
                    "${index + 1}. $name",
                    style = PantopusTextStyle.caption.copy(fontWeight = if (here) FontWeight.SemiBold else FontWeight.Normal),
                    color = if (here) PantopusColors.business else PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

/** When the homes' cards are held, in the server's words for the way this day goes ahead. An older server has one time for all. */
private fun CrewDayEditorUi.whenHeld(): String {
    val said = list.holdTexts?.let { if (form.conditional) it.conditional else it.guaranteed }
    return said?.let { "$it Cards are charged after the homes have seen the work." }
        ?: "Their card is held 24 to 48 hours before, and charged after they've seen the work."
}
