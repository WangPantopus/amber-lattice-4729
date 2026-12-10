@file:Suppress("MagicNumber", "TooManyFunctions", "LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.aroundyou.StoryReactionDto
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.data.api.models.posts.PostReactionSummary
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.feed.pulseReportReasons
import app.pantopus.android.ui.screens.place.today.magazine.StoryReply
import app.pantopus.android.ui.screens.place.today.magazine.StoryThread
import app.pantopus.android.ui.screens.place.today.magazine.agoLabel
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * "Locals talking" under a story (`CONTRACT.md` §4): Repost and Repost with your words, the story's reaction set (its
 * `reaction_palette`, subdued on a sensitive story) and the story post's reply thread with its reply box, all through
 * the post routes Pulse uses (`ProfilePostCards`, `PostsRepository`).
 */

/** One reaction the story offers, with its count and whether it is the viewer's. */
internal data class ReactionChoice(
    val emoji: PostReactionEmoji,
    val label: String,
    val count: Int,
    val mine: Boolean,
)

/**
 * The story's reaction set, counted from the post's [summary]. A palette that is empty, or holds no emoji this app knows,
 * offers the contract's own set (§3.1): a [sensitive] story's subdued one, never 🎉.
 */
internal fun reactionChoices(
    palette: List<StoryReactionDto>,
    summary: PostReactionSummary,
    sensitive: Boolean,
): List<ReactionChoice> {
    val counts = summary.counts.associate { it.emoji to it.count }
    val offered =
        palette.mapNotNull { item -> PostReactionEmoji.from(item.emoji)?.let { it to item.label.ifBlank { it.label } } }
            .distinctBy { it.first }
            .ifEmpty { if (sensitive) SENSITIVE_PALETTE else NORMAL_PALETTE }
    return offered.map { (emoji, label) -> ReactionChoice(emoji, label, counts[emoji] ?: 0, summary.mine == emoji) }
}

/** The contract's palettes (§3.1), for a server that sends none. */
private val NORMAL_PALETTE =
    listOf(
        PostReactionEmoji.Like to "Helpful",
        PostReactionEmoji.Celebrate to "Great news",
        PostReactionEmoji.Wow to "Surprising",
        PostReactionEmoji.Love to "Love this",
    )
private val SENSITIVE_PALETTE =
    listOf(
        PostReactionEmoji.Thanks to "Care",
        PostReactionEmoji.Like to "Helpful",
        PostReactionEmoji.Sad to "Sad",
    )

/** The section's head: "Locals talking (N)", the sensitive note, the two repost buttons and the reactions. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList")
internal fun LocalsTalkingHead(
    count: Int,
    sensitive: Boolean,
    reposted: Boolean,
    reactions: List<ReactionChoice>,
    onRepost: () -> Unit,
    onQuote: () -> Unit,
    onReact: (PostReactionEmoji) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    Column(
        modifier = modifier.fillMaxWidth().padding(top = Spacing.s2).testTag("storyTalk"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = if (count > 0) "Locals talking ($count)" else "Locals talking",
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
                color = colors.ink,
                modifier = Modifier.semantics { heading() },
            )
            if (sensitive) {
                Text(
                    text = "Subdued reaction set enabled for sensitive local safety reporting",
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    color = colors.inkMuted,
                )
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            OutlinePill(
                text = if (reposted) "Reposted" else "Repost",
                icon = PantopusIcon.ArrowsRepeat,
                selected = reposted,
                label = if (reposted) "Undo repost" else "Repost to Pulse",
                testTag = "storyRepost",
                onClick = onRepost,
            )
            FilledPill(text = "Repost with your words", testTag = "storyRepostWithWords", onClick = onQuote)
        }
        FlowRow(
            modifier = Modifier.testTag("storyReactions"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            reactions.forEach { choice -> ReactionPill(choice) { onReact(choice.emoji) } }
        }
    }
}

@Composable
private fun ReactionPill(
    choice: ReactionChoice,
    onClick: () -> Unit,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.pill)
    Row(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clip(shape)
                .background(if (choice.mine) colors.primaryTint else colors.surface)
                .border(if (choice.mine) 1.5.dp else 1.dp, if (choice.mine) colors.primaryBright else colors.border, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics {
                    contentDescription = "${choice.label}, ${choice.count}"
                    selected = choice.mine
                    if (choice.mine) stateDescription = "Your reaction"
                }
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("storyReaction_${choice.emoji.emoji}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(text = choice.emoji.emoji, fontSize = 16.sp)
        Text(
            text = choice.label,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (choice.mine) colors.primary else colors.inkStrong,
        )
        if (choice.count > 0) {
            Text(text = choice.count.toString(), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.inkSecondary)
        }
    }
}

@Composable
private fun OutlinePill(
    text: String,
    icon: PantopusIcon,
    selected: Boolean,
    label: String,
    testTag: String,
    onClick: () -> Unit,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.pill)
    Row(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clip(shape)
                .background(if (selected) colors.primaryTint else colors.surface)
                .border(1.dp, if (selected) colors.primaryBright else colors.border, shape)
                .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = if (selected) colors.primary else colors.inkStrong)
        Text(text = text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = if (selected) colors.primary else colors.inkStrong)
    }
}

@Composable
private fun FilledPill(
    text: String,
    testTag: String,
    onClick: () -> Unit,
) {
    val colors = paper
    Box(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(colors.primary)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.onPrimary)
    }
}

/**
 * The replies: each reply to the story is a card holding the replies to it, one step in behind a rule. While they are
 * read, a line says so; none yet, the first-note invitation.
 */
@Composable
internal fun LocalsThread(
    thread: StoryThread,
    nowMs: Long,
    onReplyTo: (StoryReply) -> Unit,
    onDelete: (StoryReply) -> Unit,
    onReport: (StoryReply) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        when {
            thread.failed ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "Couldn’t load the replies.",
                        fontSize = 14.sp,
                        color = colors.inkSecondary,
                        modifier = Modifier.weight(1f),
                    )
                    ReaderTextButton(text = "Try again", testTag = "storyReader.repliesRetry", onClick = onRetry)
                }
            !thread.loaded -> ReaderLoadingLines(listOf(0.6f, 0.85f))
            thread.replies.isEmpty() ->
                Text(
                    text = "Be the first to add a helpful local note.",
                    fontSize = 14.sp,
                    color = colors.inkSecondary,
                    modifier = Modifier.testTag("storyReader.repliesEmpty"),
                )
            else -> {
                val all = groups(thread.replies)
                var showAll by rememberSaveable(thread.postId) { mutableStateOf(false) }
                val shown = if (showAll) all else all.take(FIRST_REPLY_CARDS)
                shown.forEach { group -> ReplyCard(group, nowMs, onReplyTo, onDelete, onReport) }
                if (shown.size < all.size) {
                    ReaderTextButton(
                        text = "Show all ${thread.replies.size} replies",
                        testTag = "storyMoreReplies",
                        onClick = { showAll = true },
                    )
                }
            }
        }
    }
}

/** How many reply cards show before "Show all N replies". */
private const val FIRST_REPLY_CARDS = 5

/** The flattened replies as cards: each depth-0 reply with the replies after it, until the next depth-0 reply. */
private fun groups(replies: List<StoryReply>): List<List<StoryReply>> {
    val out = mutableListOf<MutableList<StoryReply>>()
    replies.forEach { reply ->
        if (reply.depth == 0 || out.isEmpty()) out += mutableListOf(reply) else out.last() += reply
    }
    return out
}

@Composable
private fun ReplyCard(
    group: List<StoryReply>,
    nowMs: Long,
    onReplyTo: (StoryReply) -> Unit,
    onDelete: (StoryReply) -> Unit,
    onReport: (StoryReply) -> Unit,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.surface)
                .border(1.dp, colors.border, shape)
                .padding(start = Spacing.s4, end = Spacing.s1, top = Spacing.s3, bottom = Spacing.s1),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        group.forEach { reply ->
            if (reply.depth == 0) {
                ReplyBody(reply, nowMs, onReplyTo, onDelete, onReport)
            } else {
                Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(start = (Spacing.s3 * (reply.depth - 1)))) {
                    Box(Modifier.width(2.dp).fillMaxHeight().background(colors.borderSubtle))
                    Spacer(Modifier.width(Spacing.s3))
                    ReplyBody(reply, nowMs, onReplyTo, onDelete, onReport, modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun ReplyBody(
    reply: StoryReply,
    nowMs: Long,
    onReplyTo: (StoryReply) -> Unit,
    onDelete: (StoryReply) -> Unit,
    onReport: (StoryReply) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    var menu by remember { mutableStateOf(false) }
    Column(modifier = modifier.fillMaxWidth().testTag("storyReader.reply"), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            modifier = Modifier.padding(end = Spacing.s3),
        ) {
            Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = reply.authorName,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                reply.authorPlace?.let {
                    Text(text = " · $it", fontSize = 13.sp, color = colors.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            agoLabel(reply.createdAt, nowMs)?.let { Text(text = it, fontSize = 12.sp, color = colors.inkMuted, maxLines = 1) }
        }
        Text(
            text = reply.text,
            fontSize = 15.sp,
            lineHeight = 21.sp,
            color = colors.inkStrong,
            modifier = Modifier.padding(end = Spacing.s3),
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier =
                    Modifier
                        .heightIn(min = 40.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .clickable(role = Role.Button, onClickLabel = "Reply to ${reply.authorName}") { onReplyTo(reply) }
                        .padding(end = Spacing.s3)
                        .testTag("storyReader.replyTo"),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(text = "Reply", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.primary)
            }
            Spacer(Modifier.weight(1f))
            Box {
                Box(
                    modifier =
                        Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(Radii.md))
                            .clickable(role = Role.Button) { menu = true }
                            .semantics { contentDescription = "More options for ${reply.authorName}'s reply" },
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(icon = PantopusIcon.MoreHorizontal, contentDescription = null, size = 16.dp, tint = colors.inkMuted)
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = colors.surface) {
                    if (reply.isOwn) {
                        DropdownMenuItem(
                            text = { Text("Delete reply", color = colors.red) },
                            onClick = {
                                menu = false
                                onDelete(reply)
                            },
                        )
                    } else {
                        DropdownMenuItem(
                            text = { Text("Report reply", color = colors.ink) },
                            onClick = {
                                menu = false
                                onReport(reply)
                            },
                        )
                    }
                }
            }
        }
    }
}

/**
 * The reply box: "Add a helpful local note or reply…" and Reply, with "Replying to Maya R. · Cancel" over it while it
 * answers a reply. Its row keeps the keyboard (app/CLAUDE.md), and it rises into view above the keyboard.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun LocalsComposer(
    thread: StoryThread,
    onDraft: (String) -> Unit,
    onSend: () -> Unit,
    onCancelReplyTo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val requester = remember { BringIntoViewRequester() }
    var focused by remember { mutableStateOf(false) }
    val imeBottom = WindowInsets.ime.getBottom(LocalDensity.current)
    LaunchedEffect(focused, imeBottom) {
        if (focused && imeBottom > 0) requester.bringIntoView()
    }
    Column(modifier = modifier.fillMaxWidth().bringIntoViewRequester(requester), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        thread.replyingTo?.let { target ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.keepsKeyboard()) {
                Text(
                    text = "Replying to ${target.authorName}",
                    fontSize = 13.sp,
                    color = colors.inkSecondary,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                ReaderTextButton(text = "Cancel", testTag = "storyCancelReply", onClick = onCancelReplyTo)
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().keepsKeyboard(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            val canSend = thread.draft.isNotBlank() && !thread.sending
            val interaction = remember { MutableInteractionSource() }
            val placeholder = "Add a helpful local note or reply…"
            BasicTextField(
                value = thread.draft,
                onValueChange = onDraft,
                textStyle = TextStyle(fontSize = 15.sp, lineHeight = 21.sp, color = colors.ink),
                cursorBrush = SolidColor(colors.primary),
                maxLines = 5,
                interactionSource = interaction,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Default),
                modifier =
                    Modifier
                        .weight(1f)
                        .onFocusChanged { focused = it.isFocused }
                        .semantics { contentDescription = placeholder }
                        .testTag("storyReplyField"),
                decorationBox = { field ->
                    Box(
                        modifier =
                            Modifier
                                .heightIn(min = 46.dp)
                                .clip(RoundedCornerShape(Radii.lg))
                                .background(colors.surface)
                                .border(1.dp, if (focused) colors.primaryBright else colors.border, RoundedCornerShape(Radii.lg))
                                .padding(horizontal = Spacing.s3, vertical = 12.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (thread.draft.isEmpty()) Text(text = placeholder, fontSize = 15.sp, color = colors.inkMuted, maxLines = 1)
                        field()
                    }
                },
            )
            Box(
                modifier =
                    Modifier
                        .heightIn(min = 46.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(if (canSend) colors.primary else colors.surfaceSunken)
                        .clickable(enabled = canSend, role = Role.Button, onClickLabel = "Send your reply", onClick = onSend)
                        .padding(horizontal = Spacing.s4)
                        .testTag("storySendReply"),
                contentAlignment = Alignment.Center,
            ) {
                if (thread.sending) {
                    CircularProgressIndicator(strokeWidth = 2.dp, color = colors.primary, modifier = Modifier.size(18.dp))
                } else {
                    Text(
                        text = "Reply",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (canSend) colors.onPrimary else colors.inkMuted,
                    )
                }
            }
        }
    }
}

/** "Report this reply?" with Pulse's report reasons. */
@Composable
internal fun ReportReplyDialog(
    reply: StoryReply,
    onReport: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = paper
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = { Text("Report this reply?", color = colors.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(
                    text = "Reports are reviewed by the Pantopus team. ${reply.authorName} isn’t told who reported.",
                    fontSize = 13.sp,
                    color = colors.inkSecondary,
                )
                pulseReportReasons.forEach { (key, label) ->
                    TextButton(onClick = { onReport(key) }, modifier = Modifier.fillMaxWidth().testTag("storyReader.reportReason_$key")) {
                        Text(label, color = colors.ink, modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = colors.primary) } },
    )
}

/** "Delete your reply?" — it can't be brought back. */
@Composable
internal fun DeleteReplyDialog(
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = paper
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = { Text("Delete your reply?", color = colors.ink) },
        text = { Text("It will be removed from this story for everyone.", color = colors.inkSecondary) },
        confirmButton = { TextButton(onClick = onDelete) { Text("Delete", color = colors.red) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = colors.primary) } },
    )
}
