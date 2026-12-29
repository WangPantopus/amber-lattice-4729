package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

@Composable
fun CrewDayEditorScreen(
    onBack: () -> Unit,
    /** Saved: on to the day's page, or ([preview]) to the invitation as homes will see it. */
    onSaved: (dayId: String, preview: Boolean) -> Unit,
    viewModel: CrewDayEditorViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LaunchedEffect(Unit) { viewModel.saved.collect { onSaved(it.dayId, it.preview) } }
    val editing = viewModel.purpose == CrewDayEditorViewModel.Purpose.Edit
    val title =
        when (viewModel.purpose) {
            CrewDayEditorViewModel.Purpose.Edit -> "Edit this Crew Day"
            CrewDayEditorViewModel.Purpose.Fill -> "Fill my remaining schedule"
            CrewDayEditorViewModel.Purpose.Repeat -> "Repeat this route"
            CrewDayEditorViewModel.Purpose.New -> "Create a Crew Day"
        }
    CrewDayPage("Crew Day", onBack, state, viewModel::load, "crewDay.editor", toast, crew = true) { ui ->
        CrewDayColumn {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                CrewDayHeading(title, style = PantopusTextStyle.h2)
                CrewDayQuiet(
                    when {
                        ui.editable != null ->
                            "The street, date and hours stay as homes agreed to them. To move the day, use Move for rain. " +
                                "Homes that reserved keep their prices."
                        viewModel.fill ->
                                    "Offer nearby homes the time you have left that day. Your existing customer stays private."
                        else -> "One street, one date, one invitation. Homes see the offer; each one books privately."
                    },
                )
            }
            // Who hears when it opens, and what they said.
            ui.list.requests.firstOrNull { it.id == viewModel.requestId }?.setupNote?.let {
                CrewDayCard { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            }
            CrewDayFormFields(ui, viewModel)
            CrewDayQuiet(
                "Homes can cancel free any time before you start the work. Their card is held 24 to 48 hours before, and charged after " +
                    "they've seen the work.",
            )
            CrewDayProblem(problem)
            if (ui.opens) {
                CrewDayButton(
                    "See what homes will see",
                    { viewModel.save(preview = true) },
                    Modifier.testTag("crewDay.editor.preview"),
                    busy = busy == CrewDayEditorViewModel.PREVIEW,
                    enabled = busy != CrewDayEditorViewModel.SAVE,
                )
            }
            CrewDayButton(
                if (editing) "Save changes" else "Save as a draft",
                { viewModel.save(preview = false) },
                Modifier.testTag("crewDay.editor.save"),
                if (ui.opens) CrewDayButtonStyle.Secondary else CrewDayButtonStyle.Primary,
                busy = busy == CrewDayEditorViewModel.SAVE,
                enabled = busy != CrewDayEditorViewModel.PREVIEW,
            )
        }
    }
}
