package app.pantopus.android.ui.screens.place.today

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.hub.MorningBriefChoiceDto
import app.pantopus.android.data.api.models.hub.MorningBriefDto
import app.pantopus.android.data.api.models.hub.MorningBriefGroupDto
import app.pantopus.android.data.api.models.hub.MorningBriefLineDto
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.place.detail.TodayTextAction
import app.pantopus.android.ui.screens.place.today.magazine.openOutside
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * Today's long brief (founder, 2026-12-04) on At home, in place of the one-line summary: the day in groups, each line one
 * fetched fact with its source (an Around you line links to its page). The once-only question, "What should your brief
 * watch for?", shows under it while the server says to ask, and opens again from the card's last line. Twin: web
 * `TodayDayBrief.tsx`.
 */

/** True when the server sent a brief with something in it. */
val MorningBriefDto.shows: Boolean get() = groups.any { it.lines.isNotEmpty() }

/** The brief once answered here, before the next read says so: no longer asking, the chips as saved ([chosen]; null keeps them). */
internal fun MorningBriefDto.answered(chosen: Set<String>?): MorningBriefDto =
    copy(
        question =
            question?.let { asked ->
                asked.copy(
                    ask = false,
                    choices = chosen?.let { on -> asked.choices.map { it.copy(selected = it.id in on) } } ?: asked.choices,
                )
            },
    )

/** The card on Today's At home: "YOUR DAY" and the date, each group and its lines, then the question or the way back to it. */
@Composable
fun TodayDayBriefCard(
    brief: MorningBriefDto,
    questionUi: BriefQuestionUi,
    onReopen: () -> Unit,
    onAnswer: (Set<String>?) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (!brief.shows) return
    val question = brief.question
    val asking = question != null && (questionUi.reopened || question.ask)
    val shape = RoundedCornerShape(Radii.xl2)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4)
                .testTag("todayDayBrief"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        DayBriefHeading(brief)
        brief.groups.filter { it.lines.isNotEmpty() }.forEach { DayBriefGroup(it) }
        when {
            question == null -> Unit
            asking -> BriefQuestion(question.choices, questionUi, onAnswer)
            else ->
                TodayTextAction(
                    "Choose what your brief watches for",
                    onClick = onReopen,
                    modifier = Modifier.testTag("todayBriefChoose"),
                )
        }
    }
}

/** "YOUR DAY", with the day ("Friday, Dec 4") at the right. */
@Composable
private fun DayBriefHeading(brief: MorningBriefDto) {
    val day = remember(brief.date) { dayLabel(brief.date) }
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(
            brief.title.orEmpty().ifBlank { "Your day" }.uppercase(Locale.getDefault()),
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        day?.let { Text(it, style = PantopusTextStyle.caption, color = PantopusColors.appTextMuted) }
    }
}

private fun dayLabel(date: String?): String? =
    date?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        ?.format(DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.getDefault()))

/** A group's title in bold, then its lines. */
@Composable
private fun DayBriefGroup(group: MorningBriefGroupDto) {
    val context = LocalContext.current
    Column(
        modifier = Modifier.fillMaxWidth().testTag("todayBriefGroup_${group.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(
            group.title,
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        group.lines.forEachIndexed { index, line ->
            val text =
                remember(line, group.lines.getOrNull(index + 1)) {
                    lineText(line, group.lines.getOrNull(index + 1)) { url -> openOutside(context, url) }
                }
            Text(text, style = PantopusTextStyle.body, lineHeight = 22.sp, color = PantopusColors.appText)
        }
    }
}

private val SOURCE_LINK =
    TextLinkStyles(SpanStyle(color = PantopusColors.primary600, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp))

/**
 * A line and its source: a link to the source's page, or the source's name as plain text. A source without a page named
 * on the next line too is named once, after the last of them.
 */
private fun lineText(
    line: MorningBriefLineDto,
    next: MorningBriefLineDto?,
    open: (String) -> Unit,
): AnnotatedString {
    val source = line.source
    val url = source?.url?.takeIf { it.isNotBlank() }
    val label = source?.label.orEmpty()
    // The source's name never breaks across lines ("Federal" / "Highway Administration ↗"), as on web and iPhone.
    val whole = label.replace(' ', '\u00A0')
    val namedNext = url == null && next?.source?.let { it.url.isNullOrBlank() && it.label == label } == true
    return buildAnnotatedString {
        append(line.text)
        when {
            label.isBlank() || namedNext -> Unit
            url != null -> {
                append(" ")
                withLink(LinkAnnotation.Clickable(tag = url, styles = SOURCE_LINK) { open(url) }) { append("$whole ↗") }
            }
            else -> {
                append(" ")
                withStyle(SpanStyle(color = PantopusColors.appTextMuted, fontSize = 12.5.sp)) { append(whole) }
            }
        }
    }
}

/** "What should your brief watch for?": the chips (as saved, or as the server suggests), "Not now" and "Save". */
@Composable
private fun BriefQuestion(
    choices: List<MorningBriefChoiceDto>,
    ui: BriefQuestionUi,
    onAnswer: (Set<String>?) -> Unit,
) {
    var chosen by rememberSaveable(choices) { mutableStateOf(choices.filter { it.selected }.map { it.id }) }
    val options = remember(choices) { choices.map { ChipPickerOption(it.id, it.label) } }
    Column(
        modifier = Modifier.fillMaxWidth().testTag("todayBriefQuestion"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Column(modifier = Modifier.padding(top = Spacing.s2), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "What should your brief watch for?",
                style = PantopusTextStyle.body,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            Text("Asked once. You can change it here any time.", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
        ChipPicker(
            options = options,
            selectedIds = chosen.toSet(),
            onSelectionChange = { next -> chosen = choices.map { it.id }.filter { it in next } },
            modifier = Modifier.padding(top = Spacing.s1),
            testTag = "todayBriefChoice",
            minChipHeight = 48.dp,
        )
        if (ui.failed) {
            Text(
                "Couldn’t save that. Try again.",
                style = PantopusTextStyle.caption,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.error,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        Row(modifier = Modifier.fillMaxWidth().padding(top = Spacing.s1), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            GhostButton(
                "Not now",
                onClick = { onAnswer(null) },
                modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("todayBriefNotNow"),
                isEnabled = !ui.saving,
            )
            PrimaryButton(
                "Save",
                onClick = { onAnswer(chosen.toSet()) },
                modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("todayBriefSave"),
                isEnabled = !ui.saving,
            )
        }
    }
}
