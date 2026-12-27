@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.AgainRepeatDto
import app.pantopus.android.data.api.models.deals.LearningBlockDto
import app.pantopus.android.data.api.models.deals.WeekBehindDto
import app.pantopus.android.data.api.models.deals.WeekMissedDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.settings.rules.CareExtras
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** What learning adds to Taken care of: a suggestion after what is coming up, a question and the week behind after what is done. */
fun LearningBlockDto.asExtras(
    onOpenLink: (String) -> Unit,
    /** The page is read again: a suggestion was answered, or says something else by now. */
    onChanged: () -> Unit,
    onRepeat: (AgainRepeatDto) -> (() -> Unit)? = { null },
): CareExtras =
    CareExtras(
        afterComingUp = suggestion?.let { one -> { SuggestionCard(one, onStale = onChanged) } },
        afterDone =
            if (again == null && week == null) {
                null
            } else {
                {
                    again?.let { AgainCard(it, onOpenLink, onRepeat) }
                    week?.let { WeekBehind(it, onOpenLink) }
                }
            },
    )

/** "Your last seven days" (71): closed, with what waits for a decision first. */
@Composable
fun WeekBehind(
    week: WeekBehindDto,
    onOpenLink: (String) -> Unit,
) {
    var open by rememberSaveable(week.range) { mutableStateOf(false) }
    CareCard(Modifier.testTag("weekBehind")) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button) { open = !open }
                    .semantics { stateDescription = if (open) "Open" else "Closed" }
                    .heightIn(min = 56.dp)
                    .padding(horizontal = 16.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(week.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                Text(
                    week.range + if (week.decide.isEmpty()) "" else " · ${week.decide.size} to decide",
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            PantopusIconImage(
                if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                null,
                size = 18.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
        if (open) {
            val opens: (String?) -> (() -> Unit)? = { link -> link?.let { { onOpenLink(it) } } }
            if (week.decide.isNotEmpty()) {
                CareRowDivider(startsAtWords = false)
                DealLabel("To decide", Modifier.padding(start = 14.dp, top = 12.dp, end = 14.dp))
                Column(Modifier.padding(horizontal = 14.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    week.decide.forEach { DealCard(it.title, it.line, tone = DealTone.Warn, onClick = opens(it.link)) }
                }
            }
            if (week.rows.isNotEmpty()) {
                CareRowDivider(startsAtWords = false)
                DealLabel("What ran", Modifier.padding(start = 14.dp, top = 12.dp, end = 14.dp))
                week.rows.forEach { row ->
                    // What was missed stands inside its search's row, without blame and without a button: it is over.
                    CareRow(
                        icon = null,
                        tone = CareTone.Muted,
                        title = row.title,
                        subtitle = row.line,
                        onClick = opens(row.link),
                        below = row.missed.takeIf { it.isNotEmpty() }?.let { missed -> { Missed(missed) } },
                    )
                }
            }
        }
    }
}

/** "Missed: Oak desk", and under it what became of it. */
@Composable
private fun Missed(missed: List<WeekMissedDto>) =
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        missed.forEach { one ->
            Column {
                Text(
                    "Missed: ${one.title}",
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                Text(one.line, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
            }
        }
    }
