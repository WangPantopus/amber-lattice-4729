@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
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
)

/** `[✨ Ask Pantopus] [🛍 Order & Book] [💳 Pay] [➕ Post]`, about 42 dp tall, scrolling sideways at large text. */
@Composable
fun TodayQuickStrip(
    actions: TodayQuickActions,
    modifier: Modifier = Modifier,
    /** Today's own Ask, used when [TodayQuickActions.onAsk] is null; with neither, the pill is left out. */
    fallbackAsk: (() -> Unit)? = null,
) {
    Row(
        modifier = modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("today.quickStrip"),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        (actions.onAsk ?: fallbackAsk)?.let { ask ->
            QuickPill(PantopusIcon.Sparkles, "Ask Pantopus", "today.quick.ask", PantopusColors.businessBg, PantopusColors.business, ask)
        }
        QuickPill(
            PantopusIcon.ShoppingBag,
            "Order & Book",
            "today.quick.orderBook",
            PantopusColors.appSurface,
            PantopusColors.primary600,
            actions.onOrderBook,
        )
        QuickPill(PantopusIcon.CreditCard, "Pay", "today.quick.pay", PantopusColors.appSurface, PantopusColors.primary600, actions.onPay)
        QuickPill(PantopusIcon.PlusCircle, "Post", "today.quick.post", PantopusColors.appSurface, PantopusColors.primary600, actions.onPost)
    }
}

@Composable
private fun QuickPill(
    icon: PantopusIcon,
    label: String,
    tag: String,
    ground: Color,
    accent: Color,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 42.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(ground)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 12.dp, vertical = 8.dp)
                .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, strokeWidth = 2.2f, tint = accent)
        Text(label, color = PantopusColors.appText, fontSize = 13.5.sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}
