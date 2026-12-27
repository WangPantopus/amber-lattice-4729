@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.hold

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.HoldHoursDto
import app.pantopus.android.data.api.models.deals.HoldHoursRowDto
import app.pantopus.android.data.api.models.deals.HoldRangeDto
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.compose.listing.ComesIntoView
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.HourBoxes
import app.pantopus.android.ui.screens.deals.work.time
import app.pantopus.android.ui.screens.settings.rules.CarePage
import java.time.LocalTime

internal const val WEEK = "Monday to Friday"
internal const val WEEKEND = "Saturday and Sunday"

/**
 * When Pantopus may hold a card, chosen before they allow it or changed later (docs/product/deal-agent/20-hold-hours-contract.md).
 * Looking and negotiating don't wait for these hours.
 */
@Composable
internal fun HoursFields(
    hours: HoldHoursDto,
    week: HoldRangeDto,
    weekend: HoldRangeDto,
    onChange: (week: HoldRangeDto, weekend: HoldRangeDto) -> Unit,
) {
    val isRight = week.problem == null && weekend.problem == null
    // What the server says is about the hours it sent; for others it is said here.
    val waits = if (hours.isAt(week, weekend)) hours.waits?.line else waitsWords(week, weekend, hours.waitsFirst)
    DealHeading(hours.title)
    Range(WEEK, week, hours, "hold.week") { onChange(it, weekend) }
    Range(WEEKEND, weekend, hours, "hold.weekend") { onChange(week, it) }
    AnyTimeLine(hours, week, weekend)
    hours.anyHour?.let { DealCard(it.title.orEmpty(), it.line, tone = DealTone.Good) }
    waits?.takeIf { isRight }?.let { words ->
        // Whoever has "Any time" on all days is sent none, and can choose hours again here.
        DealCard(hours.waits?.title ?: "Waits for your hours", words, Modifier.testTag("hold.waits"), tone = DealTone.Info)
    }
    hours.about?.let { DealNote(it, Modifier.testTag("hold.hours.about")) }
}

/**
 * What "Any time" can mean for them, wherever it is on for some of the days. For a task it means the same under a range that
 * reaches into the night, and is said once for both.
 */
@Composable
internal fun AnyTimeLine(
    hours: HoldHoursDto,
    week: HoldRangeDto,
    weekend: HoldRangeDto,
) {
    val any = hours.any?.takeIf { week.any || weekend.any }
    val night = hours.night?.line?.takeIf { it.isNotBlank() && (week.isAtNight || weekend.isAtNight) }
    val line = any?.line
    when {
        line != null -> DealCard(any.title.orEmpty(), line, Modifier.testTag("hold.any.line"), tone = DealTone.Warn, live = true)
        night != null -> DealCard(night, null, Modifier.testTag("hold.night.line"), tone = DealTone.Warn, live = true)
    }
}

@Composable
private fun Range(
    label: String,
    range: HoldRangeDto,
    hours: HoldHoursDto,
    tag: String,
    onChange: (HoldRangeDto) -> Unit,
) = DealGroup {
    var picksStart by rememberSaveable { mutableStateOf<Boolean?>(null) }
    DealLabel(label)
    if (!range.any) {
        HourBoxes(range.from, range.to, tag, of = label, says = LocalTime::asHour) { picksStart = it }
        range.problem?.let { DealProblem(it, Modifier.testTag("$tag.problem")) }
        hours.pastMidnight?.takeIf { range.problem == null && range.isPastMidnight }?.let {
            DealNote(it, Modifier.testTag("$tag.pastMidnight"))
        }
    }
    hours.any?.title?.let { title ->
        DealChoice(
            title,
            null,
            chosen = range.any,
            onChoose = { onChange(range.copy(any = !range.any)) },
            modifier = Modifier.testTag("$tag.any"),
            kind = ChoiceKind.Toggle,
            box = true,
            says = "$label, $title",
        )
    }
    picksStart?.let { starts ->
        TimeOnlyPickerDialog(
            initial = (if (starts) range.from else range.to).time(),
            onSelect = { time ->
                onChange(if (starts) range.copy(from = time.toQuarter()) else range.copy(to = time.toQuarter()))
                picksStart = null
            },
            onDismiss = { picksStart = null },
        )
    }
}

/** The sheet itself, for both ways to it. Its button stays in sight, or somebody closes it and believes the hours were changed. */
@Composable
@Suppress("LongParameterList")
internal fun HoursPage(
    hours: HoldHoursDto,
    week: HoldRangeDto,
    weekend: HoldRangeDto,
    onChange: (week: HoldRangeDto, weekend: HoldRangeDto) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier,
    /** "When I may buy", or "When I may book". */
    title: String,
    save: DealAction,
    quiet: DealAction,
    problem: String? = null,
    why: String? = null,
) = CarePage(title = title, onBack = onBack, modifier = modifier, footer = { DealFooter(save, quiet, why) }) {
    problem?.let { ComesIntoView(there = true) { DealSaid(it, Modifier.testTag("hours.problem")) } }
    HoursFields(hours, week, weekend, onChange)
}

/** How the sheet was left. */
data class HoursEnd(
    val words: String,
    /** They are changed; else there was nothing to change any more. */
    val isChanged: Boolean,
)

/** Handed to the page that the sheet was opened from, which says it once. */
internal object HoursSaid {
    private var end: Pair<HoursEnd, Long>? = null

    fun handOver(said: HoursEnd) {
        end = said to System.currentTimeMillis()
    }

    fun take(): HoursEnd? = end?.also { end = null }?.takeIf { System.currentTimeMillis() - it.second < SOON }?.first

    private const val SOON = 10_000L
}

@Composable
internal fun HoursEnded(end: HoursEnd) =
    ComesIntoView(there = true) {
        val place = Modifier.testTag("hours.ended")
        if (end.isChanged) DealCard(end.words, null, place, tone = DealTone.Good, live = true) else DealSaid(end.words, place)
    }

/** The hours of a permission that stands, and behind them the way to change them. */
@Composable
internal fun AllowedHours(
    hours: HoldHoursRowDto?,
    tag: String,
    /** What became of changing them, right where that was. */
    ended: HoursEnd?,
    onChange: () -> Unit,
) {
    val words = hours?.text?.takeIf { it.isNotBlank() } ?: return
    val change = hours.change
    val onClick = if (change != null) onChange else null
    DealRowsCard(rows = listOf { DealRow("Hours", words, Modifier.testTag(tag), onClick = onClick, does = change?.label) })
    ended?.let { HoursEnded(it) }
}
