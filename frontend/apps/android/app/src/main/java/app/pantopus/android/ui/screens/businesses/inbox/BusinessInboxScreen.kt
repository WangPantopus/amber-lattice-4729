@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.inbox

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.posts.BusinessReplyAttachmentChoicesDto
import app.pantopus.android.data.api.models.posts.BusinessReplyAttachmentRequest
import app.pantopus.android.data.posts.BusinessReplyRules
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import kotlinx.coroutines.delay

private const val INBOX_AVATAR_SIZE = 44
private const val INBOX_SKELETON_ROW_HEIGHT = 72
private const val INBOX_SKELETON_ROWS = 5

/**
 * The business-side inbox — an in-screen frame of the owner dashboard
 * (same idiom as the owner ↔ catalog toggle). Messages lists the rooms
 * addressed to the business identity; Mentions lists the neighborhood
 * posts matched to the business. Both ship loading / empty / loaded /
 * error.
 *
 * Mirrors iOS `BusinessInboxView.swift`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessInboxScreen(
    onBack: () -> Unit,
    /** Opens a chat room: (`roomId`, counterpart name, counterpart handle). */
    onOpenRoom: (String, String, String) -> Unit = { _, _, _ -> },
    /** Opens a matched neighborhood post by id. */
    onOpenPost: (String) -> Unit = {},
    /** Opens the business's verification (Wave B); null leaves the prompt without it. */
    onVerify: (() -> Unit)? = null,
    /** Wave F: the section a dashboard pill or Insights opened the inbox on; null keeps the inbox's own. */
    initialSection: BusinessInboxSection? = null,
    viewModel: BusinessInboxViewModel = hiltViewModel(),
) {
    OpenOnSection(initialSection, viewModel::selectSection)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val section by viewModel.section.collectAsStateWithLifecycle()
    val totalUnread by viewModel.totalUnread.collectAsStateWithLifecycle()
    val replySending by viewModel.replySending.collectAsStateWithLifecycle()
    val replyNotice by viewModel.replyNotice.collectAsStateWithLifecycle()
    val replyProblem by viewModel.replyProblem.collectAsStateWithLifecycle()
    var replyingMention by remember { mutableStateOf<BusinessInboxMention?>(null) }

    LaunchedEffect(replyNotice) {
        if (replyNotice != null) {
            delay(3_000L)
            viewModel.consumeReplyNotice()
        }
    }

    LifecycleResumeEffect(Unit) {
        viewModel.setForeground(true)
        onPauseOrDispose { viewModel.setForeground(false) }
    }

    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("businessInbox"),
    ) {
        ContentDetailTopBar(
            title = if (totalUnread > 0) "Inbox ($totalUnread)" else "Inbox",
            onBack = onBack,
        )
        SectionToggle(selected = section, onSelect = viewModel::selectSection)

        Box(modifier = Modifier.fillMaxWidth().weight(1f)) {
            when (val current = state) {
                is BusinessInboxUiState.Loading -> LoadingFrame()
                is BusinessInboxUiState.Empty -> EmptyFrame(section)
                is BusinessInboxUiState.Error ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline =
                            if (section == BusinessInboxSection.Messages) {
                                "Couldn't load messages"
                            } else {
                                "Couldn't load mentions"
                            },
                        subcopy = current.message,
                        ctaTitle = "Retry",
                        onCta = viewModel::refresh,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("businessInbox.error"),
                    )
                is BusinessInboxUiState.LoadedRooms ->
                    LazyColumn(
                        modifier = Modifier.fillMaxSize().testTag("businessInbox.messagesList"),
                        contentPadding = PaddingValues(Spacing.s4),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                    ) {
                        items(current.rooms, key = { it.id }) { room ->
                            RoomCard(room = room, onOpen = { onOpenRoom(room.id, room.title, room.handle) })
                        }
                        if (current.hasMore || current.loadError != null) {
                            item(key = "load-more-rooms") {
                                Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                                    current.loadError?.let { error ->
                                        Text(error, color = PantopusColors.appTextSecondary, modifier = Modifier.padding(Spacing.s2))
                                    }
                                    TextButton(onClick = viewModel::loadMoreRooms, enabled = !current.loadingMore) {
                                        Text(
                                            when {
                                                current.loadingMore -> "Loading…"
                                                current.loadError != null -> "Retry"
                                                else -> "Load more"
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                is BusinessInboxUiState.LoadedMentions ->
                    MentionsListContent(
                        current = current,
                        onOpenPost = onOpenPost,
                        onReply = {
                            viewModel.clearReplyProblem()
                            replyingMention = it
                        },
                        onVerify = onVerify,
                    )
            }
            replyNotice?.let { notice ->
                Text(
                    text = notice,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appTextInverse,
                    modifier =
                        Modifier
                            .align(Alignment.BottomCenter)
                            .padding(Spacing.s4)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.appText)
                            .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                            .testTag("businessInbox.replyNotice"),
                )
            }
        }
    }

    val loadedMentions = state as? BusinessInboxUiState.LoadedMentions
    replyingMention?.let { target ->
        InboxBusinessReplySheet(
            mention = target,
            attachmentChoices = loadedMentions?.attachmentChoices,
            sending = replySending,
            problem = replyProblem,
            onEdit = viewModel::clearReplyProblem,
            onDismiss = { replyingMention = null },
            onSubmit = { text, attachment ->
                viewModel.submitBusinessReply(target.id, text, attachment) {
                    replyingMention = null
                }
            },
        )
    }
}

// ── Section toggle ──

@Composable
private fun SectionToggle(
    selected: BusinessInboxSection,
    onSelect: (BusinessInboxSection) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("businessInbox.sections"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        BusinessInboxSection.entries.forEach { candidate ->
            val isSelected = candidate == selected
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(
                            if (isSelected) PantopusColors.businessBg else PantopusColors.appSurface,
                        ).border(
                            width = 1.dp,
                            color = if (isSelected) PantopusColors.business else PantopusColors.appBorder,
                            shape = RoundedCornerShape(Radii.pill),
                        ).clickable { onSelect(candidate) }
                        .padding(horizontal = 14.dp, vertical = Spacing.s2)
                        .testTag("businessInbox.section.${candidate.wire}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(
                    icon = candidate.icon,
                    contentDescription = null,
                    size = 14.dp,
                    tint = if (isSelected) PantopusColors.business else PantopusColors.appTextMuted,
                )
                Text(
                    text = candidate.title,
                    fontSize = 13.sp,
                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (isSelected) PantopusColors.business else PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

// ── Rows ──

@Composable
private fun MentionsListContent(
    current: BusinessInboxUiState.LoadedMentions,
    onOpenPost: (String) -> Unit,
    onReply: (BusinessInboxMention) -> Unit,
    onVerify: (() -> Unit)?,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("businessInbox.mentionsList"),
        contentPadding = PaddingValues(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (current.verificationRequired) {
            item(key = "verification-banner") {
                VerifyBanner(onVerify = onVerify)
            }
        } else if (current.canReplyAsBusiness && current.weeklyReplies != null) {
            item(key = "quota-banner") {
                val q = current.weeklyReplies
                Text(
                    text = "${q.used} of ${q.limit} replies to local matches used this week. Mentions and tags don't count.",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.business,
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(Radii.md))
                            .background(PantopusColors.businessBg)
                            .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                            .testTag("businessInbox.mentions.quotaBanner"),
                )
            }
        }
        if (current.mentions.isEmpty()) {
            item(key = "empty") { EmptyFrame(BusinessInboxSection.Mentions) }
        }
        items(current.mentions, key = { it.id }) { mention ->
            MentionCard(
                // While replying as a business is off, a row is the post and nothing more.
                mention = if (current.canReplyAsBusiness || current.verificationRequired) mention else mention.copy(replyBasis = null),
                onOpen = { onOpenPost(mention.id) },
                onReply = if (current.canReplyAsBusiness && mention.canReply) ({ onReply(mention) }) else null,
            )
        }
    }
}

/** An unverified business can't reply in Pulse: where to get verified, for a host with that page ([onVerify]). */
@Composable
private fun VerifyBanner(onVerify: (() -> Unit)?) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.warningBg)
                .then(if (onVerify != null) Modifier.clickable(role = Role.Button, onClick = onVerify) else Modifier)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("businessInbox.mentions.verifyBanner"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Verify your business to reply to these posts as your business.",
            fontSize = 12.5.sp,
            lineHeight = 17.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.warning,
            modifier = Modifier.weight(1f),
        )
        if (onVerify != null) {
            Text(text = "Verify", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = PantopusColors.warning)
        }
    }
}

@Composable
private fun RoomCard(
    room: BusinessInboxRoom,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onOpen)
                .padding(14.dp)
                .testTag("businessInbox.room.${room.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier =
                Modifier
                    .size(INBOX_AVATAR_SIZE.dp)
                    .clip(CircleShape)
                    .background(
                        if (room.isUnread) PantopusColors.businessBg else PantopusColors.appSurfaceSunken,
                    ),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = roomInitials(room.title),
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.business,
            )
            if (!room.avatarUrl.isNullOrBlank()) {
                AsyncImage(
                    model = room.avatarUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = room.title,
                    fontSize = 14.sp,
                    fontWeight = if (room.isUnread) FontWeight.Bold else FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (room.timeAgo.isNotEmpty()) {
                    Text(
                        text = room.timeAgo,
                        fontSize = 11.sp,
                        color = PantopusColors.appTextMuted,
                        modifier = Modifier.padding(start = Spacing.s2),
                    )
                }
            }
            if (room.preview.isNotEmpty()) {
                Text(
                    text = room.preview,
                    fontSize = 12.5.sp,
                    color =
                        if (room.isUnread) PantopusColors.appText else PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (room.isUnread) {
            Box(
                modifier =
                    Modifier
                        .widthIn(min = 20.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.business)
                        .padding(horizontal = Spacing.s2, vertical = 2.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = room.unreadCount.toString(),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

@Composable
private fun MentionCard(
    mention: BusinessInboxMention,
    onOpen: () -> Unit,
    onReply: (() -> Unit)? = null,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onOpen)
                .padding(14.dp)
                .testTag("businessInbox.mention.${mention.id}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier =
                Modifier
                    .size(INBOX_AVATAR_SIZE.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.FileText,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.business,
            )
        }
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = mention.authorName,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (mention.timeAgo.isNotEmpty()) {
                    Text(
                        text = mention.timeAgo,
                        fontSize = 11.sp,
                        color = PantopusColors.appTextMuted,
                        modifier = Modifier.padding(start = Spacing.s2),
                    )
                }
            }
            if (mention.title.isNotEmpty()) {
                Text(
                    text = mention.title,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appText,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (mention.body.isNotEmpty()) {
                Text(
                    text = mention.body,
                    fontSize = 12.5.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (mention.engagement.isNotEmpty()) {
                Text(
                    text = mention.engagement,
                    fontSize = 11.sp,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.padding(top = Spacing.s1),
                )
            }
            val basisText =
                when (mention.replyBasis) {
                    "mention" -> "Mentioned"
                    "place_tag" -> "Tagged"
                    "organic_match" -> "Local match"
                    else -> null
                }
            if (basisText != null || mention.alreadyReplied || onReply != null) {
                Row(
                    modifier = Modifier.padding(top = Spacing.s2),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (basisText != null) {
                        Text(
                            text = basisText,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.business,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .background(PantopusColors.businessBg)
                                    .padding(horizontal = 8.dp, vertical = 2.dp),
                        )
                    }
                    if (mention.alreadyReplied) {
                        Text(
                            text = "Replied",
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = PantopusColors.appTextSecondary,
                        )
                    }
                    if (onReply != null) {
                        Text(
                            text = "Reply as business",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.appTextInverse,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .background(PantopusColors.business)
                                    .clickable(role = Role.Button, onClick = onReply)
                                    .padding(horizontal = 10.dp, vertical = 4.dp)
                                    .testTag("businessInbox.mention.reply.${mention.id}"),
                        )
                    }
                }
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 16.dp,
            tint = PantopusColors.appTextMuted,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun InboxBusinessReplySheet(
    mention: BusinessInboxMention,
    attachmentChoices: BusinessReplyAttachmentChoicesDto?,
    sending: Boolean,
    problem: String?,
    onEdit: () -> Unit,
    onDismiss: () -> Unit,
    onSubmit: (String, BusinessReplyAttachmentRequest?) -> Unit,
) {
    var draft by remember(mention.id) { mutableStateOf("") }
    var attachment by remember(mention.id) { mutableStateOf<BusinessReplyAttachmentRequest?>(null) }
    val tooLong = draft.trim().length > BusinessReplyRules.MAX_CHARS
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                text = "Reply to ${mention.authorName}",
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            listOf(mention.title, mention.body).filter { it.isNotEmpty() }.takeIf { it.isNotEmpty() }?.let { words ->
                Text(
                    text = words.joinToString("\n"),
                    fontSize = 13.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            OutlinedTextField(
                value = draft,
                onValueChange = {
                    draft = it
                    onEdit()
                },
                placeholder = { Text("Write a helpful reply…") },
                minLines = 3,
                maxLines = 6,
                modifier = Modifier.fillMaxWidth().testTag("businessInbox.replySheet.input"),
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text(
                    text = "No links. Attach an action below instead.",
                    fontSize = 11.5.sp,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = "${draft.trim().length} / ${BusinessReplyRules.MAX_CHARS}",
                    fontSize = 11.5.sp,
                    color = if (tooLong) PantopusColors.error else PantopusColors.appTextMuted,
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                InboxAttachmentChip(
                    label = "No action",
                    selected = attachment == null,
                    onClick = { attachment = null },
                )
                InboxAttachmentChip(
                    label = "Business page",
                    selected = attachment?.type == "business_page",
                    onClick = { attachment = BusinessReplyAttachmentRequest(type = "business_page") },
                )
                InboxAttachmentChip(
                    label = "Message for a quote",
                    selected = attachment?.type == "message_quote",
                    onClick = { attachment = BusinessReplyAttachmentRequest(type = "message_quote") },
                )
                attachmentChoices?.catalogItems.orEmpty().forEach { item ->
                    InboxAttachmentChip(
                        label = item.label.ifBlank { item.name },
                        selected = attachment?.type == "catalog_item" && attachment?.id == item.id,
                        onClick = { attachment = BusinessReplyAttachmentRequest(type = "catalog_item", id = item.id) },
                    )
                }
                attachmentChoices?.plans.orEmpty().forEach { plan ->
                    InboxAttachmentChip(
                        label = plan.title,
                        selected = attachment?.type == "plan" && attachment?.planId == plan.planId,
                        onClick = { attachment = BusinessReplyAttachmentRequest(type = "plan", planId = plan.planId) },
                    )
                }
                attachmentChoices?.bookingLinks.orEmpty().forEach { link ->
                    InboxAttachmentChip(
                        label = link.name,
                        selected = attachment?.type == "booking_link" && attachment?.eventTypeId == link.eventTypeId,
                        onClick = { attachment = BusinessReplyAttachmentRequest(type = "booking_link", eventTypeId = link.eventTypeId) },
                    )
                }
            }
            (if (tooLong) BusinessReplyRules.TOO_LONG else problem)?.let { why ->
                Text(
                    text = why,
                    fontSize = 13.sp,
                    color = PantopusColors.error,
                    modifier =
                        Modifier
                            .semantics { liveRegion = LiveRegionMode.Polite }
                            .testTag("businessInbox.replySheet.error"),
                )
            }
            Button(
                onClick = { onSubmit(draft, attachment) },
                enabled = draft.isNotBlank() && !tooLong && !sending,
                colors = ButtonDefaults.buttonColors(containerColor = PantopusColors.business),
                modifier = Modifier.fillMaxWidth().testTag("businessInbox.replySheet.submit"),
            ) {
                Text(if (sending) "Posting…" else "Post reply as business", color = PantopusColors.appTextInverse)
            }
        }
    }
}

@Composable
private fun InboxAttachmentChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.pill)
    Text(
        text = label,
        fontSize = 12.sp,
        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
        color = if (selected) PantopusColors.appTextInverse else PantopusColors.appText,
        modifier =
            Modifier
                .clip(shape)
                .background(if (selected) PantopusColors.business else PantopusColors.appSurface)
                .border(1.dp, if (selected) PantopusColors.business else PantopusColors.appBorder, shape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
                .padding(horizontal = 10.dp, vertical = 6.dp),
    )
}

// ── States ──

@Composable
private fun LoadingFrame() {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).testTag("businessInbox.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        repeat(INBOX_SKELETON_ROWS) {
            Shimmer(
                height = INBOX_SKELETON_ROW_HEIGHT.dp,
                cornerRadius = Radii.lg,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun EmptyFrame(section: BusinessInboxSection) {
    when (section) {
        BusinessInboxSection.Messages ->
            EmptyState(
                icon = PantopusIcon.MessageSquare,
                headline = "No messages yet",
                subcopy = "Conversations people start with this business land here.",
                tint = PantopusColors.businessBg,
                accent = PantopusColors.business,
                modifier = Modifier.testTag("businessInbox.empty"),
            )
        BusinessInboxSection.Mentions ->
            EmptyState(
                icon = PantopusIcon.AtSign,
                headline = "No posts mention your business yet",
                subcopy = "Nearby posts matched to your categories show up here.",
                tint = PantopusColors.businessBg,
                accent = PantopusColors.business,
                modifier = Modifier.testTag("businessInbox.empty"),
            )
    }
}

/** Up to two uppercased initials from the counterpart name. */
private fun roomInitials(name: String): String {
    val source = name.removePrefix("@")
    val letters =
        source
            .split(" ")
            .take(2)
            .mapNotNull { it.firstOrNull()?.toString() }
            .joinToString("")
    return letters.ifEmpty { "?" }.uppercase()
}

/** Opens the inbox on [section] once for each opening: coming back from a chat keeps the section being read. */
@Composable
private fun OpenOnSection(
    section: BusinessInboxSection?,
    onSelect: (BusinessInboxSection) -> Unit,
) {
    var openedOn by rememberSaveable { mutableStateOf<BusinessInboxSection?>(null) }
    LaunchedEffect(section) {
        if (section != null && section != openedOn) onSelect(section)
        openedOn = section
    }
}
