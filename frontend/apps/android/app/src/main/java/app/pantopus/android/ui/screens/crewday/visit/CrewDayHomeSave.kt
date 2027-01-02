package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayLinkRow
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle

private const val NO_AGE = "age"

/** On a receipt: keeping the visit with the home, which nothing does by itself. */
@Composable
internal fun HomeSaveRow(
    viewModel: CrewDayVisitViewModel,
    /** The person's own profile, for a missing date of birth; null: no way there. */
    onEditProfile: (() -> Unit)?,
    onOpen: () -> Unit,
) {
    val save by viewModel.homeSave.collectAsStateWithLifecycle()
    // Also after the app was away, and under the open sheet: who can read it may have changed.
    LifecycleResumeEffect(viewModel) {
        viewModel.readHomeSave()
        onPauseOrDispose { }
    }
    val now = save ?: return
    if (!now.canSave && !now.saved && now.why == null) return
    CrewDayCard {
        when {
            now.saved -> CrewDayIconLine(PantopusIcon.CheckCircle, "Saved to your home", tint = PantopusColors.success)
            !now.canSave -> {
                CrewDayIconLine(PantopusIcon.Home, now.why.orEmpty(), style = PantopusTextStyle.small)
                if (now.whyKey == NO_AGE && onEditProfile != null) {
                    CrewDayButton(
                        "Open my profile",
                        onEditProfile,
                        Modifier.testTag("crewDay.homeSave.profile"),
                        style = CrewDayButtonStyle.Secondary,
                    )
                }
            }
            else ->
                CrewDayLinkRow(
                    PantopusIcon.Home,
                    "Save to my home",
                    onOpen,
                    Modifier.testTag("crewDay.homeSave"),
                    detail = "You see who can read it first.",
                )
        }
    }
}

/** What is kept and who reads it, before the button. The price stays out until it is ticked. */
@Composable
internal fun HomeSaveSheet(
    viewModel: CrewDayVisitViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val save by viewModel.homeSave.collectAsStateWithLifecycle()
    val now = save?.takeIf { it.canSave } ?: return
    // Ticked for this price and these readers only.
    var price by rememberSaveable(now.shown) { mutableStateOf(false) }
    CrewDaySheet("Save to my home", onClose, "crewDay.homeSave.sheet") {
        now.entry?.let { entry ->
            CrewDayRows(
                listOfNotNull(
                    CrewDayRowText("What", entry.title),
                    entry.dateText?.let { CrewDayRowText("When", it) },
                    entry.crew?.let { CrewDayRowText("Who did it", it) },
                    now.priceCents?.takeIf { price }?.let { CrewDayRowText("Price", crewDollars(it)) },
                ),
                lined = true,
            )
            entry.scope?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        }
        now.priceCents?.let {
            CrewDayChoice(price, { price = !price }, "Show the price too", Modifier.testTag("crewDay.homeSave.price"), multiple = true)
        }
        Text(now.readersText.orEmpty(), style = PantopusTextStyle.body, color = PantopusColors.appTextStrong)
        CrewDayQuiet("Never the photos, the crew's note or a report.")
        CrewDayProblem(problem)
        CrewDayButton("Save to my home", { viewModel.saveToHome(now, price) }, Modifier.testTag("crewDay.homeSave.button"), busy = working)
        CrewDayButton("Not now", onClose, style = CrewDayButtonStyle.Secondary)
    }
}
