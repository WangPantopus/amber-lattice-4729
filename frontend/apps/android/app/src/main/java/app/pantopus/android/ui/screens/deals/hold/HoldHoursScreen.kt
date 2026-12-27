@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.HoldBlockedDto
import app.pantopus.android.data.api.models.deals.HoldHoursSheetDto
import app.pantopus.android.data.api.models.deals.HoldLabelsDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.compose.listing.ComesIntoView
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.rules.CarePage

/** "Change hours": the sheets of the permission itself, for one that stands already (20-hold-hours-contract.md, section 3). */
@Composable
fun HoldHoursScreen(onBack: () -> Unit) = HoldHoursPage(onBack, hiltViewModel())

@Composable
private fun HoldHoursPage(
    onBack: () -> Unit,
    viewModel: HoldHoursViewModel,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.end) {
        ui.end?.let {
            HoursSaid.handOver(it)
            onBack()
        }
    }
    val back: () -> Unit = { if (!viewModel.back()) onBack() }
    BackHandler(enabled = ui.words != null || ui.working) { viewModel.back() }
    val sheet = ui.sheet
    val words = ui.words
    ui.toChoose?.let {
        HoursToChange(it, ui, online, viewModel, back)
        return
    }
    val labels = sheet?.labels ?: HoldLabelsDto()
    // Nothing before it is known what they are for.
    val title = if (words != null) labels.words else labels.hours.takeIf { sheet != null }.orEmpty()
    // The words begin at their top, not where the hours were.
    key(words != null) {
        CarePage(title = title, onBack = back, modifier = Modifier.testTag("hours.page")) {
            val blocked = sheet?.blocked
            when {
                ui.gone ->
                    DealCard("This isn’t here any more.", null, Modifier.testTag("hours.gone"), onClick = onBack, live = true)
                ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
                sheet != null && blocked != null -> CantChange(sheet, blocked, onBack)
                words != null -> {
                    ui.problem?.let { ComesIntoView(there = true) { DealSaid(it, Modifier.testTag("hours.problem")) } }
                    WordsToAllow(words, online, ui.working, onYes = viewModel::allow, onChange = { viewModel.back() })
                }
                else -> CareRowsPlaceholder(rows = 4)
            }
        }
    }
}

/** A card is held, the bank is being asked, or it was used up: what they have, and why it stays. */
@Composable
private fun CantChange(
    sheet: HoldHoursSheetDto,
    blocked: HoldBlockedDto,
    onBack: () -> Unit,
) {
    DealHeading(sheet.hours.title)
    DealRows(
        listOf(LabeledValueDto(WEEK, sheet.hours.week.words), LabeledValueDto(WEEKEND, sheet.hours.weekend.words)),
        Modifier.testTag("hours.have"),
    )
    DealCard(blocked.line, null, Modifier.testTag("hours.blocked"), tone = DealTone.Warn, live = true)
    DealButtons(null, quiet = DealAction("Back", onBack, tag = "hours.back"))
}

@Composable
private fun HoursToChange(
    sheet: HoldHoursSheetDto,
    ui: HoldHoursUi,
    online: Boolean,
    viewModel: HoldHoursViewModel,
    onBack: () -> Unit,
) = HoursPage(
    sheet.hours,
    ui.week,
    ui.weekend,
    viewModel::change,
    onBack,
    Modifier.testTag("hours.page"),
    title = (sheet.labels ?: HoldLabelsDto()).hours,
    save =
        DealAction(
            sheet.save,
            viewModel::readWords,
            enabled = online && ui.week.problem == null && ui.weekend.problem == null,
            busy = ui.working,
            tag = "hours.save",
        ),
    quiet = DealAction("Back", onBack, busy = ui.working, tag = "hours.back"),
    problem = ui.problem,
    why = DealWords.OFFLINE.takeIf { !online },
)
