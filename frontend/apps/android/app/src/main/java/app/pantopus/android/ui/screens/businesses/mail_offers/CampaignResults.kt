@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailoffers.CampaignResultsPageDto
import app.pantopus.android.data.api.models.mailoffers.ResultsActionDto
import app.pantopus.android.data.api.models.mailoffers.ResultsHappenedDto
import app.pantopus.android.data.api.models.mailoffers.ResultsHeadDto
import app.pantopus.android.data.api.models.mailoffers.ResultsMeterDto
import app.pantopus.android.data.api.models.mailoffers.ResultsNextDto
import app.pantopus.android.data.api.models.mailoffers.ResultsRowDto
import app.pantopus.android.data.api.models.mailoffers.ResultsSectionDto
import app.pantopus.android.data.api.models.mailoffers.ResultsTableDto
import app.pantopus.android.data.api.models.mailoffers.ResultsTableRowDto
import app.pantopus.android.data.api.models.mailoffers.ResultsTileDto
import app.pantopus.android.data.api.models.mailoffers.ResultsWorthDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** What a results page's buttons do. */
internal class ResultsActions(
    /** Whether this person can do what the suggestion's button does; without that the button isn't drawn. */
    val canAct: (ResultsActionDto) -> Boolean,
    val onAct: (ResultsActionDto) -> Unit,
    val acting: Boolean,
    val onChooseCampaigns: () -> Unit,
    /** Saves what the business keeps of a sale (null forgets it); null for someone who can't say, who isn't asked. */
    val onMargin: ((Int?) -> Unit)? = null,
    val savingMargin: Boolean = false,
)

/**
 * A mail campaign's results, drawn from the page the server writes: what happened, whether it was worth it, what to try
 * next, then the detail in rows that open in place. Nothing is worked out here, so a number, a sentence and "Kept private"
 * read the same on the web, iPhone and Android. [controls]: Pause, Resume and End, under the budget.
 */
@Composable
internal fun CampaignResults(
    page: CampaignResultsPageDto,
    actions: ResultsActions,
    controls: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("mailResults")) {
        HeadCard(page.head, controls)
        page.happened?.let { HappenedCard(it) }
        page.worth?.let { WorthCard(it) }
        page.next?.let { NextCard(it, actions) }
        page.sections.forEach { SectionCard(it, actions) }
        NoteLine(page.footer.icon, page.footer.text, Modifier.testTag("mailResults.footer"))
    }
}

// ---- the answers ----

@Composable
private fun HeadCard(
    head: ResultsHeadDto,
    controls: @Composable () -> Unit,
) {
    ResultsCard(Modifier.testTag("mailResults.head")) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                head.title,
                color = PantopusColors.appText,
                fontSize = 19.sp,
                lineHeight = 24.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            Quiet(head.sub)
        }
        val (ink, fill) = toneColors(head.status.tone)
        Text(
            head.status.text,
            color = ink,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(fill)
                    .padding(horizontal = 10.dp, vertical = Spacing.s1)
                    .testTag("mailResults.status"),
        )
        head.state?.let { state ->
            Column(
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("mailResults.state"),
            ) {
                Strong(state.title)
                Body(state.body)
            }
        }
        head.meter?.let { Meter(it) }
        controls()
    }
}

@Composable
private fun Meter(meter: ResultsMeterDto) {
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("mailResults.meter"),
    ) {
        SideBySide(gap = Spacing.s2) { weight ->
            Text(meter.text, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = weight)
            Quiet(meter.readsText)
        }
        Bar(meter.fraction, PantopusColors.primary600, 8.dp)
        Quiet(listOfNotNull(meter.foot, meter.fee?.let { "$it." }).joinToString(" "))
    }
}

@Composable
private fun HappenedCard(happened: ResultsHappenedDto) {
    ResultsCard(Modifier.testTag("mailResults.happened")) {
        Over("What happened")
        Answer(happened.text)
        happened.note?.let { NoteLine("info", it) }
        if (happened.tiles.isNotEmpty()) Tiles(happened.tiles)
    }
}

@Composable
private fun WorthCard(worth: ResultsWorthDto) {
    ResultsCard(Modifier.testTag("mailResults.worth")) {
        Over("Was it worth it?")
        Tiles(worth.tiles)
        worth.note?.let { Quiet(it) }
    }
}

@Composable
private fun NextCard(
    next: ResultsNextDto,
    actions: ResultsActions,
) {
    ResultsCard(Modifier.testTag("mailResults.next")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(PantopusIcon.Lightbulb, contentDescription = null, size = 16.dp, tint = PantopusColors.business)
            Over("What to try next")
        }
        Strong(next.title)
        Body(next.body)
        val action = next.action
        if (action != null && actions.canAct(action)) {
            SuggestedButton(action.label, actions.acting, Modifier.testTag("mailResults.action")) { actions.onAct(action) }
        }
    }
}

/** A suggestion's button. */
@Composable
internal fun SuggestedButton(
    label: String,
    acting: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .clickable(enabled = !acting, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
    ) {
        if (acting) {
            CircularProgressIndicator(
                color = PantopusColors.business,
                strokeWidth = 2.dp,
                modifier = Modifier.width(20.dp).height(20.dp),
            )
        } else {
            Text(
                label,
                color = PantopusColors.businessDark,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** Up to three numbers beside each other; one under the other at the largest text sizes. */
@Composable
internal fun Tiles(tiles: List<ResultsTileDto>) {
    val tile: @Composable (ResultsTileDto, Modifier) -> Unit = { shown, modifier ->
        Column(
            verticalArrangement = Arrangement.spacedBy(3.dp),
            modifier =
                modifier
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(horizontal = Spacing.s3, vertical = 10.dp)
                    .semantics(mergeDescendants = true) {},
        ) {
            Text(
                shown.label,
                color = PantopusColors.appTextSecondary,
                fontSize = 11.5.sp,
                lineHeight = 15.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                shown.value,
                color =
                    when {
                        shown.isPrivate -> PantopusColors.appTextMuted
                        else -> valueColor(shown.tone)
                    },
                fontSize = if (shown.isPrivate) 14.sp else 19.sp,
                fontWeight = if (shown.isPrivate) FontWeight.SemiBold else FontWeight.ExtraBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            shown.sub?.let { Quiet(it, 12.sp) }
        }
    }
    if (hugeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) { tiles.forEach { tile(it, Modifier.fillMaxWidth()) } }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.height(IntrinsicSize.Min)) {
            tiles.forEach { tile(it, Modifier.weight(1f).fillMaxHeight()) }
        }
    }
}

// ---- the detail ----

/** One section: a closed row with the one line that stands for it, or open with all of it. */
@Composable
private fun SectionCard(
    section: ResultsSectionDto,
    actions: ResultsActions,
) {
    if (section.key == "expect") {
        // Before the mail arrives there is nothing else to read: a plain card.
        ResultsCard(Modifier.testTag("mailResults.expect")) {
            Over(section.title)
            SectionBody(section, actions)
        }
        return
    }
    var open by rememberSaveable(section.key) { mutableStateOf(section.startsOpen) }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .testTag("mailResults.section.${section.key}"),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClickLabel = if (open) "Close it" else "Open it") { open = !open }
                    .heightIn(min = 66.dp)
                    .padding(horizontal = 14.dp, vertical = Spacing.s3)
                    .semantics { stateDescription = if (open) "Open" else "Closed" }
                    .testTag("mailResults.fold.${section.key}"),
        ) {
            resultsIcon(section.icon)?.let { icon ->
                PantopusIconImage(icon, contentDescription = null, size = 18.dp, tint = PantopusColors.business)
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                Text(section.title, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Quiet(section.summary)
            }
            PantopusIconImage(
                if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
        AnimatedVisibility(visible = open) {
            Column(
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s1, bottom = Spacing.s4),
            ) { SectionBody(section, actions) }
        }
    }
}

@Composable
private fun SectionBody(
    section: ResultsSectionDto,
    actions: ResultsActions,
) {
    section.intro?.let { Quiet(it) }
    val ask = section.ask
    if (ask?.kind == "margin" && actions.onMargin != null) {
        MarginAsk(ask, actions.savingMargin, actions.onMargin)
        if (section.rows.isNotEmpty()) Rule()
    }
    section.rows.forEach { ResultsRow(it) }
    section.table?.let { CompareTable(it) }
    section.callout?.let { callout ->
        Column(
            verticalArrangement = Arrangement.spacedBy(3.dp),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.successBg)
                    .border(1.dp, PantopusColors.successLight, RoundedCornerShape(Radii.md))
                    .padding(Spacing.s3)
                    .semantics(mergeDescendants = true) {},
        ) {
            Text(callout.title, color = PantopusColors.success, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(callout.body, color = PantopusColors.appText, fontSize = 13.sp, lineHeight = 18.sp)
        }
    }
    section.note?.let { note -> if (section.table != null) Quiet(note.text) else NoteLine(note.icon, note.text) }
    if (section.choices.isNotEmpty()) {
        GhostButton("Choose campaigns", actions.onChooseCampaigns, Modifier.fillMaxWidth().testTag("mailResults.chooseCampaigns"))
    }
    section.action?.takeIf(actions.canAct)?.let { action ->
        GhostButton(action.label, { actions.onAct(action) }, Modifier.fillMaxWidth().testTag("mailResults.section.${section.key}.action"))
    }
}

@Composable
internal fun Rule() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

/** One line of a section; a kind this app doesn't know draws nothing. */
@Composable
internal fun ResultsRow(row: ResultsRowDto) {
    when (row.kind) {
        "rule" -> Rule()
        "heading" ->
            Text(
                row.label,
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
        "line", "bar" ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.semantics(mergeDescendants = true) {}) {
                SideBySide(gap = Spacing.s3) { weight ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = weight) {
                        Text(
                            row.label,
                            color = PantopusColors.appText,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            fontWeight = if (row.strong) FontWeight.SemiBold else FontWeight.Normal,
                        )
                        row.sub?.let { Quiet(it, 12.5.sp) }
                    }
                    Text(
                        row.value,
                        color =
                            when {
                                row.isPrivate -> PantopusColors.appTextMuted
                                // A bar's tone is the bar's.
                                row.kind == "line" -> valueColor(row.tone)
                                else -> PantopusColors.appText
                            },
                        fontSize = 15.sp,
                        lineHeight = 20.sp,
                        fontWeight =
                            when {
                                row.isPrivate -> FontWeight.Medium
                                row.strong -> FontWeight.Bold
                                else -> FontWeight.SemiBold
                            },
                    )
                }
                if (row.kind == "bar" && !row.isPrivate) {
                    Bar(row.fraction, if (row.tone == "accent") PantopusColors.business else PantopusColors.primary600, 6.dp)
                }
            }
    }
}

/** This campaign beside the chosen ones: a column each, or one under the other at the largest text sizes. */
@Composable
private fun CompareTable(table: ResultsTableDto) {
    fun value(
        row: ResultsTableRowDto,
        column: Int,
    ) = row.values.getOrNull(column)
    if (hugeText()) {
        table.columns.forEachIndexed { column, name ->
            Column(modifier = Modifier.semantics(mergeDescendants = true) {}) {
                Text(name, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                table.rows.forEach { row -> Body("${row.label}: ${value(row, column)?.value ?: "–"}") }
            }
        }
        return
    }
    // Three campaigns share the row with their labels; two have more room each.
    val wide = if (table.columns.size > 2) 66.dp else 92.dp
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.testTag("mailResults.compare")) {
        Row(
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            modifier = Modifier.clearAndSetSemantics {},
        ) {
            TableHeading(table.heading, TextAlign.Start, Modifier.weight(1f))
            table.columns.forEach { TableHeading(it, TextAlign.End, Modifier.width(wide)) }
        }
        table.rows.forEach { row ->
            val spoken = table.columns.mapIndexed { column, name -> "$name ${value(row, column)?.value ?: "–"}" }.joinToString(", ")
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                modifier = Modifier.clearAndSetSemantics { contentDescription = "${row.label}: $spoken" },
            ) {
                Text(row.label, color = PantopusColors.appText, fontSize = 14.sp, modifier = Modifier.weight(1f))
                table.columns.indices.forEach { column ->
                    val cell = value(row, column)
                    val hidden = cell?.isPrivate == true
                    Text(
                        cell?.value ?: "–",
                        color = if (hidden) PantopusColors.appTextMuted else PantopusColors.appText,
                        fontSize = if (hidden) 12.sp else 14.sp,
                        fontWeight = if (hidden) FontWeight.Medium else FontWeight.SemiBold,
                        textAlign = TextAlign.End,
                        modifier = Modifier.width(wide),
                    )
                }
            }
        }
    }
}

@Composable
private fun TableHeading(
    text: String,
    align: TextAlign,
    modifier: Modifier,
) {
    Text(
        text,
        color = PantopusColors.appTextSecondary,
        fontSize = 12.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.SemiBold,
        textAlign = align,
        maxLines = 3,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier,
    )
}

// ---- the pieces ----

@Composable
internal fun ResultsCard(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) { content() }
}

@Composable
internal fun Over(text: String) {
    Text(
        text.uppercase(),
        color = PantopusColors.appTextSecondary,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.6.sp,
        modifier =
            Modifier.semantics {
                heading()
                contentDescription = text
            },
    )
}

/** A card's answer, in one sentence. */
@Composable
internal fun Answer(
    text: String,
    color: Color = PantopusColors.appText,
) {
    Text(text, color = color, fontSize = 20.sp, lineHeight = 27.sp, fontWeight = FontWeight.Bold)
}

@Composable
internal fun Strong(text: String) {
    Text(text, color = PantopusColors.appText, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold)
}

@Composable
internal fun Body(text: String) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 14.sp, lineHeight = 21.sp)
}

@Composable
internal fun Quiet(
    text: String,
    size: TextUnit = 13.sp,
) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = size, lineHeight = 18.sp)
}

/** An icon beside a line of words. */
@Composable
internal fun NoteLine(
    icon: String,
    text: String,
    modifier: Modifier = Modifier,
    color: Color = PantopusColors.appTextSecondary,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = modifier.fillMaxWidth()) {
        resultsIcon(icon)?.let {
            PantopusIconImage(it, contentDescription = null, size = 14.dp, tint = color, modifier = Modifier.padding(top = 2.dp))
        }
        Text(text, color = color, fontSize = 13.sp, lineHeight = 18.sp)
    }
}

/** A length out of a whole; its row or card says the numbers. */
@Composable
internal fun Bar(
    fraction: Double,
    tint: Color,
    thick: Dp,
) {
    Box(Modifier.fillMaxWidth().height(thick).clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.appSurfaceSunken)) {
        val share = fraction.toFloat().coerceIn(0f, 1f)
        if (share > 0f) Box(Modifier.fillMaxWidth(share).height(thick).clip(RoundedCornerShape(Radii.pill)).background(tint))
    }
}

/** Words and their value on one line, or the value under the words at the largest text sizes. */
@Composable
private fun SideBySide(
    gap: Dp,
    content: @Composable (weight: Modifier) -> Unit,
) {
    if (hugeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) { content(Modifier) }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.Top) { content(Modifier.weight(1f)) }
    }
}

@Composable
internal fun hugeText(): Boolean = LocalDensity.current.fontScale >= HUGE_TEXT

private const val HUGE_TEXT = 1.6f

/** The page's names for icons and tones, as this app draws them. One it doesn't know is left out. */
private fun resultsIcon(name: String): PantopusIcon? =
    when (name) {
        "mail" -> PantopusIcon.Mail
        "tap" -> PantopusIcon.HandPointer
        "dollar" -> PantopusIcon.DollarSign
        "clock" -> PantopusIcon.Clock
        "compare" -> PantopusIcon.ArrowRightLeft
        "chart" -> PantopusIcon.BarChart3
        "people" -> PantopusIcon.Users
        "lock" -> PantopusIcon.Lock
        "info" -> PantopusIcon.Info
        else -> null
    }

/** The color of a number: good, bad or worth a look; any other tone is plain. */
private fun valueColor(tone: String?): Color =
    when (tone) {
        "success" -> PantopusColors.success
        "error" -> PantopusColors.error
        "warning" -> PantopusColors.warning
        else -> PantopusColors.appText
    }

private fun toneColors(tone: String): Pair<Color, Color> =
    when (tone) {
        "success" -> PantopusColors.success to PantopusColors.successBg
        "warning" -> PantopusColors.warning to PantopusColors.warningBg
        "error" -> PantopusColors.error to PantopusColors.errorBg
        "info" -> PantopusColors.info to PantopusColors.infoBg
        else -> PantopusColors.appTextSecondary to PantopusColors.appSurfaceSunken
    }
