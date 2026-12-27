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
import app.pantopus.android.data.api.models.deals.DealCardDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.discoverhub.DiscoverHubViewModel.Companion.iconForListingCategory
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImage

/*
 * What a result shows first (docs/product/deal-agent/17-founder-review.md, 2.2; drawing 80): the photo of the thing or the
 * person, the price as the largest thing on the card, the badge, one line of what matters, and why it was chosen, closed.
 */

private val CARD = RoundedCornerShape(14.dp)

/** "$230 delivered": the amount is the largest thing on the card, and what it is for stands beside it. */
@Composable
fun BigPrice(
    price: String,
    note: String?,
    modifier: Modifier = Modifier,
) = Text(
    buildAnnotatedString {
        withStyle(SpanStyle(fontSize = 28.sp, letterSpacing = (-0.6).sp)) { append(price) }
        note?.takeIf { it.isNotBlank() }?.let { append(" $it") }
    },
    fontSize = 17.sp,
    lineHeight = 33.sp,
    fontWeight = FontWeight.Bold,
    color = PantopusColors.appText,
    modifier = modifier.semantics { heading() },
)

/** What a card shows from an older sentence, "$230 delivered Saturday", where the server sends no card yet. */
internal fun cardFrom(
    title: String,
    line: String?,
    why: String? = null,
): DealCardDto {
    val isAmount = title.startsWith("$")
    return DealCardDto(
        price = if (isAmount) title.substringBefore(' ') else title,
        priceNote = title.substringAfter(' ', "").takeIf { isAmount },
        completeLine = line,
        why = why,
    )
}

/** The photo of a thing; without one its kind as a drawing, never an empty box. */
@Composable
fun ThingPhoto(
    /** An address, or the picture itself. */
    photo: Any?,
    modifier: Modifier = Modifier,
    /** What to draw without one. */
    category: String? = null,
) = Box(modifier = modifier.background(PantopusColors.primary50), contentAlignment = Alignment.Center) {
    PantopusIconImage(category?.let(::iconForListingCategory) ?: PantopusIcon.Package, null, size = 30.dp, tint = PantopusColors.primary300)
    if (photo != null) {
        AsyncImage(model = photo, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
    }
}

/** "You receive $344.25 after the card fee", right under what the buyer pays (17-founder-review.md, 1.5). */
@Composable
internal fun Leaves(
    line: String?,
    modifier: Modifier = Modifier,
) {
    if (line == null) return
    Text(
        line,
        fontSize = 15.sp,
        lineHeight = 21.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.primary700,
        modifier = modifier,
    )
}

/** "$45 below asking", under the price: only what is on record. */
@Composable
internal fun BelowAsking(difference: String?) {
    val line = difference?.takeIf { it.isNotBlank() } ?: return
    Text(line, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.success)
}

/** "Private match", over a title: who can see a thing is read before what it is. */
@Composable
fun AudienceLabel(
    text: String?,
    modifier: Modifier = Modifier,
    /** A list of both kinds says it for a public listing too. */
    isPrivate: Boolean = true,
) {
    val line = text?.takeIf { it.isNotBlank() } ?: return
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        val ink = if (isPrivate) PantopusColors.primary700 else PantopusColors.appTextSecondary
        PantopusIconImage(if (isPrivate) PantopusIcon.Lock else PantopusIcon.Globe, null, size = 13.dp, tint = ink)
        Text(line, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold, color = ink)
    }
}

/** The one that is recommended: large, framed, and with the page's filled button on it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList")
fun ResultCard(
    card: DealCardDto,
    badge: DealBadgeDto?,
    modifier: Modifier = Modifier,
    /** A photo from edge to edge. */
    photo: (@Composable () -> Unit)? = null,
    /** What it is called, or who. */
    who: (@Composable () -> Unit)? = null,
    /** What the seller is left with, right under the price. */
    leaves: String? = null,
    /** "Fees included", under the price as well. */
    fees: String? = null,
    /** What else has to be read before the button. */
    lines: List<String> = emptyList(),
    /** Right under the card's own line: what can be done about it. */
    underLine: (@Composable () -> Unit)? = null,
    action: DealAction? = null,
    /** Under "Why I chose this one", after the reason. */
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
            BigPrice(card.price, card.priceNote)
            DealBadge(badge, Modifier.align(Alignment.CenterVertically))
        }
        Leaves(leaves)
        fees?.let { Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary) }
        BelowAsking(card.difference)
        card.whenLine?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        }
        val line: @Composable (String) -> Unit = { Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText) }
        card.completeLine?.takeIf { it.isNotBlank() }?.let { line(it) }
        underLine?.invoke()
        lines.filter { it.isNotBlank() }.forEach { line(it) }
        if (card.why != null || why != null) {
            WhyThisOne {
                card.why?.let { DealNote(it, Modifier.testTag("result.why.line")) }
                why?.invoke(this)
            }
        }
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

/** The same on a page of its own: nothing without a reason. */
@Composable
fun WhyThisOne(
    line: String?,
    modifier: Modifier = Modifier,
) {
    if (line.isNullOrBlank()) return
    Column(modifier) { WhyThisOne { DealNote(line, Modifier.testTag("result.why.line")) } }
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
    card: DealCardDto,
    lines: List<String>,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    badge: DealBadgeDto? = null,
    /** "Private match" */
    audience: String? = null,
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
        AudienceLabel(audience)
        Text(
            listOfNotNull(card.price, card.priceNote).joinToString(" "),
            fontSize = 17.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        lines.filter { it.isNotBlank() }.forEach {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
        DealBadge(badge, Modifier.padding(top = 3.dp))
        more?.invoke(this)
    }
    PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
}
