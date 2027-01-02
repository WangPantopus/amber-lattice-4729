package app.pantopus.android.ui.screens.crewday

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayPackageDto

/** The package a visit was priced by, and what the home answered: the crew prices an estimate by it. */
@Composable
internal fun CrewDayPackageCard(
    pack: CrewDayPackageDto?,
    /** For the crew on the route: check the home's answers against what is there. */
    onCheck: (() -> Unit)? = null,
) {
    if (pack == null) return
    CrewDayCard(title = pack.label.ifBlank { "About the home" }, modifier = Modifier.testTag("crewDay.package")) {
        CrewDayRows(pack.answers.map { CrewDayRowText(it.ask, it.label) }, lined = true)
        pack.reasons.forEach { CrewDayQuiet(it) }
        if (onCheck != null && pack.questions.isNotEmpty()) {
            CrewDayButton("Check what's here", onCheck, Modifier.testTag("crewDay.scope.open"), CrewDayButtonStyle.Secondary)
        }
    }
}
