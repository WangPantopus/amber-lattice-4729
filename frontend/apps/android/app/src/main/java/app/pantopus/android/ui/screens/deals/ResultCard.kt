@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealBadgeDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImage

/*
 * What a result shows first (docs/product/deal-agent/17-founder-review.md, 2.2; drawing 80): the photo of the thing or the
 * person, the price as the largest thing on the card, the badge, one line of what matters, and why it was chosen, closed.
 */

private val CARD = RoundedCornerShape(14.dp)

/** "$230 delivered Saturday": the amount large, what it is for beside it. */
@Composable
fun BigPrice(
    line: String,
    modifier: Modifier = Modifier,
) {
    val (price, rest) = if (line.startsWith("$")) line.substringBefore(' ') to line.substringAfter(' ', "") else line to ""
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(fontSize = if (rest.isEmpty() && !price.startsWith("$")) 21.sp else 28.sp, letterSpacing = (-0.6).sp)) {
                append(price)
            }
            if (rest.isNotEmpty()) append(" $rest")
        },
        fontSize = 17.sp,
        lineHeight = 33.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = modifier.semantics { heading() },
    )
}

/** The photo of a thing; without one its kind as a drawing, never an empty box. */
@Composable
fun ThingPhoto(
    /** An address, or the picture itself. */
    photo: Any?,
    modifier: Modifier = Modifier,
    icon: PantopusIcon = PantopusIcon.Package,
) = Box(modifier = modifier.background(PantopusColors.primary50), contentAlignment = Alignment.Center) {
    PantopusIconImage(icon, null, size = 26.dp, tint = PantopusColors.primary300)
    if (photo != null) {
        AsyncImage(model = photo, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
    }
}

/** The one that is recommended: large, framed, and with the page's filled button on it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList")
fun ResultCard(
    /** "$230 delivered Saturday" */
    price: String,
    badge: DealBadgeDto?,
    /** When, and whether everything asked for is confirmed. */
    lines: List<String>,
    modifier: Modifier = Modifier,
    /** A photo from edge to edge. */
    photo: (@Composable () -> Unit)? = null,
    /** What it is called, or who. */
    who: (@Composable () -> Unit)? = null,
    /** "$45 below asking": only what is on record. */
    difference: String? = null,
    action: DealAction? = null,
    why: (@Composable ColumnScope.() -> Unit)? = null,
) = Column(
    modifier =
        modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(PantopusColors.appSurface)
            .border(2.dp, PantopusColors.primary600, CARD),
) {
    photo?.invoke()
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        who?.invoke()
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.Start),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            BigPrice(price)
            DealBadge(badge, Modifier.align(Alignment.CenterVertically))
        }
        difference?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.success)
        }
        lines.filter { it.isNotBlank() }.forEach {
            Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText)
        }
        why?.let { WhyThisOne(it) }
        action?.let {
            CareButton(
                it.label,
                it.onClick,
                Modifier.fillMaxWidth().padding(top = 4.dp).testTag(it.tag),
                kind = CareButtonKind.Filled,
                enabled = it.enabled,
                busy = it.busy,
            )
        }
    }
}

/** "Why I chose this one ›", closed at first; it opens in place. */
@Composable
private fun WhyThisOne(content: @Composable ColumnScope.() -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.Button) { open = !open }
                .semantics(mergeDescendants = true) { stateDescription = if (open) "Open" else "Closed" }
                .heightIn(min = 44.dp)
                .testTag("result.why"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            "Why I chose this one",
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary700,
        )
        PantopusIconImage(
            if (open) PantopusIcon.ChevronDown else PantopusIcon.ChevronRight,
            null,
            size = 16.dp,
            tint = PantopusColors.primary700,
        )
    }
    if (open) DealGroup(content = content)
}

/** Another one that fits: a row that opens, with its picture small. */
@Composable
@Suppress("LongParameterList")
fun ResultRow(
    price: String,
    lines: List<String>,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    badge: DealBadgeDto? = null,
    more: (@Composable ColumnScope.() -> Unit)? = null,
    picture: @Composable () -> Unit,
) = Row(
    modifier =
        modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}
            .heightIn(min = 64.dp)
            .padding(horizontal = 14.dp, vertical = 11.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
    Box(modifier = Modifier.align(Alignment.Top).size(56.dp).clip(RoundedCornerShape(10.dp))) { picture() }
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(price, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        lines.filter { it.isNotBlank() }.forEach {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
        DealBadge(badge, Modifier.padding(top = 3.dp))
        more?.invoke(this)
    }
    PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
}
