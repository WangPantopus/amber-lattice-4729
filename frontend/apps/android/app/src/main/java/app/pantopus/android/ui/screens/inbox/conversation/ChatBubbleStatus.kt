@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

/** "Sending..." and, while a photo, video or file goes out, how far it is. Read here, so only this line redraws. */
@Composable
private fun sendingLabel(
    id: String,
    uploadProgress: StateFlow<Map<String, Float>>?,
): String {
    val progress = uploadProgress?.collectAsStateWithLifecycle() ?: return "Sending..."
    val percent by remember(id, progress) { derivedStateOf { progress.value[id.removePrefix("client_")]?.let { (it * 100).toInt() } } }
    return percent?.takeIf { it < 100 }?.let { "Sending... $it%" } ?: "Sending..."
}

/** A send that is accepted sooner shows "Sending..." and then its check, without a spinner flashing in between. */
internal const val SENDING_INDICATOR_DELAY_MS = 600L

/**
 * Design `.reaction` — floating white pills that overlap the bubble's
 * bottom corner. Positioned by the caller via [modifier] (BottomStart for
 * outgoing / BottomEnd for incoming, ~10dp below the bubble edge).
 */
@Composable
internal fun ReactionRow(
    reactions: List<ChatBubbleReaction>,
    onReact: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.testTag("chatReactions"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        reactions.forEach { reaction ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                modifier =
                    Modifier
                        .shadow(elevation = 1.dp, shape = RoundedCornerShape(Radii.pill), clip = false)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (reaction.reactedByMe) PantopusColors.primary50 else PantopusColors.appSurface)
                        .border(
                            1.dp,
                            if (reaction.reactedByMe) PantopusColors.primary600 else PantopusColors.appBorder,
                            RoundedCornerShape(Radii.pill),
                        )
                        .clickable { onReact(reaction.reaction) }
                        .padding(horizontal = 6.dp, vertical = 1.dp),
            ) {
                Text(text = reaction.reaction, fontSize = 11.sp)
                Text(
                    text = reaction.count.toString(),
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (reaction.reactedByMe) PantopusColors.primary600 else PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

@Composable
internal fun LockedPaywallOverlay(
    tier: String,
    contentId: String,
    onLockedAction: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .background(
                    Brush.verticalGradient(
                        colors =
                            listOf(
                                PantopusColors.appSurface.copy(alpha = 0.15f),
                                PantopusColors.appSurface.copy(alpha = 0.96f),
                            ),
                    ),
                )
                .testTag("chatPaywallOverlay_$contentId"),
        contentAlignment = Alignment.BottomCenter,
    ) {
        Row(
            modifier =
                Modifier
                    .padding(horizontal = 10.dp, vertical = 5.dp)
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurface)
                    .clickable(onClick = onLockedAction)
                    .padding(horizontal = 10.dp)
                    .testTag("chatLockedUpgrade_$contentId"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = Radii.lg, tint = PantopusColors.primary600)
            Text(
                text = "Upgrade to read",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary600,
            )
            Text(
                text = tier,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
internal fun PaidSupportFooter(
    tier: String,
    contentId: String,
) {
    Row(
        modifier =
            Modifier
                .padding(top = Spacing.s1)
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.warningBg)
                .padding(horizontal = 9.dp, vertical = Spacing.s1)
                .testTag("chatPaidSupportFooter_$contentId"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.Crown, contentDescription = null, size = 10.dp, tint = PantopusColors.warning)
        Text(
            text = "Sent with $tier support",
            fontSize = 10.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.warning,
        )
    }
}

/**
 * The sending spinner, in its place from the start, turns only once a send takes noticeably long: a spinning frame on
 * every display refresh would also compete with the save and the request it is waiting for.
 */
@Composable
internal fun SendingIndicator(id: String) {
    val spinning by produceState(initialValue = false, id) {
        delay(SENDING_INDICATOR_DELAY_MS)
        value = true
    }
    Box(modifier = Modifier.padding(start = Spacing.s1).size(10.dp)) {
        if (spinning) {
            CircularProgressIndicator(
                modifier = Modifier.fillMaxSize(),
                strokeWidth = 1.5.dp,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
internal fun StampRow(
    content: ChatBubbleContent,
    onRetry: () -> Unit,
    uploadProgress: StateFlow<Map<String, Float>>? = null,
) {
    val stamp = content.stamp ?: return
    val raw =
        when (content.deliveryState) {
            ChatDeliveryState.Read -> "Read $stamp"
            // Delivered is conveyed by the small check icon, not a loud word (RN).
            ChatDeliveryState.Sent, ChatDeliveryState.Delivered -> stamp
            ChatDeliveryState.Sending -> sendingLabel(content.id, uploadProgress)
            ChatDeliveryState.Queued -> "Queued · retrying"
            ChatDeliveryState.Failed -> "Failed to send"
            ChatDeliveryState.Refused -> "Not sent"
            null -> stamp
        }
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 2.dp, bottom = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement =
            if (content.side == ChatMessageSide.Outgoing) Arrangement.End else Arrangement.Start,
    ) {
        if (content.side == ChatMessageSide.Outgoing && content.deliveryState == ChatDeliveryState.Read) {
            ReadReceipt(timestamp = stamp)
        } else {
            Text(
                text = raw,
                fontSize = 10.sp,
                fontWeight = FontWeight.Normal,
                color = PantopusColors.appTextMuted,
            )
        }
        if (content.side == ChatMessageSide.Outgoing && content.deliveryState != ChatDeliveryState.Read) {
            when (content.deliveryState) {
                ChatDeliveryState.Read, ChatDeliveryState.Queued -> Unit
                ChatDeliveryState.Sent, ChatDeliveryState.Delivered ->
                    PantopusIconImage(
                        icon = PantopusIcon.Check,
                        contentDescription = if (content.deliveryState == ChatDeliveryState.Sent) "Sent" else "Delivered",
                        size = 10.dp,
                        tint = PantopusColors.appTextMuted,
                        modifier = Modifier.padding(start = Spacing.s1),
                    )
                ChatDeliveryState.Sending -> SendingIndicator(content.id)
                ChatDeliveryState.Failed ->
                    Row(
                        modifier =
                            Modifier
                                .padding(start = 6.dp)
                                .clickable(onClick = onRetry)
                                .testTag("chatRetry_${content.id}"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.AlertCircle,
                            contentDescription = null,
                            size = 11.dp,
                            tint = PantopusColors.error,
                        )
                        Text(
                            text = "Retry",
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Normal,
                            textDecoration = TextDecoration.Underline,
                            color = PantopusColors.error,
                        )
                    }
                ChatDeliveryState.Refused ->
                    PantopusIconImage(
                        icon = PantopusIcon.AlertCircle,
                        contentDescription = null,
                        size = 11.dp,
                        tint = PantopusColors.error,
                        modifier = Modifier.padding(start = 6.dp).testTag("chatNotSent_${content.id}"),
                    )
                null -> Unit
            }
        }
    }
}

@Composable
internal fun ReadReceipt(timestamp: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = "Read $timestamp",
            fontSize = 10.sp,
            fontWeight = FontWeight.Normal,
            color = PantopusColors.appTextMuted,
        )
        PantopusIconImage(
            icon = PantopusIcon.CheckCheck,
            contentDescription = null,
            // 12dp double-check in primary-500, per `.ts.out svg`.
            size = Radii.lg,
            strokeWidth = 2.5f,
            tint = PantopusColors.primary500,
        )
    }
}
