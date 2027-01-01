@file:Suppress("MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii

/**
 * Nav simplification (spec 2.1) on Today's At home: the slim strip under the house and its sky, and the live rows Needs
 * you slots in beside its own. Every Today card stays where it was; this only adds.
 */
data class TodayQuickActions(
    /** "Ask Pantopus": the assistant, about today at this place (null: Today's own Ask, when it has one). */
    val onAsk: (() -> Unit)? = null,
    /** "Order & Book": the Order, book & shop doorway. */
    val onOrderBook: () -> Unit,
    /** "Pay": Pay & Wallet. */
    val onPay: () -> Unit,
    /** "Post": the Create or ask sheet. */
    val onPost: () -> Unit,
    /** Needs you's live rows: a pickup ready, bills to pay, a booking soon, a business's new orders. */
    val liveRows: List<NeedsYouLiveRow> = emptyList(),
    /** Everything behind [liveRows] has answered: none is then really none. */
    val liveRowsKnown: Boolean = true,
)

/** How close the strip's pills sit. */
private enum class QuickFit(
    val text: TextUnit,
    val icon: Dp,
    /** Between a pill's icon and its words. */
    val inner: Dp,
    /** Before the icon and after the words. */
    val side: Dp,
    /** Between two pills. */
    val gap: Dp,
) {
    /** A wide window, and the row that scrolls. */
    Roomy(13.5.sp, 16.dp, 6.dp, 12.dp, 7.dp),

    /** A large phone. */
    Snug(13.5.sp, 15.dp, 5.dp, 8.5.dp, 6.dp),

    /** A phone from 390 dp. */
    Close(12.5.sp, 13.dp, 4.dp, 7.dp, 5.dp),
}

private class QuickPillItem(
    val icon: PantopusIcon,
    val label: String,
    val tag: String,
    val onClick: () -> Unit,
    /** Ask Pantopus wears the assistant's violet. */
    val magic: Boolean = false,
)

/**
 * `[✨ Ask Pantopus] [🛍 Order & Book] [💳 Pay] [➕ Post]`, about 42 dp tall. All four show at once from a 390 dp wide
 * phone at the usual text size: they sit closer until they fit, and scroll sideways only where they can't (larger text,
 * the narrowest phones).
 */
@Composable
fun TodayQuickStrip(
    actions: TodayQuickActions,
    modifier: Modifier = Modifier,
    /** Today's own Ask, used when [TodayQuickActions.onAsk] is null; with neither, the pill is left out. */
    fallbackAsk: (() -> Unit)? = null,
) {
    val pills =
        listOfNotNull(
            (actions.onAsk ?: fallbackAsk)?.let { ask ->
                QuickPillItem(PantopusIcon.Sparkles, "Ask Pantopus", "today.quick.ask", ask, magic = true)
            },
            QuickPillItem(PantopusIcon.ShoppingBag, "Order & Book", "today.quick.orderBook", actions.onOrderBook),
            QuickPillItem(PantopusIcon.CreditCard, "Pay", "today.quick.pay", actions.onPay),
            QuickPillItem(PantopusIcon.PlusCircle, "Post", "today.quick.post", actions.onPost),
        )
    BoxWithConstraints(modifier = modifier.fillMaxWidth().testTag("today.quickStrip")) {
        val fit = quickFit(pills.map { it.label }, maxWidth)
        Row(
            // Closer pills share what is left of the width between them; the roomy row stands at the left and scrolls.
            modifier =
                if (fit == QuickFit.Roomy) {
                    Modifier.horizontalScroll(rememberScrollState())
                } else {
                    Modifier.fillMaxWidth()
                },
            horizontalArrangement = if (fit == QuickFit.Roomy) Arrangement.spacedBy(fit.gap) else Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            pills.forEach { pill -> QuickPill(pill, fit) }
        }
    }
}

/**
 * The Ask bar (`taken_care_of`, founder 2026-12-24), in the strip's place: one way to ask for anything, in words that say
 * what it is for. It opens Ask Pantopus about today, as the "Ask Pantopus" pill does; Order & Book is the search button
 * above, Post is the +, and Pay is the side menu's Pay & Wallet.
 */
@Composable
fun TodayAskBar(
    onAsk: () -> Unit,
    modifier: Modifier = Modifier,
    words: String = TODAY_ASK_WORDS,
) {
    val shape = RoundedCornerShape(26.dp)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.magicBorder, shape)
                .clickable(role = Role.Button, onClick = onAsk)
                .heightIn(min = 52.dp)
                .padding(start = 16.dp, end = 18.dp, top = 8.dp, bottom = 8.dp)
                .testTag("today.askBar"),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(PantopusIcon.Sparkles, null, size = 20.dp, strokeWidth = 2f, tint = PantopusColors.magic)
        Text(
            words,
            color = PantopusColors.appTextSecondary,
            fontSize = 16.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.weight(1f),
        )
    }
}

/** What the Ask bar says. */
const val TODAY_ASK_WORDS = "What would make today better?"

/** The roomiest fit that shows every pill in [width]; none does: the roomy row, which scrolls. */
@Composable
private fun quickFit(
    labels: List<String>,
    width: Dp,
): QuickFit {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val base = LocalTextStyle.current
    return remember(labels, width, density, base) {
        QuickFit.entries.firstOrNull { fit ->
            val style = base.merge(TextStyle(fontSize = fit.text, fontWeight = FontWeight.Bold))
            val words = labels.sumOf { measurer.measure(it, style, softWrap = false, maxLines = 1).size.width }
            val rest = (fit.icon + fit.inner + fit.side * 2) * labels.size + fit.gap * (labels.size - 1)
            with(density) { words + rest.toPx() <= width.toPx() }
        } ?: QuickFit.Roomy
    }
}

@Composable
private fun QuickPill(
    pill: QuickPillItem,
    fit: QuickFit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 42.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (pill.magic) PantopusColors.businessBg else PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = pill.onClick)
                .padding(horizontal = fit.side, vertical = 8.dp)
                .testTag(pill.tag),
        horizontalArrangement = Arrangement.spacedBy(fit.inner),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = pill.icon,
            contentDescription = null,
            size = fit.icon,
            strokeWidth = 2.2f,
            tint = if (pill.magic) PantopusColors.business else PantopusColors.primary600,
        )
        Text(
            pill.label,
            color = PantopusColors.appText,
            fontSize = fit.text,
            fontWeight = FontWeight.Bold,
            softWrap = false,
            maxLines = 1,
        )
    }
}
