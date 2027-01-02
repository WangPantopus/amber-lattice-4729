package app.pantopus.android.ui.screens.crewday.crew

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayRowDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonCompareDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonLineDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonPlanDto
import app.pantopus.android.data.api.models.crewday.CrewSeasonStatementDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.shareFile
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded

@Composable
internal fun CrewSeasonDoor(
    season: CrewSeasonViewModel,
    onOpen: () -> Unit,
) {
    if (season.page.loaded == null) return
    CrewDayButton(
        "Season plan and statements",
        {
            onOpen()
            season.reload()
        },
        Modifier.testTag("crewDays.season"),
        CrewDayButtonStyle.Secondary,
        enabled = !season.busy,
    )
}

@Composable
internal fun CrewSeasonScreen(
    season: CrewSeasonViewModel,
    list: CrewDayUiState<CrewDayListDto>,
    onLeave: () -> Unit,
) {
    val toast = remember { ToastController() }
    val choice = season.review
    val statement = season.statement
    val back = {
        if (choice != null || statement != null) season.dismiss() else onLeave()
    }
    BackHandler(onBack = back)
    CrewDayRefreshing(SLOW_REFRESH_MS) { season.checkAccess() }
    val title =
        when {
            statement != null -> "Monthly statement"
            choice != null -> "Review changes"
            else -> "Season plan"
        }
    CrewDayPage(title, back, season.page, season::reload, "crewDay.season", toast, crew = true) { page ->
        CrewDayColumn(stands = title + (season.problem != null)) {
            CrewDayProblem(season.problem)
            when {
                statement != null -> MonthlyStatement(statement, season, toast)
                choice != null -> ReviewSeason(choice, season)
                else -> {
                    page.text?.let { CrewDayQuiet(it) }
                    page.plans.forEach { Plan(it, page.location(it.locationId)?.action(), season) }
                    Months(page, season)
                    Credits(page, list.loaded?.creditDays.orEmpty(), season)
                    page.compare?.let { Compare(it) }
                }
            }
            CrewDayQuiet(page.neverSold)
        }
    }
}

private fun CrewSeasonLineDto.description(): String = listOfNotNull(label, tierText).joinToString(" · ")

@Composable
private fun Plan(
    line: CrewSeasonLineDto,
    action: CrewSeasonReview?,
    season: CrewSeasonViewModel,
) {
    CrewDayCard(title = line.description().ifBlank { "Season plan" }) {
        line.priceCents?.let { CrewDayHeading("${exactDollars(it)} a month") }
        CrewDayQuiet(line.text)
        action?.let { choice ->
            CrewDayButton(
                if (choice.pause == true) "Pause plan" else "Start again",
                { season.pick(choice) },
                style = CrewDayButtonStyle.Secondary,
                enabled = !season.busy,
            )
        }
    }
}

@Composable
private fun Months(
    page: CrewSeasonPlanDto,
    season: CrewSeasonViewModel,
) {
    if (page.cycles.isEmpty()) return
    CrewDayHeading("Monthly statements")
    page.cyclesText?.let { CrewDayQuiet(it) }
    page.cycles.forEach { month ->
        val place = page.plans.singleOrNull { it.locationId == month.locationId }?.label
        CrewDayCard(title = month.label) {
            CrewDayQuiet(listOfNotNull(place, month.tierText, exactDollars(month.priceCents)).joinToString(" · "))
            if (month.refundedCents > 0) CrewDayQuiet("Refunded ${exactDollars(month.refundedCents)}")
            CrewDayButton(
                "Open statement",
                { season.openMonth(month.id) },
                style = CrewDayButtonStyle.Secondary,
                enabled = !season.busy && page.hasMonth(month.id),
            )
        }
    }
}

@Composable
private fun Credits(
    page: CrewSeasonPlanDto,
    days: List<CrewDayRowDto>,
    season: CrewSeasonViewModel,
) {
    val credits = page.credits ?: return
    CrewDayCard(title = "Credits for homes") {
        CrewDayQuiet(credits.text)
        credits.cycles.forEach { cycle ->
            val place = page.plans.singleOrNull { it.locationId == cycle.locationId }
            place?.label?.let { CrewDayHeading(it) }
            cycle.text?.let { CrewDayQuiet(it) }
            cycle.days.forEach { day ->
                CrewDayHeading(listOfNotNull(day.title, day.dateText).joinToString(" · "))
                CrewDayQuiet("${day.homes} set aside · ${day.taken} taken · ${day.used} used")
            }
        }
        if (credits.canEdit && page.plans.any { page.location(it.locationId)?.takesCredits == true } && days.isNotEmpty()) {
            CrewDayHeading("Choose a Crew Day")
            days.forEach { day ->
                CrewDayButton(
                    "${day.title} · ${day.dateText} · ${day.windowText}",
                    { season.pickDay(day) },
                    style = CrewDayButtonStyle.Secondary,
                    enabled = !season.busy,
                )
            }
        }
    }
}

@Composable
private fun Compare(compare: CrewSeasonCompareDto) {
    CrewDayCard(title = "How the options compare") {
        compare.options.forEach { option ->
            if (option.enough) CrewDayHeading(option.label) else CrewDayQuiet(option.label)
            CrewDayQuiet(option.text)
        }
        listOfNotNull(compare.text, compare.quietText, compare.leftOut).forEach { CrewDayQuiet(it) }
    }
}

@Composable
private fun ReviewSeason(
    choice: CrewSeasonReview,
    season: CrewSeasonViewModel,
) {
    val day = choice.day
    val current = choice.allowance?.days?.singleOrNull { it.crewDayId == day?.id }
    var homes by remember(choice) { mutableStateOf(current?.homes?.toString().orEmpty()) }
    val count = homes.toIntOrNull()?.takeIf { it in 0..choice.maximum }
    CrewDayCard(title = choice.line.description()) {
        choice.line.priceCents?.let { CrewDayHeading("${exactDollars(it)} a month") }
        choice.cycle?.let { CrewDayQuiet(it.label) }
        CrewDayQuiet(choice.text)
        if (day != null) {
            CrewDayHeading("${day.title} · ${day.dateText} · ${day.windowText}")
            val target = requireNotNull(choice.target)
            val each = exactDollars(requireNotNull(target.homeCents))
            val cap = exactDollars(requireNotNull(target.capCents))
            CrewDayQuiet("$each credit per home · $cap monthly cap")
            CrewDayField(
                "Number of homes",
                homes,
                { homes = it },
                hint = "Enter the total to set aside, including homes already covered. Enter 0 to remove unused credits.",
                error = if (homes.isNotEmpty() && count == null) "Enter 0 to ${choice.maximum}." else null,
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Number),
                testTag = "crewDay.season.homes",
            )
        }
    }
    val action =
        when (choice.pause) {
            true -> "Pause plan"
            false -> "Start again"
            null -> "Save credits"
        }
    CrewDayButton(
        action,
        { season.confirm(choice, count) },
        Modifier.testTag("crewDay.season.confirm"),
        enabled = !season.busy && (day == null || count != null),
    )
    CrewDayButton("Cancel", season::dismiss, style = CrewDayButtonStyle.Quiet)
}

@Composable
private fun MonthlyStatement(
    month: CrewSeasonStatementDto,
    season: CrewSeasonViewModel,
    toast: ToastController,
) {
    val context = LocalContext.current
    CrewDayCard(title = month.label) {
        CrewDayHeading(month.netText)
        CrewDayQuiet(month.text)
        CrewDayRows(month.lines.map { CrewDayRowText(it.label, exactDollars(it.amountCents), strong = it.key == "net") })
        month.credits?.let { CrewDayQuiet(it.text) }
    }
    CrewDayButton(
        "Share as a spreadsheet",
        {
            season.csv(month) { text ->
                val file = context.statementFile(text, monthly = true)
                if (season.showing(month)) {
                    if (file == null) {
                        toast.error(
                            "Couldn't save the spreadsheet.",
                        )
                    } else {
                        context.shareFile(file, "text/csv", "Share statement")
                    }
                }
            }
        },
        Modifier.testTag("crewDay.season.csv"),
        busy = season.busy,
    )
    month.daysText?.let { CrewDayQuiet(it) }
    month.entries.forEach { row ->
        CrewDayCard {
            CrewDayQuiet(listOfNotNull(row.dateText, row.dayTitle, row.home).joinToString(" · "))
            CrewDayRows(listOf(CrewDayRowText(row.label, exactDollars(row.amountCents))))
        }
    }
}
