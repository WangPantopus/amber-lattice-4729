@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * In place of the composer when the conversation takes no messages from you, in the server's words (a direct chat
 * with a draft or closed business), as iOS shows its closed line.
 */
@Composable
internal fun ChatClosedLine(text: String) {
    Column(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).testTag("chatClosedLine")) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Text(
            text = text,
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = 14.dp),
            fontSize = 13.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
internal fun SendLimitNoticeBanner(
    text: String,
    onDismiss: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.warningBg)
                .padding(start = Spacing.s3)
                .testTag("chatSendLimitNotice"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = 15.dp,
            tint = PantopusColors.warning,
        )
        Text(
            text = text,
            modifier = Modifier.weight(1f).padding(vertical = Spacing.s2),
            fontSize = 13.sp,
            color = PantopusColors.warning,
        )
        Box(
            modifier =
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onDismiss)
                    .testTag("chatSendLimitNoticeDismiss"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = "Dismiss notice",
                size = 14.dp,
                tint = PantopusColors.warning,
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
internal fun ComposerContextBanner(
    reply: ChatReplyPreview?,
    editing: Boolean,
    onCancel: () -> Unit,
) {
    if (reply == null && !editing) return
    // RN reply/edit bars: tinted bar with a 3dp accent stripe.
    val accent = if (editing) PantopusColors.success else PantopusColors.primary600
    val barBackground = if (editing) PantopusColors.successBg else PantopusColors.primary50
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(50.dp)
                .keepsKeyboard()
                .background(barBackground)
                .padding(start = Spacing.s3, end = Spacing.s1)
                .testTag("chatComposerContext"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .width(3.dp)
                    .height(32.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(accent),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = if (editing) "Editing message" else "Replying to ${reply?.senderName.orEmpty()}",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = accent,
                maxLines = 1,
            )
            Text(
                text = if (editing) "Make your changes, then send." else reply?.text.orEmpty(),
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Box(
            modifier = Modifier.size(44.dp).clip(CircleShape).clickable(onClick = onCancel),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = "Cancel message action",
                size = 14.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
internal fun TopicStrip(
    topics: List<ChatConversationTopic>,
    selectedTopicId: String?,
    onSelect: (String?) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("chatTopicStrip"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TopicChip(title = "All", icon = PantopusIcon.MessageCircle, selected = selectedTopicId == null) {
            onSelect(null)
        }
        topics.forEach { topic ->
            TopicChip(
                title = topic.title,
                icon = topicIcon(topic.topicType),
                selected = selectedTopicId == topic.id,
            ) {
                onSelect(topic.id)
            }
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
internal fun TopicChip(
    title: String,
    icon: PantopusIcon,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .height(30.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (selected) PantopusColors.primary50 else PantopusColors.appSurfaceSunken)
                // RN: only the active chip carries a border (primary200).
                .then(
                    if (selected) {
                        Modifier.border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.pill))
                    } else {
                        Modifier
                    },
                )
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        val color = if (selected) PantopusColors.primary600 else PantopusColors.appTextSecondary
        PantopusIconImage(icon = icon, contentDescription = null, size = Radii.lg, strokeWidth = 2.4f, tint = color)
        Text(
            text = title,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = color,
            maxLines = 1,
        )
    }
}

internal fun topicIcon(type: String): PantopusIcon =
    when (type) {
        "task" -> PantopusIcon.Briefcase
        "listing" -> PantopusIcon.Tag
        "home" -> PantopusIcon.Home
        "business" -> PantopusIcon.Building2
        else -> PantopusIcon.MessageCircle
    }

/** Curated quick-picker set for the composer (8 columns × 8 rows). */
internal val CHAT_COMPOSER_EMOJI =
    listOf(
        "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣",
        "😊", "😇", "🙂", "😉", "😍", "🥰", "😘", "😎",
        "🤩", "🥳", "😏", "😴", "🤔", "🤨", "😬", "🙄",
        "😢", "😭", "😤", "😡", "🤯", "😱", "🥺", "😳",
        "👍", "👎", "👏", "🙏", "🤝", "💪", "✌️", "🤞",
        "👋", "🙌", "👐", "🤲", "🤜", "🤛", "✊", "👊",
        "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💕",
        "🎉", "🎊", "🔥", "✨", "⭐", "💯", "✅", "🙈",
    )

/**
 * Compact emoji grid for the composer's emoji button. Picking appends to
 * the visible composer text and keeps the panel open for multi-pick.
 */
@Composable
internal fun ChatEmojiPickerPanel(
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    Column(Modifier.fillMaxWidth().height(260.dp).background(PantopusColors.appSurface)) {
        Row(
            modifier =
                Modifier.fillMaxWidth().padding(horizontal = Spacing.s3)
                    .pointerInput(Unit) {
                        var dragged = 0f
                        detectVerticalDragGestures(
                            onDragStart = { dragged = 0f },
                            onVerticalDrag = { _, amount ->
                                dragged += amount
                                if (dragged > 36.dp.toPx()) onDismiss()
                            },
                        )
                    },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Emoji", color = PantopusColors.appText, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            PantopusIconImage(
                icon = PantopusIcon.ChevronDown,
                contentDescription = "Hide emoji",
                size = 20.dp,
                tint = PantopusColors.appTextMuted,
                modifier = Modifier.size(44.dp).clickable(onClick = onDismiss).testTag("chatEmojiDismiss"),
            )
        }
        LazyVerticalGrid(
            columns = GridCells.Fixed(8),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(horizontal = Spacing.s3)
                    .padding(bottom = Spacing.s4)
                    .testTag("chatEmojiPicker"),
        ) {
            items(CHAT_COMPOSER_EMOJI.size) { index ->
                val emoji = CHAT_COMPOSER_EMOJI[index]
                Box(
                    modifier =
                        Modifier
                            .height(44.dp)
                            .clip(RoundedCornerShape(Radii.md))
                            .clickable { onPick(emoji) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = emoji, fontSize = 22.sp)
                }
            }
        }
    }
}

@Composable
internal fun Composer(
    text: String,
    placeholder: String,
    canSend: Boolean,
    showsSendCost: Boolean = false,
    isLockedAction: Boolean = false,
    // A15.3: while the AI stream is in flight the send disc becomes a
    // stop button that cancels the stream.
    isAiStreaming: Boolean = false,
    onTextChange: (String) -> Unit,
    onSend: () -> Unit,
    // Asked inside a business, the assistant reads no photos or files: no + there.
    takesFiles: Boolean = true,
    onAttach: () -> Unit = {},
    onEmoji: () -> Unit = {},
    isEmojiPickerPresented: Boolean = false,
    focusRequester: FocusRequester = remember { FocusRequester() },
    onFocused: () -> Unit = {},
    onStopAiStream: () -> Unit = {},
) {
    // Send, attach and emoji are used while typing: a tap on them never puts the keyboard away by itself.
    Box(modifier = Modifier.fillMaxWidth().keepsKeyboard().background(PantopusColors.appSurface)) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = Spacing.s2, bottom = Spacing.s4),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            if (takesFiles) {
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(onClick = onAttach)
                            .testTag("chatComposerAttach"),
                    contentAlignment = Alignment.Center,
                ) {
                    // Design `.composer .plus` — 36dp sunken disc, 19dp plus.
                    Box(
                        modifier =
                            Modifier
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(PantopusColors.appSurfaceSunken),
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.Plus,
                            contentDescription = "Attach",
                            size = 19.dp,
                            strokeWidth = 2f,
                            tint = PantopusColors.appTextStrong,
                        )
                    }
                }
            }
            // Design `.composer .input` — sunken pill with the smile glyph
            // docked at its right edge.
            Row(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(PantopusColors.appSurfaceSunken)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(18.dp))
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Box(modifier = Modifier.weight(1f)) {
                    if (text.isEmpty()) {
                        Text(
                            text = placeholder,
                            fontSize = 13.5.sp,
                            color = PantopusColors.appTextMuted,
                        )
                    }
                    BasicTextField(
                        value = text,
                        onValueChange = onTextChange,
                        maxLines = 4,
                        textStyle =
                            TextStyle(
                                fontSize = 13.5.sp,
                                color = PantopusColors.appText,
                            ),
                        cursorBrush = SolidColor(PantopusColors.primary600),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { if (canSend) onSend() }),
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .focusRequester(focusRequester)
                                .onFocusChanged { if (it.isFocused) onFocused() }
                                .semantics { contentDescription = "Message" },
                    )
                }
                PantopusIconImage(
                    icon = if (isEmojiPickerPresented) PantopusIcon.Keyboard else PantopusIcon.Smile,
                    contentDescription = if (isEmojiPickerPresented) "Keyboard" else "Emoji",
                    size = 17.dp,
                    tint = PantopusColors.appTextMuted,
                    modifier =
                        Modifier
                            .clip(CircleShape)
                            .clickable(onClick = onEmoji)
                            .testTag("chatComposerEmoji"),
                )
            }
            if (isAiStreaming) {
                // A15.3 `.composer .stop` — white disc, error border, filled square.
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(onClick = onStopAiStream)
                            .testTag("chatComposerStop"),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier =
                            Modifier
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(PantopusColors.appSurface)
                                .border(1.5.dp, PantopusColors.error, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            modifier =
                                Modifier
                                    .size(Radii.lg)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(PantopusColors.error)
                                    .semantics { contentDescription = "Stop generating" },
                        )
                    }
                }
            } else {
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(enabled = canSend, onClick = onSend)
                            .testTag("chatComposerSend"),
                    contentAlignment = Alignment.Center,
                ) {
                    // Design `.composer .send` — 36dp primary disc, arrow-up,
                    // soft primary shadow.
                    Box(
                        modifier =
                            Modifier
                                .then(
                                    if (canSend && !isLockedAction) {
                                        Modifier.shadow(
                                            elevation = 6.dp,
                                            shape = CircleShape,
                                            ambientColor = PantopusColors.primary600,
                                            spotColor = PantopusColors.primary600,
                                        )
                                    } else {
                                        Modifier
                                    },
                                )
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(sendBackground(canSend = canSend, isLockedAction = isLockedAction)),
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = if (isLockedAction) PantopusIcon.Lock else PantopusIcon.ArrowUp,
                            contentDescription = "Send",
                            size = 18.dp,
                            strokeWidth = 2.5f,
                            tint = if (canSend) PantopusColors.appTextInverse else PantopusColors.appTextMuted,
                        )
                    }
                    if (showsSendCost && canSend) {
                        Box(
                            modifier =
                                Modifier
                                    .align(Alignment.TopEnd)
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .background(PantopusColors.appSurface)
                                    .border(1.dp, PantopusColors.primary600, RoundedCornerShape(Radii.pill))
                                    .padding(horizontal = 5.dp, vertical = 1.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "-1",
                                fontSize = 9.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = PantopusColors.primary700,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun AttachmentStripView(
    attachments: List<ChatQueuedAttachment>,
    isPreparing: Boolean = false,
    onRemove: (String) -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().keepsKeyboard().background(PantopusColors.appSurface).testTag("chatAttachmentStrip")) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(
            modifier =
                Modifier
                    .horizontalScroll(rememberScrollState())
                    .padding(start = Spacing.s3, end = Spacing.s3, top = 10.dp, bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            attachments.forEach { attachment ->
                AttachmentTile(attachment = attachment, onRemove = onRemove)
            }
            if (isPreparing) {
                Box(
                    modifier =
                        Modifier
                            .size(64.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.appSurfaceSunken)
                            .semantics { contentDescription = "Getting your file ready" }
                            .testTag("chatAttachmentPreparing"),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(Modifier.size(20.dp), color = PantopusColors.appTextSecondary, strokeWidth = 2.dp)
                }
            }
        }
    }
}

@Composable
internal fun AttachmentTile(
    attachment: ChatQueuedAttachment,
    onRemove: (String) -> Unit,
) {
    Box(modifier = Modifier.size(64.dp)) {
        Box(
            modifier =
                Modifier
                    .matchParentSize()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurfaceSunken)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)),
            contentAlignment = Alignment.Center,
        ) {
            when (attachment.kind) {
                ChatQueuedAttachmentKind.Image -> PhotoPlaceholder(modifier = Modifier.fillMaxSize())
                ChatQueuedAttachmentKind.Document ->
                    Column(
                        modifier = Modifier.fillMaxSize().background(PantopusColors.appSurface),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.FileText,
                            contentDescription = null,
                            size = 22.dp,
                            tint = PantopusColors.primary600,
                        )
                        Text(
                            text = attachment.filename,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.appTextStrong,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
            }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .size(44.dp)
                    .clickable { onRemove(attachment.id) }
                    .testTag("chatAttachmentRemove_${attachment.id}"),
            contentAlignment = Alignment.TopEnd,
        ) {
            Box(
                modifier =
                    Modifier
                        .padding(top = 3.dp, end = 3.dp)
                        .size(18.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.appText.copy(alpha = 0.78f)),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.X,
                    contentDescription = "Remove ${attachment.filename}",
                    size = 11.dp,
                    strokeWidth = 3f,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

internal fun sendBackground(
    canSend: Boolean,
    isLockedAction: Boolean,
): Color =
    when {
        !canSend -> PantopusColors.appSurfaceSunken
        isLockedAction -> PantopusColors.warning
        else -> PantopusColors.primary600
    }

/** A picked file's own name ("Lease.pdf"), which the file bubble shows, or null. */
internal fun Context.pickedFileName(uri: Uri): String? =
    contentResolver
        .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
        ?.takeIf(String::isNotBlank)

/** Bound picker reads before allocating media bytes; remote uploads use the same limits. */
internal fun readChatAttachment(
    context: Context,
    uri: Uri,
    mime: String,
): ByteArray? =
    runCatching {
        val limit =
            when {
                mime.startsWith("video/") -> 100 * 1024 * 1024
                mime.startsWith("image/") -> 10 * 1024 * 1024
                else -> 25 * 1024 * 1024
            }
        context.contentResolver.openInputStream(uri)?.use { stream ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                require(output.size() + count <= limit)
                output.write(buffer, 0, count)
            }
            output.toByteArray().takeIf { it.isNotEmpty() }
        }
    }.getOrNull()
