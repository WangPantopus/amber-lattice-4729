package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.gigs.VisitIncludedDto
import app.pantopus.android.data.api.models.gigs.VisitPersonDto
import app.pantopus.android.data.api.models.gigs.VisitTermsDto
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealFace
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.theme.PantopusColors
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

/** The other one of the two, and the finished task they know each other from. */
@Composable
internal fun VisitPersonRow(
    person: VisitPersonDto,
    earlier: String?,
) = Row(
    modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.testTag("visit.person"),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
    val initials = person.name.split(" ").filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1).uppercase() }
    DealFace(initials, person.photoUrl)
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(person.name, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        listOfNotNull(VisitWords.about(person).ifEmpty { null }, earlier).forEach {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

/** What the job includes, a line for each. */
@Composable
internal fun VisitIncludes(rows: List<VisitIncludedDto>) {
    if (rows.isEmpty()) return
    DealGroup {
        DealLabel("What it includes")
        DealRowsCard(rows = rows.map { row -> { DealRow(row.label, "", Modifier.testTag("visit.includes.${row.key}")) } })
    }
}

/** When, how long, for how much, and where: as asked, suggested or agreed. */
@Composable
internal fun VisitTimeRows(
    time: VisitTime,
    title: String? = null,
    showsPlace: Boolean = false,
) = DealGroup {
    title?.let { DealLabel(it) }
    DealRowsCard(
        rows =
            listOfNotNull(
                { DealRow("When", time.whenWords, Modifier.testTag("visit.when")) },
                time.length?.let { { DealRow("Length", it, Modifier.testTag("visit.length")) } },
                { DealRow("Price", time.price, Modifier.testTag("visit.price")) },
                if (showsPlace) ({ DealRow("Where", VisitWords.SAME_PLACE, Modifier.testTag("visit.where")) }) else null,
            ),
    )
    VisitClock(time.zone)
}

/** Whose clock the times are on, where the phone's is another. */
@Composable
internal fun VisitClock(zone: ZoneId) {
    zone.otherClock()?.let { DealNote("Times are at the visit: $it.", Modifier.testTag("visit.clock")) }
}

/** A few words to the other person. */
@Composable
internal fun VisitNoteField(
    label: String,
    text: String,
    onText: (String) -> Unit,
    tag: String,
    placeholder: String = "",
) = PantopusTextField(
    label = label,
    value = text,
    onValueChange = { onText(it.take(LONGEST_NOTE)) },
    modifier = Modifier.fillMaxWidth(),
    placeholder = placeholder,
    fieldTestTag = tag,
    minLines = 2,
    namesTheField = true,
)

private const val LONGEST_NOTE = 500

/** What a time is chosen within. */
internal data class VisitLimits(
    val zone: ZoneId,
    val furthestDays: Int = 180,
    val shortest: Int = 15,
    val longest: Int = 1440,
)

private enum class VisitPart { Day, Start, Length }

private val LENGTHS = listOf(15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720, 1440)
private val NINE: LocalTime = LocalTime.of(9, 0)

/** The day, the hour and the length, each its own row, by the clock where the visit is. */
@Composable
internal fun VisitTimeFields(
    start: LocalDateTime?,
    minutes: Int,
    limits: VisitLimits,
    tag: String,
    onChange: (LocalDateTime?, Int) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf<VisitPart?>(null) }
    val open = { part: VisitPart -> { picking = part.takeUnless { it == picking } } }
    val today = LocalDate.now(limits.zone)
    DealGroup {
        DealRowsCard(
            rows =
                listOf(
                    {
                        DealRow(
                            "When",
                            start?.let { visitWhen(it, minutes, limits.zone) } ?: "Choose a day and time",
                            Modifier.testTag("$tag.when"),
                            onClick = open(VisitPart.Day),
                        )
                    },
                    {
                        DealRow(
                            "Length",
                            VisitWords.length(minutes),
                            Modifier.testTag("$tag.length"),
                            onClick = open(VisitPart.Length),
                        )
                    },
                ),
        )
        if (picking == VisitPart.Length) {
            (LENGTHS + minutes).distinct().sorted().filter { it in limits.shortest..limits.longest }.forEach { choice ->
                DealChoice(VisitWords.length(choice), null, choice == minutes, {
                    onChange(start, choice)
                    picking = null
                }, Modifier.testTag("$tag.length.$choice"))
            }
        }
        VisitClock(limits.zone)
    }
    var day by rememberSaveable { mutableStateOf<LocalDate?>(null) }
    when (picking) {
        VisitPart.Day ->
            FutureDatePickerDialog(
                initial = start?.toLocalDate() ?: today.plusDays(1),
                onSelect = {
                    day = it
                    picking = VisitPart.Start
                },
                onDismiss = { picking = null },
                earliest = today,
                latest = today.plusDays(limits.furthestDays.toLong()),
            )
        VisitPart.Start ->
            TimeOnlyPickerDialog(start?.toLocalTime() ?: NINE, {
                onChange((day ?: today.plusDays(1)).atTime(it), minutes)
                picking = null
            }, { picking = null })
        VisitPart.Length, null -> Unit
    }
}

/** "Sat, Jan 16 · 9–11 AM", as it is being chosen. */
internal fun visitWhen(
    start: LocalDateTime,
    minutes: Int,
    zone: ZoneId,
): String = VisitTime(VisitTermsDto(start.atZone(zone).toOffsetDateTime().toString(), minutes), zone.id).whenWords
