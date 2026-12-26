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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.calls.ChatCallButton
import app.pantopus.android.ui.screens.inbox.conversation.ai.ChatAiAvatar
import app.pantopus.android.ui.screens.inbox.group.GroupMark
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun ChatHeader(
    counterparty: ChatCounterparty,
    onBack: () -> Unit,
    conversationMode: ChatConversationMode = ChatConversationMode.Dm,
    creatorContext: ChatCreatorThreadContext = ChatCreatorThreadContext.defaults(),
    // Opens the conversation-details drawer (topics + safety actions).
    onOpenDetails: () -> Unit = {},
    // Opens the other person's profile from their avatar and name (person DMs only).
    onOpenProfile: (() -> Unit)? = null,
    // The other person of a person DM: their avatar wears the Moments ring while they have Moments to watch.
    momentsUserId: String? = null,
    // The other person of a person DM, for the phone button; it shows only where the server lets the two call each other.
    callUserId: String? = null,
    // The assistant's "New chat" (AI thread only).
    onNewAiChat: () -> Unit = {},
    // The assistant's More menu: "Delete conversation" (AI thread only), and whether that delete is running.
    onDeleteAiChat: () -> Unit = {},
    isDeletingAiChat: Boolean = false,
    // A plan room's people (Nearby Plans, board A4): the second line reads "7 people" instead.
    planPeople: Int? = null,
    // A group chat people started: its second line ("12 people"), and its page, opened from the mark and the name.
    groupLine: String? = null,
    onOpenGroup: (() -> Unit)? = null,
) {
    val isAi = conversationMode == ChatConversationMode.AiAssistant || counterparty is ChatCounterparty.Ai
    val isFanThread = conversationMode == ChatConversationMode.FanThread
    val isCreator = conversationMode == ChatConversationMode.CreatorThread
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                // A group's second line is the only sign that its page opens, and the assistant's stands under a badge:
                // neither may be cut off.
                .then(if (groupLine != null || isAi) Modifier.heightIn(min = 56.dp) else Modifier.height(if (isCreator) 64.dp else 56.dp))
                .background(PantopusColors.appSurface)
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .testTag("chatConversationHeader"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(32.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronLeft,
                contentDescription = "Back",
                size = Radii.xl2,
                tint = PantopusColors.appText,
            )
        }
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .then(
                        when {
                            onOpenProfile != null -> Modifier.clickable(onClickLabel = "View profile", onClick = onOpenProfile)
                            onOpenGroup != null ->
                                Modifier.clickable(onClickLabel = "Open the group's page", onClick = onOpenGroup).testTag("chatGroupOpen")
                            else -> Modifier
                        },
                    ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (groupLine != null) {
                GroupMark(size = 36.dp)
            } else {
                HeaderAvatar(
                    isAi = isAi,
                    isFanThread = isFanThread,
                    counterparty = counterparty,
                    tierRank = if (isCreator) creatorContext.fanTierRank else null,
                    momentsUserId = momentsUserId,
                )
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = counterparty.displayName,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (isAi) AiBadge()
                    if (isFanThread) PersonaPill()
                    if (isCreator) {
                        CreatorTierChip(name = creatorContext.fanTierName, rank = creatorContext.fanTierRank)
                    }
                }
                val presence =
                    when {
                        groupLine != null -> false to groupLine
                        planPeople != null -> false to (if (planPeople == 1) "1 person" else "$planPeople people")
                        isFanThread -> presenceFor(counterparty, isFanThread = true)
                        // Drops the sub-line entirely when the membership
                        // detail isn't known rather than inventing one.
                        isCreator -> creatorContext.fanSubtitle?.let { (creatorContext.fanTierRank > 1) to it }
                        else -> presenceFor(counterparty)
                    }
                presence?.let { (online, text) ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        if (online) {
                            Box(
                                modifier =
                                    Modifier
                                        .size(6.dp)
                                        .clip(CircleShape)
                                        .background(PantopusColors.success),
                            )
                        }
                        Text(
                            text = text,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Normal,
                            color = PantopusColors.appTextSecondary,
                            maxLines = 1,
                        )
                        if (onOpenGroup != null) {
                            PantopusIconImage(
                                icon = PantopusIcon.ChevronRight,
                                contentDescription = null,
                                size = 12.dp,
                                tint = PantopusColors.appTextSecondary,
                            )
                        }
                    }
                }
            }
        }
        when {
            isFanThread -> {
                Row {
                    HeaderIcon(PantopusIcon.ExternalLink)
                    HeaderIcon(PantopusIcon.MoreHorizontal)
                }
            }
            isCreator -> {
                Row {
                    HeaderIcon(PantopusIcon.User)
                    HeaderIcon(PantopusIcon.MoreHorizontal)
                }
            }
            // A15.3 AI header: "New chat" (lucide square-pen; closest token
            // icon is MessageSquarePlus) + overflow, whose menu deletes the conversation.
            isAi -> {
                Row {
                    Box(
                        modifier =
                            Modifier
                                .size(34.dp)
                                .clip(CircleShape)
                                .clickable(onClick = onNewAiChat)
                                .testTag("chatAINewChat")
                                .semantics { contentDescription = "New chat" },
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.MessageSquarePlus,
                            contentDescription = null,
                            size = 18.dp,
                            tint = PantopusColors.appText,
                        )
                    }
                    AiMoreMenu(onDelete = onDeleteAiChat, enabled = !isDeletingAiChat)
                }
            }
            else ->
                when (counterparty) {
                    is ChatCounterparty.Person -> {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            // A15 person header: phone, then info.
                            callUserId?.let { ChatCallButton(it) }
                            Box(
                                modifier =
                                    Modifier
                                        .size(34.dp)
                                        .clip(CircleShape)
                                        .clickable(onClick = onOpenDetails),
                                contentAlignment = Alignment.Center,
                            ) {
                                PantopusIconImage(
                                    icon = PantopusIcon.Info,
                                    contentDescription = "Conversation details",
                                    size = Spacing.s5,
                                    tint = PantopusColors.appTextSecondary,
                                )
                            }
                        }
                    }
                    is ChatCounterparty.Ai -> {
                        Row {
                            HeaderIcon(PantopusIcon.MessageSquarePlus)
                            HeaderIcon(PantopusIcon.MoreHorizontal)
                        }
                    }
                    // Group actions live in the inbox; no inactive overflow control in the header.
                    is ChatCounterparty.Group -> Unit
                }
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

/**
 * A15 `.ctx-strip` — pinned gig context under the header of a gig room.
 * Tapping opens the gig detail through the screen's [onOpenGig] callback.
 */
@Composable
internal fun GigContextStrip(
    strip: ChatGigContextStrip,
    onTap: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onTap)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("chatGigContextStrip"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.primary600),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Hammer,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextInverse,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = strip.title,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (strip.meta.isNotEmpty()) {
                Text(
                    text = strip.meta,
                    fontSize = 10.5.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.primary600,
        )
    }
}

/** A15.3 `.ai-badge` — compact "AI" pill in the AI header name row. */
@Composable
internal fun AiBadge() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary50)
                .padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Sparkles,
            contentDescription = null,
            size = Radii.md,
            tint = PantopusColors.primary700,
        )
        Text(
            text = "AI",
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.4.sp,
            color = PantopusColors.primary700,
        )
    }
}

@Composable
internal fun PersonaPill() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.businessBg)
                .padding(horizontal = 6.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Briefcase,
            contentDescription = null,
            size = 9.dp,
            tint = PantopusColors.business,
        )
        Text(
            text = "Persona",
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.business,
        )
    }
}

internal fun presenceFor(counterparty: ChatCounterparty): Pair<Boolean, String>? = presenceFor(counterparty, false)

internal fun presenceFor(
    counterparty: ChatCounterparty,
    isFanThread: Boolean,
): Pair<Boolean, String>? =
    if (isFanThread) {
        val text =
            when (counterparty) {
                is ChatCounterparty.Person -> counterparty.locality?.let { "$it · creator" } ?: "Creator"
                else -> "Creator"
            }
        true to text
    } else {
        when (counterparty) {
            is ChatCounterparty.Person -> {
                // "Verified neighbor" only when the person's verified badge
                // says so; otherwise the locality alone, or no subtitle.
                val status =
                    when {
                        counterparty.online -> "Active now"
                        counterparty.verified -> "Verified home"
                        else -> null
                    }
                listOfNotNull(status, counterparty.locality)
                    .takeIf { it.isNotEmpty() }
                    ?.let { counterparty.online to it.joinToString(" · ") }
            }
            is ChatCounterparty.Group -> counterparty.memberCount?.let { false to "$it members" }
            is ChatCounterparty.Ai -> false to "Replies in seconds · powered by Pantopus AI"
        }
    }

@Composable
internal fun HeaderIcon(icon: PantopusIcon) {
    Box(modifier = Modifier.size(34.dp), contentAlignment = Alignment.Center) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.appText)
    }
}

/** The assistant header's More (overflow) button and its menu: "Delete conversation". */
@Composable
internal fun AiMoreMenu(
    onDelete: () -> Unit,
    enabled: Boolean,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            modifier =
                Modifier
                    .size(34.dp)
                    .clip(CircleShape)
                    .clickable(enabled = enabled, onClickLabel = "More options") { open = true }
                    .testTag("chatAIMore")
                    .semantics { contentDescription = "More options" },
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.MoreHorizontal, contentDescription = null, size = 18.dp, tint = PantopusColors.appText)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                leadingIcon = {
                    PantopusIconImage(icon = PantopusIcon.Trash2, contentDescription = null, size = 16.dp, tint = PantopusColors.error)
                },
                text = { Text(text = "Delete conversation", fontSize = 13.sp, color = PantopusColors.error) },
                onClick = {
                    open = false
                    onDelete()
                },
                modifier = Modifier.testTag("chatAIDeleteConversation"),
            )
        }
    }
}

@Composable
internal fun HeaderAvatar(
    isAi: Boolean,
    isFanThread: Boolean,
    counterparty: ChatCounterparty,
    tierRank: Int? = null,
    momentsUserId: String? = null,
) {
    when {
        isAi -> ChatAiAvatar(size = 36.dp)
        isFanThread -> FanPersonaAvatar(initials = fanInitials(counterparty), size = 36.dp)
        counterparty is ChatCounterparty.Person ->
            PersonAvatar(
                initials = counterparty.initials,
                avatarUrl = counterparty.avatarUrl,
                verified = counterparty.verified,
                online = counterparty.online,
                size = 36.dp,
                ringColor = tierRank?.let(::creatorTierColor),
                momentsUserId = momentsUserId,
            )
        counterparty is ChatCounterparty.Group ->
            PersonAvatar(
                initials = counterparty.displayName.initials(),
                verified = false,
                online = false,
                size = 36.dp,
                ringColor = tierRank?.let(::creatorTierColor),
            )
        else -> ChatAiAvatar(size = 36.dp)
    }
}

internal fun fanInitials(counterparty: ChatCounterparty): String =
    when (counterparty) {
        is ChatCounterparty.Person -> counterparty.initials
        is ChatCounterparty.Group -> counterparty.displayName.initials()
        is ChatCounterparty.Ai -> "AI"
    }

internal fun String.initials(): String = split(" ").take(2).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase()
