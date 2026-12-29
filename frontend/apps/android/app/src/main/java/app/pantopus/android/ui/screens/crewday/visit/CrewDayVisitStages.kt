@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** What a visit's page is about: the visit to come, the work to look at, or what was paid. */
enum class CrewDayVisitStage(
    val title: String,
) {
    Before("Your visit"),
    Finished("Finished work"),
    Receipt("Receipt"),
}

internal fun CrewDayVisitDto.stage(): CrewDayVisitStage =
    when (status) {
        "done", "payment_failed" -> CrewDayVisitStage.Finished
        "paid", "refunded" -> CrewDayVisitStage.Receipt
        else -> CrewDayVisitStage.Before
    }

private val CrewDayVisitDto.crewName: String get() = day.crew?.name ?: "the crew"

/** The photos and the note beside what was agreed, so both can be compared before anything is paid. */
@Composable
internal fun FinishedWork(
    visit: CrewDayVisitDto,
    problem: String?,
    busy: String?,
    onStep: (String) -> Unit,
) {
    CrewDayStateCard(visit.state.tone, visit.state.title, visit.state.body, deadline = visit.state.deadlineLine)
    CrewDayProblem(problem)
    Report(visit)
    Steps(visit, visit.pageSteps(), busy, onStep)
    Work(visit, "What ${visit.crewName} sent")
    visit.agreement?.let { terms ->
        CrewDayCard(title = "What you agreed", modifier = Modifier.testTag("crewDay.price")) {
            val scope = terms.scope?.takeIf(String::isNotBlank)
            if (scope != null) {
                Text(
                    scope,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextStrong,
                )
            } else {
                CrewDayChecks(visit.day.included)
            }
            CrewDayRows(priceRows(terms) + cardRows(terms), lined = true)
            TaxInside(terms)
        }
    }
    Private("Only you, ${visit.crewName} and Pantopus support see these photos.")
}

@Composable
internal fun Work(
    visit: CrewDayVisitDto,
    title: String,
) {
    val work = visit.work ?: return
    CrewDayCard(title = title) {
        CrewDayPhotos(work.photos, "Photo of the finished work", lead = true)
        work.summary?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.body, color = PantopusColors.appTextStrong) }
    }
}

@Composable
private fun Private(text: String) =
    CrewDayIconLine(PantopusIcon.Lock, text, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)

/** What was paid, for what and with which card, first; then the few things that can still be done. */
@Composable
internal fun Receipt(
    visit: CrewDayVisitDto,
    problem: String?,
    busy: String?,
    onStep: (String) -> Unit,
    onRemind: (Boolean) -> Unit,
) {
    val steps = visit.pageSteps()
    val help = steps.filter { it.key == "report" }
    val open = visit.problem?.isOpen == true
    if (open) CrewDayStateCard(visit.state.tone, visit.state.title, visit.state.body, deadline = visit.state.deadlineLine)
    CrewDayCard(modifier = Modifier.testTag("crewDay.receipt")) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            if (!open) {
                CrewDayIconLine(
                    if (visit.status == "refunded") PantopusIcon.Undo2 else PantopusIcon.CheckCircle,
                    visit.state.body.orEmpty(),
                    style = PantopusTextStyle.small,
                    tint = PantopusColors.success,
                )
                CrewDayHeading(visit.state.title, style = PantopusTextStyle.h1)
            }
            Text("${visit.day.serviceLabel} by ${visit.crewName}", style = semibold, color = PantopusColors.appText)
        }
        visit.agreement?.let { terms ->
            CrewDayRows(
                visitRows(visit) + CrewDayRowText("Visit", visit.visit.text) + priceRows(terms) + cardRows(terms),
                lined = true,
            )
            TaxInside(terms)
        }
        Steps(visit, steps.filter { it.key == "receipt" }, busy, onStep)
    }
    Private("Private to you. Other people in your home can't see it.")
    CrewDayProblem(problem)
    Report(visit)
    Steps(visit, steps.filter { it.key != "receipt" && it.key != "report" }, busy, onStep)
    Work(visit, "The finished work")
    if (visit.status == "paid") {
        CrewDayChoice(
            checked = visit.remindNextSeason,
            onPick = { onRemind(!visit.remindNextSeason) },
            title = "Remind me next season",
            detail = "We ask first. Nothing is ever booked for you.",
            multiple = true,
        )
    }
    if (help.isNotEmpty()) {
        CrewDayCard(title = "Need help with this visit?") {
            CrewDayQuiet("Tell us and Pantopus support looks into it. The crew hears too, so it can put it right.")
            Steps(visit, help.map { it.copy(style = "secondary") }, busy, onStep)
        }
    }
}
