@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Raw text for the clipboard — `null` hides the Copy action for non-text bodies. */
internal val ChatBubbleBody.copyableText: String?
    get() =
        when (this) {
            is ChatBubbleBody.Text -> text.takeIf { it.isNotBlank() }
            is ChatBubbleBody.TextWithImages -> text.takeIf { it.isNotBlank() }
            is ChatBubbleBody.AiReply -> text.takeIf { it.isNotBlank() }
            else -> null
        }

@Composable
internal fun MessageActionSheet(
    content: ChatBubbleContent,
    canManageMessages: Boolean,
    canDiscardMessage: Boolean,
    onDiscard: () -> Unit,
    // Invoked after the text has landed on the clipboard — dismisses the sheet.
    onCopy: () -> Unit,
    onReply: () -> Unit,
    onSelect: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onReact: (String) -> Unit,
) {
    val clipboard = LocalClipboardManager.current
    val copyText = content.body.copyableText
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            listOf("👍", "❤️", "😂", "🔥").forEach { reaction ->
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.appSurfaceSunken)
                            .clickable { onReact(reaction) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = reaction, fontSize = 20.sp)
                }
            }
        }
        if (copyText != null) {
            MessageActionRow(
                label = "Copy",
                icon = PantopusIcon.Copy,
                onClick = {
                    clipboard.setText(AnnotatedString(copyText))
                    onCopy()
                },
            )
        }
        MessageActionRow(label = "Reply", icon = PantopusIcon.Reply, onClick = onReply)
        // Select/Edit/Delete hit per-message server endpoints — hide them
        // for rows with no server id: in-flight optimistic sends
        // (`client_`) and AI-thread local rows (`ai_user_` /
        // `ai_assistant_`), whose edits/deletes can only ever 404.
        if (canDiscardMessage) {
            val label = if (content.deliveryState == ChatDeliveryState.Sending) "Cancel sending" else "Stop retrying"
            MessageActionRow(label = label, icon = PantopusIcon.Trash2, destructive = true, onClick = onDiscard)
        }
        val isPersistedMessage = !content.id.startsWith("client_") && !content.id.startsWith("ai_")
        if (canManageMessages && content.side == ChatMessageSide.Outgoing && isPersistedMessage) {
            MessageActionRow(label = "Select", icon = PantopusIcon.CheckCircle, onClick = onSelect)
            MessageActionRow(label = "Edit", icon = PantopusIcon.Pencil, onClick = onEdit)
            MessageActionRow(label = "Delete", icon = PantopusIcon.Trash2, destructive = true, onClick = onDelete)
        }
    }
}

@Composable
internal fun MessageActionRow(
    label: String,
    icon: PantopusIcon,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        val color = if (destructive) PantopusColors.error else PantopusColors.appTextStrong
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = color)
        Text(text = label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = color)
    }
}

@Composable
internal fun SelectionTopBar(
    count: Int,
    onCancel: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(56.dp)
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s4)
                .testTag("chatSelectionTopBar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "$count selected",
            modifier = Modifier.weight(1f),
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Text(
            text = "Cancel",
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.md))
                    .clickable(onClick = onCancel)
                    .padding(Spacing.s2)
                    .testTag("chatSelectionCancel"),
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
        )
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
internal fun SelectionDeleteBar(
    enabled: Boolean,
    onDelete: () -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(if (enabled) PantopusColors.error else PantopusColors.appSurfaceSunken)
                    .clickable(enabled = enabled, onClick = onDelete)
                    .padding(vertical = Spacing.s3)
                    .testTag("chatSelectionDelete"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Trash2,
                contentDescription = null,
                size = 18.dp,
                tint = if (enabled) PantopusColors.appTextInverse else PantopusColors.appTextMuted,
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = "Delete",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (enabled) PantopusColors.appTextInverse else PantopusColors.appTextMuted,
            )
        }
    }
}
