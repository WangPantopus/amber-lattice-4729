@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** A private, reversible job for the house: already ticked, with its day, that day's weather and why. */
data class WeekJob(
    val key: String,
    val title: String,
    val why: String,
    val day: String,
    val weather: PantopusIcon,
    val temperature: String,
)

/** Something that sends a message, so it is asked on its own. */
data class WeekAsk(
    val key: String,
    val title: String,
    val words: String,
    /** The people it is about, by their first letters; empty: [icon]. */
    val people: List<PersonDot> = emptyList(),
    val icon: PantopusIcon = PantopusIcon.Users,
)

data class PersonDot(
    val letter: String,
    val tone: CareTone,
)

/** Your week (07-ui-design-spec.md, section 8), as it opens: the house's jobs together, then the rest one at a time. */
@Composable
@Suppress("LongParameterList")
fun YourWeekPlan(
    jobs: List<WeekJob>,
    ticked: Set<String>,
    onTick: (WeekJob) -> Unit,
    /** "Sam will see these too.", said before the tap. */
    whoSees: String,
    onAdd: () -> Unit,
    asks: List<WeekAsk>,
    onAsk: (WeekAsk) -> Unit,
    adding: Boolean = false,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CareSectionTitle("For the house")
        CareCard(Modifier.testTag("week.house")) {
            jobs.forEachIndexed { index, job ->
                if (index > 0) CareRowDivider()
                WeekJobRow(job, job.key in ticked) { onTick(job) }
            }
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp, top = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                CareButton(
                    if (adding) "Adding…" else "Add these ${ticked.size}",
                    onAdd,
                    Modifier.fillMaxWidth().testTag("week.add"),
                    kind = CareButtonKind.Filled,
                    enabled = ticked.isNotEmpty(),
                    busy = adding,
                )
                Text(whoSees, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary, textAlign = TextAlign.Center)
            }
        }
    }
    if (asks.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CareSectionTitle("Then, one at a time")
            CareRows(asks, Modifier.testTag("week.asks")) { ask -> WeekAskRow(ask) { onAsk(ask) } }
            Text(
                "These send a message, so we ask you one at a time.",
                fontSize = 14.sp,
                lineHeight = 19.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(horizontal = 2.dp),
            )
        }
    }
}

@Composable
private fun WeekJobRow(
    job: WeekJob,
    ticked: Boolean,
    onTick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(value = ticked, role = Role.Checkbox, onValueChange = { onTick() })
                .heightIn(min = 72.dp)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .testTag("week.job.${job.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (!largestText) {
            Column(
                modifier = Modifier.width(46.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(job.day, fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                PantopusIconImage(job.weather, null, size = 19.dp, strokeWidth = 1.8f, tint = PantopusColors.appTextSecondary)
                Text(
                    job.temperature,
                    fontSize = 13.sp,
                    lineHeight = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(job.title, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            val words = if (largestText) "${job.day}, ${job.temperature}. ${job.why}" else job.why
            Text(words, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        }
        Tick(ticked)
    }
}

@Composable
private fun Tick(on: Boolean) {
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier =
            Modifier
                .size(28.dp)
                .clip(shape)
                .background(if (on) PantopusColors.primary600 else PantopusColors.appBorderStrong)
                .padding(if (on) 0.dp else 2.dp)
                .clip(shape)
                .background(if (on) PantopusColors.primary600 else PantopusColors.appSurface),
        contentAlignment = Alignment.Center,
    ) {
        if (on) PantopusIconImage(PantopusIcon.Check, null, size = 18.dp, strokeWidth = 3f, tint = PantopusColors.appTextInverse)
    }
}

@Composable
private fun WeekAskRow(
    ask: WeekAsk,
    onOpen: () -> Unit,
) {
    val person = ask.people.singleOrNull()
    CareRow(
        ask.icon,
        CareTone.Sky,
        ask.title,
        ask.words,
        onOpen,
        Modifier.testTag("week.ask.${ask.key}"),
        leading = person?.let { { PersonCircle(it) } },
    )
}

@Composable
fun PersonCircle(
    person: PersonDot,
    modifier: Modifier = Modifier,
    size: Dp = 38.dp,
) {
    Box(
        modifier = modifier.size(size).clip(CircleShape).background(person.tone.background),
        contentAlignment = Alignment.Center,
    ) {
        Text(person.letter, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = person.tone.foreground)
    }
}

/** After "Add these 3": what was added, with Undo, then the first of the asks on its own card. */
@Composable
@Suppress("LongParameterList")
fun YourWeekAdded(
    addedTitle: String,
    addedWords: String,
    onUndo: () -> Unit,
    ask: WeekAsk?,
    yes: DecisionButton,
    no: DecisionButton,
    onAnswer: (DecisionButton) -> Unit,
    /** "1 more after this"; null: this is the last. */
    after: String?,
) {
    CareCard(Modifier.testTag("week.added")) {
        Row(
            modifier = Modifier.padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (!largestText) {
                Box(
                    modifier = Modifier.size(40.dp).clip(CircleShape).background(PantopusColors.success),
                    contentAlignment = Alignment.Center,
                ) { PantopusIconImage(PantopusIcon.Check, null, size = 20.dp, strokeWidth = 3f, tint = PantopusColors.appTextInverse) }
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(addedTitle, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                Text(addedWords, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
            }
            CareTextAction("Undo", onUndo, Modifier.testTag("week.undo"))
        }
    }
    if (ask == null) return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        CareSectionTitle("Now, one at a time")
        CareCard(Modifier.testTag("week.now")) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.semantics(mergeDescendants = true) {},
                ) {
                    if (!largestText && ask.people.isNotEmpty()) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy((-10).dp),
                        ) { ask.people.forEach { PersonCircle(it, size = 44.dp) } }
                    }
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(ask.title, fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                        Text(ask.words, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
                    }
                }
                CareButtons(
                    listOf(
                        {
                                place ->
                            CareButton(yes.label, { onAnswer(yes) }, place.testTag("week.${yes.key}"), kind = CareButtonKind.Filled)
                        },
                        { place -> CareButton(no.label, { onAnswer(no) }, place.testTag("week.${no.key}")) },
                    ),
                )
            }
        }
        after?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary, textAlign = TextAlign.Center) }
    }
}
