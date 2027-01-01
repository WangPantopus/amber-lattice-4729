package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayPastCustomerDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

private const val WHO = "Homes you've worked for that asked to hear from you. Each hears once about this day."

/** Homes this crew worked for that said they want to hear when it is back: the crew chooses which of them hear about this day. */
@Composable
internal fun PastCustomersSheet(
    viewModel: CrewDayBoardViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val past by viewModel.past.collectAsStateWithLifecycle()
    // Each time it comes up, also after the app was closed behind it.
    LaunchedEffect(Unit) { viewModel.loadPast() }
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val homes = past?.homes.orEmpty()
    // Somebody else may have invited one meanwhile.
    val chosen = homes.map { it.id }.filter { it in picked }
    CrewDaySheet(
        "Past customers nearby",
        onClose,
        "crewDay.past",
        subhead = WHO.takeIf { homes.isNotEmpty() },
        foot =
            if (homes.isEmpty()) {
                null
            } else {
                {
                    CrewDayProblem(problem)
                    CrewDayButton(
                        if (chosen.isEmpty()) "Invite" else "Invite ${homes(chosen.size)}",
                        { viewModel.inviteChosen(chosen) },
                        Modifier.testTag("crewDay.past.send"),
                        busy = busy == CrewDayBoardViewModel.PAST,
                        enabled = chosen.isNotEmpty(),
                    )
                }
            },
    ) {
        val now = past
        when {
            now == null && problem == null -> CrewDayQuiet("Looking who asked to hear from you…")
            now == null -> {
                CrewDayProblem(problem)
                CrewDayButton("Try again", viewModel::loadPast, style = CrewDayButtonStyle.Secondary)
            }
            homes.isEmpty() -> {
                now.emptyTitle?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
                now.emptyText?.let { CrewDayQuiet(it) }
            }
            else -> PastHomes(homes, chosen) { picked = it }
        }
    }
}

@Composable
private fun PastHomes(
    homes: List<CrewDayPastCustomerDto>,
    chosen: List<String>,
    onPick: (List<String>) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        homes.forEach { home ->
            val on = home.id in chosen
            CrewDayChoice(
                on,
                { onPick(if (on) chosen - home.id else chosen + home.id) },
                home.streetText,
                Modifier.testTag("crewDay.past.${home.id}"),
                detail = "${home.serviceText}. ${home.lastText}",
                multiple = true,
            )
        }
    }
    if (homes.size > 1) {
        val all = chosen.size == homes.size
        CrewDayButton(
            if (all) "Choose nobody" else "Choose all ${homes.size}",
            { onPick(if (all) emptyList() else homes.map { it.id }) },
            Modifier.testTag("crewDay.past.all"),
            CrewDayButtonStyle.Quiet,
        )
    }
}
