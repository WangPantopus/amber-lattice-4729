@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasEnvelopeIcon
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Conversation-details drawer (person threads): topics filed under the
 * conversation plus the Safety section (Report + Block). Mirrors the RN
 * drawer (`apps/mobile/src/app/chat/conversation/[otherUserId].tsx`).
 * Report posts to `POST /api/users/:userId/report` (route
 * `backend/routes/users.js:4153`, validator `:4137`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ConversationDetailsSheet(
    counterpartyName: String,
    /** The card row's words: "Send a Christmas card", or thank-you cards' entry once only they are open (Wave 5). */
    sendCardWords: String,
    /** "Send a Christmas card", the menu's first row (it has no profile row: the header opens the profile). */
    onSendCard: (() -> Unit)?,
    topics: List<ChatConversationTopic>,
    isBlocking: Boolean,
    /** Blocked already: no second block is offered. */
    hasBlocked: Boolean,
    mute: ChatMuteState,
    onMute: () -> Unit,
    isHiding: Boolean,
    onHide: () -> Unit,
    onDismiss: () -> Unit,
    onReport: () -> Unit,
    onBlock: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appSurface,
    ) {
        // A person with many topics still gets down to Report and Block.
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6)
                    .testTag("chatDetailsSheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = "Conversation details",
                modifier = Modifier.fillMaxWidth(),
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
            onSendCard?.let { send ->
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .clickable(onClick = send)
                            .padding(horizontal = Spacing.s1)
                            .testTag("chat.menu.sendCard"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    ChristmasEnvelopeIcon(size = 20.dp)
                    Text(
                        text = sendCardWords,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appText,
                    )
                }
            }
            Text(
                text = "TOPICS",
                modifier = Modifier.padding(top = Spacing.s2),
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
            )
            if (topics.isEmpty()) {
                Text(
                    // Launch cuts #4 (Open Gigs) / #3 (Marketplace): task and listing shares are hidden.
                    text =
                        if (LaunchFeatures.openGigs && LaunchFeatures.marketplace) {
                            "Topics appear when you chat about a task or listing."
                        } else {
                            "No topics yet."
                        },
                    fontSize = 14.sp,
                    color = PantopusColors.appTextMuted,
                )
            } else {
                topics.forEach { topic -> DetailsTopicRow(topic = topic) }
            }
            QuietRow(
                icon = if (mute.muted) PantopusIcon.Bell else PantopusIcon.BellOff,
                title = if (mute.muted) "Unmute this chat" else "Mute this chat",
                line =
                    if (mute.muted) {
                        "It is muted: new messages arrive without a notification."
                    } else {
                        "New messages arrive without a notification. ${counterpartyName.firstWord()} isn't told."
                    },
                enabled = !isBlocking && !mute.changing,
                isBusy = mute.changing,
                testTag = "chatDetailsMute",
                onClick = onMute,
            )
            QuietRow(
                icon = PantopusIcon.Archive,
                title = "Hide this chat",
                line = "Nothing is deleted. It comes back with a new message, and search still finds it.",
                enabled = !isBlocking && !isHiding,
                isBusy = isHiding,
                testTag = "chatDetailsHide",
                onClick = onHide,
            )
            Text(
                text = "SAFETY",
                modifier = Modifier.padding(top = Spacing.s3),
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
            )
            // Report — non-destructive, above Block (design order).
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .clickable(onClick = onReport)
                        .padding(horizontal = Spacing.s1)
                        .testTag("chatDetailsReport"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Flag,
                    contentDescription = null,
                    size = 18.dp,
                    tint = PantopusColors.appTextSecondary,
                )
                Text(
                    text = "Report $counterpartyName",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
            }
            if (!hasBlocked) {
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .clickable(enabled = !isBlocking, onClick = onBlock)
                            .padding(horizontal = Spacing.s1)
                            .testTag("chatDetailsBlock"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Ban,
                        contentDescription = null,
                        size = 18.dp,
                        tint = PantopusColors.error,
                    )
                    Text(
                        text = "Block $counterpartyName",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.error,
                    )
                    if (isBlocking) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp,
                            color = PantopusColors.error,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun QuietRow(
    icon: PantopusIcon,
    title: String,
    line: String,
    enabled: Boolean,
    isBusy: Boolean,
    testTag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .clickable(enabled = enabled, onClick = onClick)
                .padding(horizontal = Spacing.s1, vertical = Spacing.s2)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.appTextSecondary,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            Text(
                text = line,
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        if (isBusy) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
    }
}

/**
 * Backend-accepted report reasons (`backend/routes/users.js:4137` Joi
 * schema: `spam · harassment · inappropriate · misinformation · safety ·
 * other`) with the friendly labels from the design.
 */
internal val CHAT_REPORT_REASONS =
    listOf(
        "spam" to "Spam",
        "harassment" to "Harassment or bullying",
        "inappropriate" to "Inappropriate content",
        "misinformation" to "Misinformation",
        "safety" to "Safety concern",
        "other" to "Something else",
    )

/**
 * Report reason picker for the conversation Safety section: one of the
 * six backend reasons plus an optional details field. Submits via
 * [ChatConversationViewModel.reportUser] →
 * `POST /api/users/:userId/report` (`backend/routes/users.js:4153`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatReportUserSheet(
    counterpartyName: String,
    isSubmitting: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (reason: String, details: String?) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var selectedReason by remember { mutableStateOf<String?>(null) }
    var details by remember { mutableStateOf("") }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appSurface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6)
                    .testTag("chatReportSheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = "Report $counterpartyName",
                modifier = Modifier.fillMaxWidth(),
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "Tell us what's going on. Our moderators review every report.",
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
            )
            CHAT_REPORT_REASONS.forEach { (key, label) ->
                val isSelected = selectedReason == key
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(44.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .then(
                                if (isSelected) {
                                    Modifier
                                        .background(PantopusColors.primary50)
                                        .border(1.dp, PantopusColors.primary600, RoundedCornerShape(Radii.lg))
                                } else {
                                    Modifier.border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                                },
                            ).clickable(enabled = !isSubmitting) { selectedReason = key }
                            .padding(horizontal = Spacing.s3)
                            .testTag("chatReportReason_$key"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = label,
                        fontSize = 14.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (isSelected) PantopusColors.primary600 else PantopusColors.appText,
                    )
                }
            }
            Box(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .fillMaxWidth()
                        .heightIn(min = 72.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(Spacing.s3),
            ) {
                BasicTextField(
                    value = details,
                    onValueChange = { details = it.take(1000) },
                    enabled = !isSubmitting,
                    textStyle = TextStyle(fontSize = 14.sp, color = PantopusColors.appText),
                    cursorBrush = SolidColor(PantopusColors.primary600),
                    minLines = 3,
                    modifier = Modifier.fillMaxWidth().testTag("chatReportDetails"),
                    decorationBox = { inner ->
                        if (details.isEmpty()) {
                            Text(
                                text = "Add anything that helps (optional)",
                                fontSize = 14.sp,
                                color = PantopusColors.appTextMuted,
                            )
                        }
                        inner()
                    },
                )
            }
            PrimaryButton(
                title = "Submit report",
                onClick = { selectedReason?.let { onSubmit(it, details.trim().takeIf { d -> d.isNotEmpty() }) } },
                isEnabled = selectedReason != null && !isSubmitting,
                isLoading = isSubmitting,
                modifier = Modifier.fillMaxWidth().testTag("chatReportSubmit"),
            )
            GhostButton(
                title = "Cancel",
                onClick = onDismiss,
                isEnabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth().testTag("chatReportCancel"),
            )
        }
    }
}

@Composable
internal fun DetailsTopicRow(topic: ChatConversationTopic) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s1, vertical = Spacing.s2)
                .testTag("chatDetailsTopic_${topic.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            icon = topicIcon(topic.topicType),
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.primary600,
        )
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = topic.title,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            topic.status?.takeIf { it.isNotBlank() }?.let { status ->
                Text(
                    text = status.replaceFirstChar { it.uppercase() },
                    fontSize = 12.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                )
            }
        }
    }
}
