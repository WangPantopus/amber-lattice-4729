@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.ReadPermission
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay

/*
 * The short sheet of an instruction (docs/product/deal-agent/17-founder-review.md, 2.1; drawings 77 and 78): the goal in one
 * line, the levels, a few essentials, one row for the rest that can stay closed, what the person gets, the whole permission, and
 * only then the button. It is never pinned: nobody allows what they haven't scrolled past.
 */

private val CARD = RoundedCornerShape(14.dp)
private const val NOT_OFFERED = 0.55f

/** Until the row has opened. */
private const val OPENS = 350L

/** While newer terms are read back, what was read before stays, paler. */
private const val OLDER = 0.6f

/** How much Pantopus does: one list, and exactly one of it chosen. One that isn't offered is there only with its reason. */
@Composable
fun LevelChoices(
    levels: List<DealLevelDto>,
    chosen: String,
    onChoose: (String) -> Unit,
    tag: String,
) {
    // One that waits for a verification has a card of its own under the list, with the way there.
    val shown = levels.filter { it.offered || (!it.why.isNullOrBlank() && it.blocked?.needs.isNullOrEmpty()) }
    // Only one way there is nothing to choose.
    if (shown.size < 2) return
    DealGroup {
        shown.forEach { level ->
            val line = if (level.offered) listOfNotNull(level.line, level.also).joinToString(" ") else level.why
            DealChoice(
                level.title,
                line,
                chosen = level.id == chosen,
                onChoose = { onChoose(level.id) },
                modifier = Modifier.testTag("$tag.${level.id}").alpha(if (level.offered) 1f else NOT_OFFERED),
                enabled = level.offered,
                radio = true,
            )
        }
    }
}

/**
 * The rest of the rules on one row, which says what is in it and opens in place. A mistake in there opens it, and every press of the
 * button leads to it again.
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
fun AdjustRow(
    line: String?,
    wrong: Boolean,
    tag: String,
    title: String = "Adjust negotiation preferences",
    /** The sheet was opened for something in there: "Repeat this". */
    startsOpen: Boolean = false,
    /** How often they tried to go on. */
    tries: Int = 0,
    content: @Composable ColumnScope.() -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(startsOpen) }
    val here = remember { BringIntoViewRequester() }
    LaunchedEffect(wrong) { if (wrong) open = true }
    LaunchedEffect(tries) {
        if (tries == 0 || !wrong) return@LaunchedEffect
        open = true
        delay(OPENS)
        here.bringIntoView()
    }
    DealGroup(Modifier.bringIntoViewRequester(here)) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(CARD)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, if (open) PantopusColors.primary300 else PantopusColors.appBorder, CARD)
                    .clickable(role = Role.Button) { open = !open }
                    .semantics(mergeDescendants = true) { stateDescription = if (open) "Open" else "Closed" }
                    .heightIn(min = 50.dp)
                    .padding(horizontal = 14.dp, vertical = 11.dp)
                    .testTag(tag),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    title,
                    fontSize = 16.sp,
                    lineHeight = 21.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.primary700,
                )
                line?.takeIf { !open && it.isNotBlank() }?.let {
                    Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
                }
            }
            PantopusIconImage(
                if (open) PantopusIcon.ChevronDown else PantopusIcon.ChevronRight,
                null,
                size = 18.dp,
                tint = PantopusColors.primary700,
            )
        }
        AnimatedVisibility(open) { DealGroup(content = content) }
    }
}

/** What an amount before fees leaves after them, right under it, or the other way around: the server's sum. */
@Composable
fun SumLine(
    text: String,
    settled: Boolean,
    modifier: Modifier = Modifier,
) = Text(
    text,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
    color = if (settled) PantopusColors.primary700 else PantopusColors.appTextMuted,
    modifier =
        modifier
            .fillMaxWidth()
            .background(if (settled) PantopusColors.primary50 else PantopusColors.appSurfaceSunken)
            .padding(horizontal = 14.dp, vertical = 9.dp),
)

/** Three check marks: a summary, never the permission. */
@Composable
fun WhatYouGet(
    lines: List<String>,
    settled: Boolean,
) {
    if (lines.isEmpty()) return
    DealGroup(Modifier.alpha(if (settled) 1f else OLDER).testTag("deal.get")) {
        DealLabel("What you get")
        lines.forEach { line ->
            Row(
                modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier.padding(top = 1.dp).size(20.dp).clip(CircleShape).background(PantopusColors.primary600),
                    contentAlignment = Alignment.Center,
                ) { PantopusIconImage(PantopusIcon.Check, null, size = 13.dp, strokeWidth = 3f, tint = PantopusColors.appTextInverse) }
                Text(
                    line,
                    fontSize = 15.sp,
                    lineHeight = 21.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** The permission itself, the server's list whole and word for word: what Pantopus may do, never does, what others see and until when. */
@Composable
fun WhatYouAllow(
    words: ReadPermission,
    settled: Boolean,
    /** What the page itself knows, and until when it counts. */
    ends: String?,
    /** What belongs to what others see: "This includes private matches near you." */
    also: String? = null,
    /** A line that promises something without another tap stands out. */
    promises: (String) -> Boolean = { false },
) = DealGroup(Modifier.alpha(if (settled) 1f else OLDER).testTag("deal.permission")) {
    DealLabel("What you allow")
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CARD)
                .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        words.allowed.forEach { PermissionLine(it, may = true, stands = promises(it)) }
        AllowHead("Never")
        words.never.forEach { PermissionLine(it, may = false) }
        val others = listOfNotNull(words.othersSee, also).filter { it.isNotBlank() }
        if (others.isNotEmpty()) {
            AllowHead("What others see")
            others.forEach { AllowText(it, "deal.permission.others") }
        }
        ends?.takeIf { it.isNotBlank() }?.let { AllowText(it, "deal.permission.ends") }
    }
}

@Composable
private fun AllowHead(text: String) =
    Text(
        text,
        fontSize = 14.sp,
        lineHeight = 19.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.primary700,
        modifier = Modifier.padding(top = 4.dp).semantics { heading() },
    )

@Composable
private fun AllowText(
    text: String,
    tag: String,
) = Text(text, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText, modifier = Modifier.testTag(tag))
