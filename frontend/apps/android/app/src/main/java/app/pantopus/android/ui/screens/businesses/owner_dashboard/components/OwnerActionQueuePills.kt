@file:Suppress("MagicNumber", "PackageNaming")
@file:OptIn(ExperimentalLayoutApi::class)

package app.pantopus.android.ui.screens.businesses.owner_dashboard.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.BusinessActionQueueDto
import app.pantopus.android.ui.screens.businesses.inbox.BusinessInboxSection
import app.pantopus.android.ui.screens.businesses.insights.insightsPalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Wave F §5.1 — what waits on the business, as compact pills above the "Last 7 days" strip: new pickup orders (Wave D)
 * first, since a customer is waiting on each; unread messages and
 * pending quotes open the inbox's Messages, nearby Pulse asks its Mentions, and unreplied reviews scroll to Reviews.
 * Only counts above zero are drawn; a pill whose place this person can't open is left out. The caller draws nothing
 * at all when the queue is empty, so the dashboard is unchanged then.
 */
@Composable
fun OwnerActionQueuePills(
    queue: BusinessActionQueueDto,
    onOpenInbox: ((BusinessInboxSection) -> Unit)?,
    onOpenReviews: (() -> Unit)?,
    modifier: Modifier = Modifier,
    /** The live order queue; null for a person who doesn't work it. */
    onOpenOrders: (() -> Unit)? = null,
) {
    val pills =
        buildList {
            if (onOpenOrders != null) {
                pill(queue.pendingOrders ?: 0, "new order", "new orders", PantopusIcon.ShoppingBag, "orders", urgent = true, onOpenOrders)
            }
            if (onOpenInbox != null) {
                pill(queue.unreadMessages, "unread message", "unread messages", PantopusIcon.MessageCircle, "messages") {
                    onOpenInbox(BusinessInboxSection.Messages)
                }
                // Sent, and not answered yet: they wait on the customer, not on the business.
                pill(queue.pendingQuotes, "quote waiting on a customer", "quotes waiting on customers", PantopusIcon.FileText, "quotes") {
                    onOpenInbox(BusinessInboxSection.Messages)
                }
                pill(queue.matchedPulseAsks, "nearby Pulse ask", "nearby Pulse asks", PantopusIcon.Sparkles, "asks") {
                    onOpenInbox(BusinessInboxSection.Mentions)
                }
            }
            if (onOpenReviews != null) {
                pill(queue.unrepliedReviews, "unreplied review", "unreplied reviews", PantopusIcon.Star, "reviews", onClick = onOpenReviews)
            }
        }
    if (pills.isEmpty()) return
    FlowRow(
        modifier = modifier.fillMaxWidth().testTag("businessOwner.actionQueue"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        pills.forEach { QueuePill(it) }
    }
}

private class QueuePillModel(
    val text: String,
    val icon: PantopusIcon,
    val key: String,
    val onClick: () -> Unit,
    /** Someone is waiting on it now: drawn filled. */
    val urgent: Boolean = false,
)

private fun MutableList<QueuePillModel>.pill(
    count: Int,
    one: String,
    many: String,
    icon: PantopusIcon,
    key: String,
    urgent: Boolean = false,
    onClick: () -> Unit,
) {
    if (count <= 0) return
    add(QueuePillModel("$count ${if (count == 1) one else many}", icon, key, onClick, urgent))
}

@Composable
private fun QueuePill(model: QueuePillModel) {
    val palette = insightsPalette
    val ink = if (model.urgent) palette.onAccent else palette.accent
    Row(
        modifier =
            Modifier
                .heightIn(min = 36.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (model.urgent) palette.accent else palette.accentBg)
                .border(1.dp, palette.accent.copy(alpha = 0.25f), RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = model.onClick)
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .semantics { contentDescription = "${model.text}. Open" }
                .testTag("businessOwner.actionQueue.${model.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = model.icon, contentDescription = null, size = 13.dp, strokeWidth = 2.2f, tint = ink)
        Text(text = model.text, color = ink, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
    }
}
