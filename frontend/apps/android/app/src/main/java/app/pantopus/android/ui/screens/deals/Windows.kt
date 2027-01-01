@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.work.WorkChip
import app.pantopus.android.ui.screens.deals.work.dayLong
import app.pantopus.android.ui.screens.deals.work.dayShort
import app.pantopus.android.ui.screens.deals.work.time
import app.pantopus.android.ui.theme.PantopusColors
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val MOST_WINDOWS = 7
private const val NO_DAY = "Choose at least one day."
private const val BACKWARDS = "A day has to end after it starts. For a night, add two times."
private const val FROM = 'f'
private const val TO = 't'
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val HOUR = DateTimeFormatter.ofPattern("h a", Locale.US)
private val WIRE = DateTimeFormatter.ofPattern("HH:mm", Locale.US)

/** What has to be right with days and hours that repeat, or null. [none]: what is said when there are none. */
internal fun windowsProblem(
    windows: List<DealWindowDto>,
    none: String,
): String? =
    when {
        windows.isEmpty() -> none
        windows.any { it.days.isEmpty() } -> NO_DAY
        windows.any { it.from >= it.to } -> BACKWARDS
        else -> null
    }

/** The whole week on one line; at the largest text on as many as it needs. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DayChips(
    chosen: List<Int>,
    tag: String,
    onChange: (List<Int>) -> Unit,
) {
    val days: @Composable (Modifier) -> Unit = { place ->
        for (day in 1..7) {
            val on = day in chosen
            WorkChip(dayShort(day), on, tag = "$tag.day.$day", modifier = place, tight = !largestText, says = dayLong(day)) {
                onChange((if (on) chosen - day else chosen + day).sorted())
            }
        }
    }
    if (largestText) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { days(Modifier) }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { days(Modifier.weight(1f)) }
    }
}

/** Days and hours that repeat, right on a form: "Mon to Fri, 4 PM to 6 PM", and other hours under them. */
@Composable
internal fun WindowFields(
    windows: List<DealWindowDto>,
    onChange: (List<DealWindowDto>) -> Unit,
    /** What other hours start with. */
    added: DealWindowDto,
    tag: String,
) = DealGroup {
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    val set: (Int, DealWindowDto) -> Unit = { at, changed -> onChange(windows.mapIndexed { i, one -> if (i == at) changed else one }) }
    windows.forEachIndexed { index, window ->
        DayChips(window.days, "$tag.$index") { set(index, window.copy(days = it)) }
        HourBoxes(window.from, window.to, "$tag.$index") { starts -> picking = "$index${if (starts) FROM else TO}" }
        windowsProblem(listOf(window), NO_DAY)?.let { DealProblem(it) }
        if (windows.size > 1) {
            CareTextAction(
                "Remove these hours",
                { onChange(windows.filterIndexed { at, _ -> at != index }) },
                Modifier.testTag("$tag.$index.remove"),
            )
        }
    }
    if (windows.size < MOST_WINDOWS) CareTextAction("Add other hours", { onChange(windows + added) }, Modifier.testTag("$tag.add"))
    picking?.let { which ->
        val index = which.dropLast(1).toInt()
        val window = windows.getOrNull(index) ?: return@let
        val starts = which.last() == FROM
        TimeOnlyPickerDialog(
            initial = (if (starts) window.from else window.to).time(),
            onSelect = { time ->
                val said = time.format(WIRE)
                set(index, if (starts) window.copy(from = said) else window.copy(to = said))
                picking = null
            },
            onDismiss = { picking = null },
        )
    }
}

/** "9 AM to 7 PM", each a box that opens the clock. */
@Composable
internal fun HourBoxes(
    from: String,
    to: String,
    tag: String,
    /** Of which days, for a screen reader, where a page has them more than once. */
    of: String? = null,
    says: (LocalTime) -> String = ::clockWords,
    /** The clock for the beginning, or for the end. */
    onPick: (starts: Boolean) -> Unit,
) = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    val days = of?.let { "$it, " }.orEmpty()
    HourBox("${days}From", says(from.time()), "$tag.from", Modifier.weight(1f)) { onPick(true) }
    Text("to", fontSize = 15.sp, color = PantopusColors.appTextSecondary)
    HourBox("${days}Until", says(to.time()), "$tag.to", Modifier.weight(1f)) { onPick(false) }
}

private fun clockWords(time: LocalTime): String = time.format(if (time.minute == 0) HOUR else CLOCK)

@Composable
private fun HourBox(
    label: String,
    words: String,
    tag: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            modifier
                .clip(BOX)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderStrong, BOX)
                .clickable(role = Role.Button, onClickLabel = "Change", onClick = onClick)
                .heightIn(min = 46.dp)
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .semantics(mergeDescendants = true) { contentDescription = "$label $words" }
                .testTag(tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(words, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    }
}

private val BOX = RoundedCornerShape(10.dp)
