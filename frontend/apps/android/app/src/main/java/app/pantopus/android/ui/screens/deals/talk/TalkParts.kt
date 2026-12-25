@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.talk

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.TalkItemDto
import app.pantopus.android.data.api.models.deals.TalkMoneyDto
import app.pantopus.android.data.api.models.deals.TalkOfferDto
import app.pantopus.android.data.api.models.deals.TalkStepDto
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealMarkedRow
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** Who made it and when: always said. What Pantopus wrote has its mark, for both people. */
@Composable
private fun ByLine(
    by: String,
    automatic: Boolean,
    whenLine: String?,
    strong: Boolean = false,
) {
    val who: @Composable (Modifier) -> Unit = { place ->
        Row(modifier = place, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (automatic) PantopusIconImage(PantopusIcon.Sparkles, null, size = 15.dp, tint = PantopusColors.magic)
            Text(
                by,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal,
                color = if (strong) PantopusColors.appText else PantopusColors.appTextSecondary,
            )
        }
    }
    val at: @Composable () -> Unit = {
        whenLine?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
    }
    if (largestText) {
        Column {
            who(Modifier)
            at()
        }
    } else {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            who(Modifier.weight(1f))
            at()
        }
    }
}

/** Why Pantopus did it. Only its own owner has these lines. */
@Composable
internal fun OwnReason(line: String) =
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append("${DealWords.ONLY_YOU}: ") }
            append(line)
        },
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = PantopusColors.primary700,
        modifier = Modifier.testTag("talk.why"),
    )

/**
 * One offer, whole: who, what changed, the total, the time and what is in it. A yes only ever stands under all of this. A screen
 * reader says what changed before the total, which is drawn above it.
 */
@Composable
@Suppress("LongParameterList")
internal fun OfferCard(
    by: String,
    offer: TalkOfferDto,
    modifier: Modifier = Modifier,
    automatic: Boolean = false,
    whenLine: String? = null,
    /** "Alex answered", over the offer as it stands then. */
    title: String? = null,
    why: List<String> = emptyList(),
    /** Its own rows, in place of a task's time and list. */
    inside: (@Composable ColumnScope.() -> Unit)? = null,
) = Column(
    modifier =
        modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(2.dp, PantopusColors.primary600, CARD)
            .padding(horizontal = 16.dp, vertical = 13.dp)
            .semantics { isTraversalGroup = true },
    verticalArrangement = Arrangement.spacedBy(2.dp),
) {
    ByLine(by, automatic, whenLine)
    title?.let {
        Text(it, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    }
    Text(
        offer.priceLine,
        fontSize = 26.sp,
        lineHeight = 32.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.6).sp,
        color = PantopusColors.appText,
        modifier =
            Modifier.testTag("offer.price").semantics {
                heading()
                traversalIndex = if (offer.changes.isEmpty()) 0f else AFTER_THE_CHANGES
            },
    )
    if (offer.changes.isNotEmpty()) {
        Column(modifier = Modifier.testTag("offer.changes")) {
            offer.changes.forEach {
                Text(it, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary700)
            }
        }
    }
    why.forEach { OwnReason(it) }
    Column(
        modifier =
            Modifier.padding(top = 8.dp).semantics {
                isTraversalGroup = true
                traversalIndex = AFTER_THE_TOTAL
            },
    ) { if (inside == null) WhatIsIn(offer) else inside() }
}

@Composable
private fun Line() = Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))

@Composable
private fun ColumnScope.WhatIsIn(offer: TalkOfferDto) {
    Line()
    Text(
        offer.timeLine ?: "No time yet",
        fontSize = 16.sp,
        lineHeight = 22.sp,
        color = if (offer.timeLine != null) PantopusColors.appText else PantopusColors.appTextSecondary,
        modifier = Modifier.padding(vertical = 8.dp).testTag("offer.time"),
    )
    offer.rows.forEach { row ->
        Line()
        DealMarkedRow(row, tight = true)
    }
    if (offer.extras.isNotEmpty()) {
        Line()
        DealNote("Part of the total", Modifier.padding(top = 8.dp))
        offer.extras.forEach { DealRow(it.label, it.value) }
    }
}

/** A question that waits for this person, large under the offer it is about. */
@Composable
internal fun QuestionCard(
    name: String,
    question: String,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.primary50)
            .border(2.dp, PantopusColors.primary600, CARD)
            .padding(horizontal = 16.dp, vertical = 13.dp)
            .semantics(mergeDescendants = true) {}
            .testTag("talk.question"),
    verticalArrangement = Arrangement.spacedBy(3.dp),
) {
    DealNote("$name asks")
    Text(
        question,
        fontSize = 20.sp,
        lineHeight = 27.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.padding(horizontal = 2.dp),
    )
    DealNote("Your answer completes the offer.")
}

/** A step that isn't the one a yes would be about, in a few lines. */
@Composable
internal fun StepCard(
    step: TalkStepDto,
    why: List<String>,
) = Column(
    modifier =
        Modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, CARD)
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .semantics(mergeDescendants = true) {}
            .testTag("talk.step.${step.kind}"),
    verticalArrangement = Arrangement.spacedBy(1.dp),
) {
    ByLine(if (step.isPlain) step.title else step.by, step.automatic, step.whenLine, strong = step.isPlain)
    if (!step.isPlain) {
        Text(step.title, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
    } else if (step.automatic) {
        DealNote(step.by)
    }
    step.offer?.inShort()?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
    why.forEach { OwnReason(it) }
}

/** "$10 more · Adds haul-away and disposal", and of a first offer what is in it. */
private fun TalkOfferDto.inShort(): String? = changes.joinToString(" · ").ifEmpty { line ?: timeLine }?.takeIf { it.isNotBlank() }

/** The way to a discussion, under the bid or on the task it is about: "For discussion", and where it stands. */
@Composable
internal fun TalkLink(
    live: Boolean,
    line: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    /** "$85 on the table" */
    strong: String? = null,
) = Row(
    modifier =
        modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, CARD)
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}
            .height(IntrinsicSize.Min),
    verticalAlignment = Alignment.CenterVertically,
) {
    Box(modifier = Modifier.width(4.dp).fillMaxHeight().background(if (live) PantopusColors.primary600 else PantopusColors.appBorderStrong))
    Column(
        modifier = Modifier.weight(1f).padding(start = 12.dp, top = 11.dp, bottom = 11.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            if (live) DealWords.FOR_DISCUSSION else "Discussion ended",
            fontSize = 16.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (live) PantopusColors.primary700 else PantopusColors.appText,
        )
        Text(standing(strong, line), fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
    }
    PantopusIconImage(PantopusIcon.ChevronRight, null, Modifier.padding(horizontal = 12.dp), size = 18.dp, tint = PantopusColors.primary700)
}

private fun standing(
    strong: String?,
    line: String?,
) = buildAnnotatedString {
    strong?.takeIf { it.isNotBlank() }?.let {
        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)) { append(it) }
        if (!line.isNullOrBlank()) append(" · ")
    }
    line?.let { append(it) }
}

/** Somebody who suggested terms, in a list: who, what is on the table and whose turn it is. */
@Composable
internal fun TalkPersonCard(
    item: TalkItemDto,
    onOpen: () -> Unit,
    /** A helper reads which task it is about. */
    withTask: Boolean = false,
) = DealCard(
    listOfNotNull(item.title?.takeIf { withTask }, item.with.name).joinToString(" · "),
    item.with.ratingLine?.takeUnless { withTask },
    Modifier.testTag("talk.item"),
    onClick = onOpen,
) { Text(standing(item.line, item.statusLine), fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }

/** Whose clock the times are on, where the phone's is another. */
@Composable
internal fun ClockNote(zone: String?) {
    zone.otherClockName()?.let { DealNote(DealWords.atTheTask(it), Modifier.testTag("talk.clock")) }
}

/** What an offer comes to for whoever reads it: their own numbers, which the other person never gets. */
@Composable
internal fun TalkMoney(money: TalkMoneyDto) =
    DealGroup(Modifier.testTag("talk.money")) {
        DealLabel(DealWords.ONLY_YOU)
        DealRows(money.rows)
        money.line?.takeIf { it.isNotBlank() }?.let { said ->
            // "Estimated $44 per hour. $66 for 90 minutes…": the first sentence is its title.
            val end = said.indexOf(". ").takeIf { it in 1..LONGEST_TITLE }
            DealCard(
                if (end == null) said else said.take(end),
                end?.let { said.drop(it + 2) },
                Modifier.testTag("talk.moneyLine"),
                tone = if (money.tone == "warn") DealTone.Warn else DealTone.Info,
            )
        }
        money.warnings.forEach { DealCard(it.line, null, Modifier.testTag("talk.warning.${it.kind}"), tone = DealTone.Warn) }
    }

private val CARD = RoundedCornerShape(14.dp)
private const val LONGEST_TITLE = 60
private const val AFTER_THE_CHANGES = 1f
private const val AFTER_THE_TOTAL = 2f
