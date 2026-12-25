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
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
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
    /** Null: no forecast for that day. */
    val weather: PantopusIcon?,
    val temperature: String,
    /** "Partly Cloudy", for whoever hears the page. */
    val weatherWords: String? = null,
    /** On the household's list, or added: it can't be ticked. */
    val settled: Boolean = false,
    /** "Already on the list". */
    val note: String? = null,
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

/** The house's jobs together (07-ui-design-spec.md, section 8), with one button that counts what is ticked. */
@Composable
@Suppress("LongParameterList")
fun WeekHouse(
    jobs: List<WeekJob>,
    ticked: Set<String>,
    onTick: (WeekJob) -> Unit,
    /** "Sam will see these too.", said before the tap; null: nobody else lives there. */
    whoSees: String?,
    onAdd: () -> Unit,
    title: String = "For the house",
    adding: Boolean = false,
    /** Offline, or something else is being sent: nothing can be ticked or added. */
    enabled: Boolean = true,
    /** Why the last tap added nothing, or not everything. */
    problem: String? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CareSectionTitle(title)
        CareCard(Modifier.testTag("week.house")) {
            jobs.forEachIndexed { index, job ->
                if (index > 0) CareRowDivider()
                WeekJobRow(job, job.settled || job.key in ticked, enabled && !adding) { onTick(job) }
            }
            val open = jobs.any { !it.settled }
            // Everything is on the list already: there is nothing to press, and nobody will see anything new.
            if (open || problem != null) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp, top = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (open) {
                        CareButton(
                            addWords(ticked.size, adding),
                            onAdd,
                            Modifier.fillMaxWidth().testTag("week.add"),
                            kind = CareButtonKind.Filled,
                            enabled = ticked.isNotEmpty() && enabled,
                            busy = adding,
                        )
                    }
                    problem?.let { WeekProblemLine(it) }
                    if (open) whoSees?.let { WeekSmallLine(it, TextAlign.Center) }
                }
            }
        }
    }
}

private fun addWords(
    count: Int,
    adding: Boolean,
): String =
    when {
        adding -> "Adding…"
        count == 0 -> "Pick at least one"
        count == 1 -> "Add this one"
        else -> "Add these $count"
    }

/** What sends a message, listed: each is asked on its own. */
@Composable
fun WeekThen(
    asks: List<WeekAsk>,
    onAsk: (WeekAsk) -> Unit,
    note: String? = "These send a message, so we ask you one at a time.",
) {
    if (asks.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CareSectionTitle("Then, one at a time")
        CareRows(asks, Modifier.testTag("week.asks")) { ask -> WeekAskRow(ask) { onAsk(ask) } }
        note?.let { WeekSmallLine(it, TextAlign.Start, Modifier.padding(horizontal = 2.dp)) }
    }
}

@Composable
private fun WeekSmallLine(
    words: String,
    align: TextAlign,
    modifier: Modifier = Modifier,
) = Text(words, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary, textAlign = align, modifier = modifier)

/** Why something didn't happen, where it was pressed. */
@Composable
fun WeekProblemLine(
    words: String,
    modifier: Modifier = Modifier,
) = Text(
    words,
    fontSize = 15.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
    color = PantopusColors.appText,
    modifier = modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("week.problem"),
)

@Composable
private fun WeekJobRow(
    job: WeekJob,
    ticked: Boolean,
    enabled: Boolean,
    onTick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(
                    if (job.settled) {
                        Modifier.semantics(mergeDescendants = true) {}
                    } else {
                        Modifier.toggleable(value = ticked, enabled = enabled, role = Role.Checkbox, onValueChange = { onTick() })
                    },
                ).heightIn(min = 72.dp)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .testTag("week.job.${job.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (!largestText) WeekJobDay(job)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(job.title, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            val day = "${job.day}, ${job.temperature}".removeSuffix(", –")
            val words = if (largestText) "$day. ${job.why}" else job.why
            Text(words, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
            job.note?.let {
                Text(it, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            }
        }
        if (job.settled) {
            PantopusIconImage(PantopusIcon.Check, null, size = 24.dp, strokeWidth = 2.75f, tint = PantopusColors.success)
        } else {
            Tick(ticked)
        }
    }
}

@Composable
private fun WeekJobDay(job: WeekJob) =
    Column(
        modifier = Modifier.width(46.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(job.day, fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        job.weather?.let {
            PantopusIconImage(it, job.weatherWords, size = 19.dp, strokeWidth = 1.8f, tint = PantopusColors.appTextSecondary)
        }
        Text(
            job.temperature,
            fontSize = 13.sp,
            lineHeight = 17.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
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

/** Something was done: what, who sees it, and the way back. */
@Composable
fun WeekDoneCard(
    title: String,
    words: String?,
    tag: String,
    /** Null: there is no way back any more. */
    action: String? = "Undo",
    onAction: () -> Unit = {},
    problem: String? = null,
    enabled: Boolean = true,
) = CareCard(Modifier.testTag(tag)) {
    val button: @Composable () -> Unit = {
        action?.let { CareTextAction(it, onAction, Modifier.testTag("$tag.action"), enabled = enabled) }
    }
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
            Column(modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
                Text(title, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                words?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
            }
            problem?.let { WeekProblemLine(it, Modifier.padding(top = 4.dp)) }
            if (largestText) button()
        }
        if (!largestText) button()
    }
}

/** The one being asked now. Its [WeekAsk.words] are the person's own reason: whoever is asked never sees them. */
@Composable
@Suppress("LongParameterList")
fun WeekQuestion(
    ask: WeekAsk,
    buttons: List<@Composable (Modifier) -> Unit>,
    /** "1 more after this", or that this one sends a message; null: nothing to say. */
    after: String?,
    modifier: Modifier = Modifier,
    /** "Sam gets:", and the exact words. */
    sentLabel: String? = null,
    sent: String? = null,
    /** Whom to ask, when more than one person could be. */
    choose: (@Composable () -> Unit)? = null,
    problem: String? = null,
    /** Goes on to the next one without answering this one. */
    onSkip: (() -> Unit)? = null,
) = Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    CareSectionTitle("Now, one at a time")
    CareCard(Modifier.testTag("week.now")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.semantics(mergeDescendants = true) {},
            ) {
                if (!largestText && ask.people.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy((-10).dp)) {
                        ask.people.take(MOST_CIRCLES).forEach { PersonCircle(it, size = 44.dp) }
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        ask.title,
                        fontSize = 18.sp,
                        lineHeight = 24.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        modifier = Modifier.semantics { heading() },
                    )
                    if (ask.words.isNotBlank()) {
                        Text(ask.words, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
                    }
                }
            }
            choose?.invoke()
            sent?.let { words ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    sentLabel?.let {
                        Text(
                            it,
                            fontSize = 14.sp,
                            lineHeight = 19.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.appTextSecondary,
                        )
                    }
                    SentWords(words)
                }
            }
            problem?.let { WeekProblemLine(it) }
            if (buttons.isNotEmpty()) CareButtons(buttons)
        }
    }
    after?.let { WeekSmallLine(it, TextAlign.Center) }
    onSkip?.let { CareTextAction("Skip for now", it, Modifier.testTag("week.skip")) }
}

private const val MOST_CIRCLES = 3
