@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.feed.pulse

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.feed.FeedMuteEntityType
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.data.api.models.posts.PostReactionKind
import app.pantopus.android.data.api.models.posts.PostReactionSummary
import app.pantopus.android.data.api.models.posts.PostSource
import app.pantopus.android.ui.screens.moments.components.momentsRing
import app.pantopus.android.ui.screens.pennames.PenNameCardSheet
import app.pantopus.android.ui.screens.pennames.PenNameCopy
import app.pantopus.android.ui.screens.pennames.PenNameMarks
import app.pantopus.android.ui.screens.pennames.PenNameOnlyYouLine
import app.pantopus.android.ui.screens.pennames.PenNamePicture
import app.pantopus.android.ui.screens.shared.feed.FeedAvatar
import app.pantopus.android.ui.screens.shared.feed.FeedAvatarTint
import app.pantopus.android.ui.screens.shared.media.PostMediaGridStyle
import app.pantopus.android.ui.screens.shared.media.PostMediaGridWithViewer
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostSourceLink
import app.pantopus.android.ui.screens.shared.media.postLinkedText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusMark
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Which overflow actions a single Pulse card offers this viewer, and which
 * of them are already applied. Mirrors RN's per-card gating in
 * `src/components/feed/PostCard.tsx:97-101, 382-397, 445-470`.
 */
@Immutable
data class PulsePostActions(
    /** Cold-start neighborhood fact — dismissable, never reportable. */
    val isSeeded: Boolean = false,
    val isSaved: Boolean = false,
    val isReposted: Boolean = false,
    val shareCount: Int = 0,
    val canShareExternally: Boolean = false,
    /**
     * `state == "solved"`: no "Mark solved" (the status pill says "Answered"). With the Pulse redesign off the card
     * shows the October 13 inline "Solved" badge instead of the pill.
     */
    val isSolved: Boolean = false,
    /** Viewer authored this post. */
    val isOwner: Boolean = false,
    /** Author-only + Ask post + not already solved. */
    val canMarkSolved: Boolean = false,
    /** Place surface only, and never on the viewer's own post. */
    val canFlagNotHelpful: Boolean = false,
    /** Author identity to mute — `null` on seeded / system cards. */
    val muteEntityType: FeedMuteEntityType? = null,
    val muteEntityId: String? = null,
    /** Display name used in the mute row + its confirm copy. */
    val muteEntityName: String = "this author",
    /** `post_type` fed to `POST /api/posts/mute/topic`. */
    val postType: String? = null,
    /** Human label for the topic being muted ("Ask", "Event", …). */
    val topicLabel: String? = null,
    /** The Pulse topic the post is tagged with, when it is one of the 12; "Mute this topic" mutes it. */
    val pulseTopic: PulseTopic? = null,
    /** The asker's own open Ask that hasn't been kept open yet: "Keep open 7 more days" (S7). */
    val canKeepOpen: Boolean = false,
    /** The asker's own open Ask: "Close" (S7). */
    val canCloseAsk: Boolean = false,
    /** Your own post: whether it's pinned to your profile ("Pin to profile" / "Unpin from profile"); null hides both. */
    val profilePinned: Boolean? = null,
    /** A plan's own post (Plans marks it `post_metadata.plan`): its plan changes or cancels it, so it offers no Delete. */
    val isPlanPost: Boolean = false,
) {
    /** Report is offered to everyone except the author. */
    val canReport: Boolean get() = !isOwner && !isSeeded

    /** Delete is author-only, and never a plan's post: deleting it would take the plan and everyone's asks with it. */
    val canDelete: Boolean get() = isOwner && !isSeeded && !isPlanPost

    /** The host's own plan post opens its plan, where Change and Cancel live. */
    val canOpenPlan: Boolean get() = isOwner && isPlanPost

    /** Muting needs a resolvable entity and never applies to your own post. */
    val canMuteAuthor: Boolean
        get() = !isOwner && !isSeeded && muteEntityType != null && !muteEntityId.isNullOrEmpty()

    /** Type mute needs another person's post with a concrete post type. */
    val canMuteTopic: Boolean get() = !isOwner && !isSeeded && !postType.isNullOrEmpty()

    /** "Mute this topic": only on a post tagged with one of the 12 Pulse topics. */
    val canMuteThisTopic: Boolean get() = !isOwner && !isSeeded && pulseTopic != null
}

/** VM-prepared content for a single Pulse card. */
@Immutable
data class PulsePostCardContent(
    val id: String,
    val authorName: String,
    val authorInitials: String,
    val authorVerified: Boolean,
    val avatarTint: FeedAvatarTint = FeedAvatarTint.Sky,
    /** The author's photo (a business's logo), drawn over the initials. */
    val authorAvatarUrl: String? = null,
    val meta: String,
    val intent: PulseIntent,
    val title: String?,
    val body: String,
    /** The post's reaction: its emoji counts, or an Event's Going, which its attendee strip shows ("N going" and Going). */
    val reaction: PulseReaction,
    val attendees: PulseAttendeeStrip?,
    val userHasReacted: Boolean,
    /** When and where an Event happens; null on other posts. */
    val event: PulseEventDetails? = null,
    val commentCount: Int = 0,
    val media: List<PostMediaItem> = emptyList(),
    /** Overflow-menu capability set for this viewer. */
    val actions: PulsePostActions = PulsePostActions(),
    /** The chip's word; a found Lost & Found post says "Found" ([PulseIntent.chipLabelFor]). */
    val chipLabel: String = intent.cardChipLabel,
    /** What the post is by its own type: the new Pulse's name for it and its card's one line. */
    val kind: PulsePostKind = PulsePostKind(intent.postType),
    /** Posted far from the author's homes; the meta line says Visitor (web shows a Visitor badge). */
    val isVisitor: Boolean = false,
    /** Curator attribution comes from `origin`, never the cold-start fact flag. */
    val origin: String? = null,
    val likePending: Boolean = false,
    val savePending: Boolean = false,
    /** How the post ended, or when a heads-up ends (S7): "Answered", "Gone", "Ends Wed 4pm"; null shows none. */
    val status: PostStatus? = null,
    /** "You and 2 others reposted", the line above the author (any list); null when nobody it counts reposted it. */
    val repostedBy: String? = null,
    /** What the author's photo and name open; null when they open nothing. */
    val authorLink: PulseAuthorLink? = null,
    /** Where the post's story was published ("Read at The Columbian"); null on most posts. */
    val source: PostSource? = null,
    /** "Repost with your words": the quoted post's compact card under the text and media; null on an ordinary post. */
    val quoted: PulseQuotedCard? = null,
    /**
     * A story Today's Around you posted for an outlet: the card names the outlet where an author goes and sets the
     * headline apart from the outlet's summary. Null on every other post, whose card is unchanged.
     */
    val story: PulseStory? = null,
    /** Who replied and the latest reply (Around you sends it on a post with replies); null draws nothing. */
    val conversation: PulseConversationPreview? = null,
    /** Written under a made-up name: the name opens its small card, never a profile. Null on every other post. */
    val madeUp: PulseMadeUpAuthor? = null,
) {
    val isCurator: Boolean get() = origin == "curator"

    /** Not the reader's own post under a made-up name: a repost would put their real name on it. One made before can be undone. */
    val canRepost: Boolean get() = madeUp?.isYou != true || actions.isReposted

    /** The author's name as the card shows it: the writer's own made-up name says "(you)". */
    val madeUpByline: String get() = if (madeUp?.isYou == true) PenNameCopy.you(authorName) else authorName

    /** Who the card names where an author goes: a story's outlet (it published the story), else the author. */
    val bylineName: String get() = story?.outlet ?: authorName

    /** Thumbnail-preferring URL projection kept for test compatibility. */
    val mediaUrls: List<String>
        get() = media.map { it.thumbnailUrl ?: it.url }
}

/**
 * A story as its outlet wrote it: who published it ([outlet], without "(subscription)", which stays on the link that
 * opens the story), its headline (the post's first line) and the outlet's own summary (the rest; may be empty).
 */
@Immutable
data class PulseStory(
    val outlet: String?,
    val headline: String,
    val summary: String,
)

/** A card's reply preview: the latest repliers' faces (newest first, at most three) and the latest reply. */
@Immutable
data class PulseConversationPreview(
    val faces: List<PulseConversationFace>,
    val latestName: String,
    val latestText: String,
)

@Immutable
data class PulseConversationFace(
    val name: String,
    val avatarUrl: String?,
)

/** A post's made-up-name author (contract "The card"): its id for the small card, and the writer's own "(you)". */
@Immutable
data class PulseMadeUpAuthor(
    val penNameId: String,
    val isYou: Boolean,
    val verifiedHome: Boolean,
)

/** Where a post's author leads, as the post page's header: a person's profile or a business's page. */
@Immutable
sealed interface PulseAuthorLink {
    data class Person(val userId: String) : PulseAuthorLink

    data class Business(val businessId: String) : PulseAuthorLink

    /** The author's account, a person's or a business's (its Moments ring goes around the photo). */
    val accountId: String
        get() =
            when (this) {
                is Person -> userId
                is Business -> businessId
            }
}

/** Event card attendee strip — stacked avatars, "N going" and the Going button. */
@Immutable
data class PulseAttendeeStrip(
    val avatars: List<String>,
    val goingCount: Int,
    val userIsGoing: Boolean,
)

/**
 * Pulse post card — entirely render-only; tap dispatch is parent-controlled.
 */
@Composable
@Suppress("LongParameterList")
fun PulsePostCard(
    content: PulsePostCardContent,
    /** Opens the post. `null` for a cold-start tip, which has no page. */
    onTap: (() -> Unit)?,
    /** An Event's Going, where the card shows it as a pill (no [onRSVP]). */
    onPrimaryReaction: () -> Unit,
    onRSVP: (() -> Unit)? = null,
    /** The emoji picked in the reaction pill's picker (every post but an Event). `null` leaves the pill display-only. */
    onReact: ((PostReactionEmoji) -> Unit)? = null,
    /** Opens the card's overflow menu. `null` hides the affordance. */
    onOverflow: (() -> Unit)? = null,
    /** Dismisses a cold-start seeded fact. `null` hides the affordance. */
    onDismissSeeded: (() -> Unit)? = null,
    /** Save toggle in the engagement strip. `null` hides it. */
    onToggleSave: (() -> Unit)? = null,
    /** ↻ in the engagement strip: opens the Repost chooser. `null` hides it. */
    onToggleRepost: (() -> Unit)? = null,
    /** Opens the author's profile or page from their photo and name. `null` leaves them plain. */
    onOpenAuthor: (() -> Unit)? = null,
    /** Opens the quoted post's page, with its id; `null` leaves the quoted card still. */
    onOpenQuoted: ((String) -> Unit)? = null,
    /**
     * Opens the post to reply (its reply box ready to type in), from "Reply" and from the reply preview. `null`
     * leaves both part of the card's own tap, as everywhere but Today's Around you.
     */
    onReply: (() -> Unit)? = null,
    /** The small card's Report under a made-up name: the post's own report. `null` leaves it out of the card. */
    onReport: (() -> Unit)? = null,
    /** The kind's chip, and its word in what TalkBack reads. The new Pulse's lists say the kind on a line of their own. */
    showsKind: Boolean = true,
    modifier: Modifier = Modifier,
) {
    // A made-up name opens its small card here, wherever the card is drawn.
    var showsPenNameCard by rememberSaveable(content.id) { mutableStateOf(false) }
    content.madeUp?.takeIf { showsPenNameCard }?.let { madeUp ->
        PenNameCardSheet(
            penNameId = madeUp.penNameId,
            onReport = onReport,
            onDismiss = { showsPenNameCard = false },
        )
    }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .then(if (onTap != null) Modifier.clickable(onClick = onTap) else Modifier)
                .padding(top = Spacing.s4)
                .semantics(mergeDescendants = true) {
                    contentDescription = buildA11yLabel(content, kind = content.chipLabel.takeIf { showsKind })
                }
                .testTag("pulsePostCard_${content.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(modifier = Modifier.padding(horizontal = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            content.repostedBy?.let { RepostedByLine(text = it, postId = content.id) }
            CardHeader(
                content = content,
                showsKind = showsKind,
                onOverflow = onOverflow,
                onDismissSeeded = onDismissSeeded,
                onOpenAuthor = if (content.madeUp != null) ({ showsPenNameCard = true }) else onOpenAuthor,
            )
            CardText(content)
            content.source?.let { source -> PostSourceLink(source, testTag = "pulsePostSource_${content.id}") }
            // An Event's when and where, under its text (as on the web card).
            content.event?.let { event ->
                PulseEventDetailRows(
                    details = event,
                    page = false,
                    whenTag = "pulsePostEventWhen_${content.id}",
                    placeTag = "pulsePostEventPlace_${content.id}",
                )
            }
        }
        if (content.media.isNotEmpty()) {
            PostMediaGridWithViewer(
                items = content.media,
                style = PostMediaGridStyle.Compact,
                testTag = "pulsePostMedia_${content.id}",
                usesSharpPreviews = true,
                edgeToEdge = true,
                // An outlet's picture that's gone leaves no hole.
                dropsFailedPictures = content.source != null,
            )
        }
        Column(
            modifier = Modifier.padding(horizontal = Spacing.s4).padding(bottom = Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // The post it quotes, under its own text and media; a tap on it opens that post, not this one.
            content.quoted?.let { quoted ->
                PulseQuotedPostCard(card = quoted, testTag = "pulseQuotedPost_${content.id}", onOpen = onOpenQuoted)
            }
            content.attendees?.let { attendees ->
                AttendeeStrip(attendees = attendees, onRSVP = onRSVP, postId = content.id)
            }
            // A tip has nothing to react to: its id isn't a post.
            if (!content.actions.isSeeded) {
                ReactionStrip(
                    content = content,
                    // An Event's Going button sits in its attendee strip.
                    showsReaction = content.attendees == null || onRSVP == null,
                    onPrimary = onPrimaryReaction,
                    onReact = onReact,
                    onToggleSave = onToggleSave,
                    onToggleRepost = onToggleRepost,
                    onReply = onReply,
                )
                ConversationPreview(content, onOpen = onReply)
                if (content.likePending || content.savePending) {
                    Text(
                        "Pending",
                        fontSize = 11.sp,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.testTag("pulsePostPending_${content.id}"),
                    )
                }
            }
        }
        HorizontalDivider(color = PantopusColors.appBorderSubtle, thickness = 1.dp)
    }
}

@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun CardHeader(
    content: PulsePostCardContent,
    showsKind: Boolean,
    onOverflow: (() -> Unit)?,
    onDismissSeeded: (() -> Unit)?,
    onOpenAuthor: (() -> Unit)?,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        // The author's photo and name, which open their profile (or page) when the card has somewhere to take them.
        // The tap covers them only, not the space up to the chip.
        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            Row(
                modifier =
                    if (onOpenAuthor != null) {
                        Modifier
                            .clickable(
                                onClickLabel =
                                    when {
                                        content.madeUp != null -> "Open the made-up name"
                                        content.authorLink is PulseAuthorLink.Business -> "Open page"
                                        else -> "Open profile"
                                    },
                                role = Role.Button,
                                onClick = onOpenAuthor,
                            ).testTag("pulsePostAuthor_${content.id}")
                    } else {
                        Modifier
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                val outlet = content.story?.outlet
                if (outlet != null) {
                    OutletAvatar()
                } else if (content.madeUp != null) {
                    PenNamePicture(url = content.authorAvatarUrl, size = 32.dp)
                } else {
                    FeedAvatar(
                        initials = content.authorInitials,
                        // The author's Moments ring (a person's or a business's): a tap on a ringed photo plays them.
                        modifier = Modifier.momentsRing(content.authorLink?.accountId),
                        tint = content.avatarTint,
                        verified = content.authorVerified,
                        size = 32.dp,
                        imageUrl = content.authorAvatarUrl,
                    )
                }
                Column(modifier = Modifier.weight(1f, fill = false), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = outlet ?: content.madeUpByline,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = if (outlet != null) Modifier.testTag("pulsePostOutlet_${content.id}") else Modifier,
                    )
                    val madeUp = content.madeUp
                    if (madeUp != null) {
                        // A made-up name: its marks and the time, never a distance or a profile.
                        PenNameMarks(verifiedHome = madeUp.verifiedHome, testTagSuffix = content.id, meta = content.meta)
                        if (madeUp.isYou) PenNameOnlyYouLine(testTagSuffix = content.id)
                    } else if (outlet != null) {
                        // The outlet published it; the curator account only brought it here.
                        CardMetadata(listOf("via ${content.authorName}", content.meta).filter(String::isNotEmpty).joinToString(" · "))
                    } else if (content.isCurator) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            CuratorChip(postId = content.id)
                            CardMetadata(content.meta, Modifier.align(Alignment.CenterVertically))
                        }
                    } else {
                        CardMetadata(content.meta)
                    }
                }
            }
        }
        if (showsKind) PulseIntentChip(intent = content.intent, label = content.chipLabel)
        HeaderTrailingControl(
            content = content,
            onOverflow = onOverflow,
            onDismissSeeded = onDismissSeeded,
        )
    }
}

/** Where a story's author photo would be: its outlet is a paper, not a person. */
@Composable
private fun OutletAvatar() {
    Box(
        modifier =
            Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, PantopusColors.appBorder, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.FileText,
            contentDescription = null,
            size = 16.dp,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

/** The card's words: a story's headline and summary, or a post's title (one line) and text. */
@Composable
private fun CardText(content: PulsePostCardContent) {
    if (content.story != null) {
        StoryText(content.story, postId = content.id)
        return
    }
    if (!content.title.isNullOrEmpty()) {
        Text(
            text = content.title,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
    if (content.body.isNotEmpty()) {
        Text(
            text = postLinkedText(content.body),
            fontSize = 12.5.sp,
            color = PantopusColors.appTextStrong,
            maxLines = if (!content.title.isNullOrEmpty()) 2 else 3,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A story's headline, set apart from the outlet's own summary under it. */
@Composable
private fun StoryText(
    story: PulseStory,
    postId: String,
) {
    Text(
        text = story.headline,
        fontSize = 14.5.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        maxLines = 3,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.testTag("pulsePostHeadline_$postId"),
    )
    if (story.summary.isNotEmpty()) {
        Text(
            text = story.summary,
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * The conversation so far, under the card's buttons: the latest repliers' faces, who replied last and how many
 * replies there are, and the latest reply on one line. A tap opens the post to reply ([onOpen]; null leaves it part
 * of the card's own tap).
 */
@Composable
private fun ConversationPreview(
    content: PulsePostCardContent,
    onOpen: (() -> Unit)?,
) {
    val talk = content.conversation ?: return
    val postId = content.id
    val shape = RoundedCornerShape(Radii.md)
    val line = if (content.commentCount > 1) "${talk.latestName} · ${content.commentCount} replies" else "${talk.latestName} replied"
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurfaceSunken)
                .then(
                    if (onOpen != null) {
                        Modifier.clickable(role = Role.Button, onClickLabel = "Open the replies", onClick = onOpen)
                    } else {
                        Modifier
                    },
                )
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .semantics(mergeDescendants = true) { contentDescription = "$line. ${talk.latestText}" }
                .testTag("pulsePostConversation_$postId"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
            talk.faces.forEach { face ->
                FeedAvatar(initials = pulseInitials(face.name), size = 20.dp, imageUrl = face.avatarUrl)
            }
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = line,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = talk.latestText,
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Who among the viewer's connections reposted the post (Connections), above the author; plain text. */
@Composable
private fun RepostedByLine(
    text: String,
    postId: String,
) {
    Row(
        modifier = Modifier.testTag("pulsePostRepostedBy_$postId"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ArrowsRepeat,
            contentDescription = null,
            size = 11.dp,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = text,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun CardMetadata(
    meta: String,
    modifier: Modifier = Modifier,
) {
    Text(
        text = meta,
        modifier = modifier,
        fontSize = 10.5.sp,
        color = PantopusColors.appTextSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** The f9 export's neutral origin chip, without its out-of-scope explainer. */
@Composable
private fun CuratorChip(postId: String) {
    val dark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val shape = RoundedCornerShape(Radii.pill)
    Row(
        modifier =
            Modifier
                .clip(shape)
                .background(if (dark) PantopusColors.appSurfaceRaisedDark else PantopusColors.appSurfaceSunken)
                .then(if (dark) Modifier.border(1.dp, PantopusColors.appTextSecondaryDark, shape) else Modifier)
                .padding(horizontal = Spacing.s2, vertical = 3.dp)
                .testTag("pulsePostCurator_$postId"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusMark(size = 16.dp)
        Text(
            text = "Pantopus curator",
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (dark) PantopusColors.appTextStrongDark else PantopusColors.appTextStrong,
            maxLines = 1,
            softWrap = false,
        )
    }
}

/**
 * Seeded facts get a dismiss "x"; every other card gets the overflow menu.
 * RN splits the same way (`PostCard.tsx:85-88`).
 */
@Composable
private fun HeaderTrailingControl(
    content: PulsePostCardContent,
    onOverflow: (() -> Unit)?,
    onDismissSeeded: (() -> Unit)?,
) {
    if (content.actions.isSeeded) {
        if (onDismissSeeded != null) {
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clickable(onClick = onDismissSeeded)
                        .semantics { contentDescription = "Dismiss this suggestion" }
                        .testTag("pulsePostDismissSeeded_${content.id}"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.X,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.appTextMuted,
                )
            }
        }
    } else if (onOverflow != null) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clickable(onClick = onOverflow)
                    .semantics { contentDescription = "Post options" }
                    .testTag("pulsePostOverflow_${content.id}"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MoreHorizontal,
                contentDescription = null,
                size = 16.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
    }
}

@Composable
private fun AttendeeStrip(
    attendees: PulseAttendeeStrip,
    onRSVP: (() -> Unit)?,
    postId: String,
) {
    Column {
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorderSubtle),
        )
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // Stacked avatars
            Box {
                attendees.avatars.take(4).forEachIndexed { index, initials ->
                    Box(
                        modifier =
                            Modifier
                                .padding(start = (index * 14).dp)
                                .size(22.dp)
                                .clip(CircleShape)
                                .border(2.dp, PantopusColors.appSurface, CircleShape),
                    ) {
                        FeedAvatar(
                            initials = initials,
                            tint = attendeeTints[index % attendeeTints.size],
                            size = 22.dp,
                        )
                    }
                }
            }
            if (attendees.goingCount > 0) {
                Text(
                    text = PostReactionKind.Going.countText(attendees.goingCount),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appTextSecondary,
                )
            }
            Spacer(modifier = Modifier.weight(1f))
            if (onRSVP != null) {
                Row(
                    modifier =
                        Modifier
                            .height(26.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.magicBg)
                            .clickable(onClick = onRSVP)
                            .padding(horizontal = Spacing.s3)
                            .semantics {
                                contentDescription =
                                    if (attendees.goingCount > 0) {
                                        "${PostReactionKind.Going.label}, ${attendees.goingCount}"
                                    } else {
                                        PostReactionKind.Going.label
                                    }
                                selected = attendees.userIsGoing
                            }.testTag("pulseRSVP_$postId"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    PantopusIconImage(
                        icon = if (attendees.userIsGoing) PantopusIcon.Check else PantopusIcon.PlusCircle,
                        contentDescription = null,
                        size = 10.dp,
                        tint = PantopusColors.magic,
                    )
                    Text(
                        text = PostReactionKind.Going.label,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.magic,
                    )
                }
            }
        }
    }
}

@Composable
private fun ReactionStrip(
    content: PulsePostCardContent,
    showsReaction: Boolean,
    onPrimary: () -> Unit,
    onReact: ((PostReactionEmoji) -> Unit)?,
    onToggleSave: (() -> Unit)? = null,
    onToggleRepost: (() -> Unit)? = null,
    onReply: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (showsReaction) {
            when (content.reaction.kind) {
                PostReactionKind.Going ->
                    GoingPill(
                        reaction = content.reaction,
                        active = content.userHasReacted,
                        onClick = onPrimary,
                        enabled = !content.likePending,
                        postId = content.id,
                    )
                PostReactionKind.Emoji ->
                    EmojiReactionPill(
                        summary = content.reaction.summary,
                        pending = content.likePending,
                        postId = content.id,
                        onPick = onReact,
                    )
            }
        }
        content.status?.let { PostStatusPill(status = it, postId = content.id) }
        if (!LaunchFeatures.pulseRedesign && content.actions.isSolved) {
            SolvedBadge(postId = content.id)
        }
        Spacer(modifier = Modifier.weight(1f))
        if (onToggleSave != null) {
            Box(
                modifier =
                    Modifier
                        .size(24.dp)
                        // Keep consuming taps while pending so they cannot open the surrounding post card.
                        .clickable { if (!content.savePending) onToggleSave() }
                        .semantics {
                            if (content.savePending) disabled()
                            contentDescription =
                                if (content.actions.isSaved) PulsePostCopy.REMOVE_SAVED_LABEL else PulsePostCopy.SAVE_LABEL
                        }
                        .testTag("pulsePostSave_${content.id}"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Bookmark,
                    contentDescription = null,
                    size = Radii.lg,
                    tint =
                        if (content.actions.isSaved) {
                            PantopusColors.primary600
                        } else {
                            PantopusColors.appTextSecondary
                        },
                )
            }
        }
        if (onToggleRepost != null && content.canRepost) {
            val repostTint =
                if (content.actions.isReposted) PantopusColors.success else PantopusColors.appTextSecondary
            Row(
                modifier =
                    Modifier
                        .clickable(onClick = onToggleRepost)
                        .semantics {
                            contentDescription =
                                if (content.actions.isReposted) "Undo repost" else "Repost"
                        }
                        .testTag("pulsePostRepost_${content.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.ArrowsRepeat,
                    contentDescription = null,
                    size = Radii.lg,
                    tint = repostTint,
                )
                if (content.actions.shareCount > 0) {
                    Text(
                        text = "${content.actions.shareCount}",
                        fontSize = 11.5.sp,
                        color = repostTint,
                    )
                }
            }
        }
        ReplyLabel(content, onReply)
    }
}

/** "Reply 3": how many replied. With [onReply] a tap opens the post to reply; without, it is part of the card's tap. */
@Composable
private fun ReplyLabel(
    content: PulsePostCardContent,
    onReply: (() -> Unit)?,
) {
    Row(
        modifier =
            if (onReply != null) {
                Modifier.clickable(role = Role.Button, onClick = onReply).testTag("pulsePostReply_${content.id}")
            } else {
                Modifier
            },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.MessageCircle,
            contentDescription = null,
            size = Radii.lg,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = if (content.commentCount > 0) "Reply ${content.commentCount}" else "Reply",
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * Inline "Solved" pill on the October 13 card (the Pulse redesign off) — RN renders the same badge once
 * `state === 'solved'` (`PostCard.tsx:474-479`). With the redesign on the status pill says "Answered" instead.
 */
@Composable
private fun SolvedBadge(postId: String) {
    Row(
        modifier =
            Modifier
                .height(22.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.successLight)
                .padding(horizontal = Spacing.s2)
                .semantics { contentDescription = "Solved" }
                .testTag("pulsePostSolvedBadge_$postId"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.CheckCircle,
            contentDescription = null,
            size = 11.dp,
            tint = PantopusColors.success,
        )
        Text(
            text = "Solved",
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.success,
        )
    }
}

/**
 * An Event's Going as a pill, where its attendee strip has no Going button: the icon, the word and the count once
 * someone tapped it ("Going 3", like "Reply 3").
 */
@Composable
private fun GoingPill(
    reaction: PulseReaction,
    active: Boolean,
    onClick: () -> Unit,
    enabled: Boolean,
    postId: String,
) {
    val tint = if (active) PantopusColors.primary600 else PantopusColors.appTextSecondary
    Row(
        modifier =
            Modifier
                .semantics {
                    if (!enabled) disabled()
                    contentDescription = reaction.accessibilityLabel
                    selected = active
                }.clickable { if (enabled) onClick() }
                .testTag("pulseReaction_${postId}_${reaction.kind.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = reaction.kind.icon,
            contentDescription = null,
            size = Radii.lg,
            tint = tint,
        )
        Text(
            text = reaction.kind.label,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            color = tint,
        )
        if (reaction.likeCount != 0) {
            Text(
                text = "${reaction.likeCount}",
                fontSize = 11.5.sp,
                color = tint,
            )
        }
    }
}

/**
 * The post's emoji reactions: the smile and "React" before anyone reacted, else up to three emoji (the viewer's own
 * among them) and how many people reacted ("👍❤️😂 6"), in the active tint once the viewer reacted. A tap opens the
 * emoji picker on the pill (not while the last pick is pending); [onPick] is null where nothing on the card reacts.
 */
@Composable
private fun EmojiReactionPill(
    summary: PostReactionSummary,
    pending: Boolean,
    postId: String,
    onPick: ((PostReactionEmoji) -> Unit)?,
) {
    val active = summary.mine != null
    val tint = if (active) PantopusColors.primary600 else PantopusColors.appTextSecondary
    var picking by remember { mutableStateOf(false) }
    Box {
        Row(
            modifier =
                Modifier
                    .alpha(if (pending) 0.5f else 1f)
                    .testTag("pulseReaction_$postId")
                    .then(
                        if (onPick != null) {
                            // Keeps consuming taps while pending, so they can't open the post behind it.
                            Modifier.clickable(role = Role.Button) { if (!pending) picking = true }
                        } else {
                            Modifier
                        },
                    ).clearAndSetSemantics {
                        contentDescription = summary.accessibilityLabel
                        summary.accessibilityValue?.let { stateDescription = it }
                        selected = active
                        if (pending) disabled()
                    },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            if (summary.counts.isEmpty()) {
                PantopusIconImage(
                    icon = PostReactionKind.Emoji.icon,
                    contentDescription = null,
                    size = Radii.lg,
                    tint = tint,
                )
                Text(
                    text = PostReactionKind.Emoji.label,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = tint,
                )
            } else {
                Text(text = summary.cardEmoji.joinToString("") { it.emoji }, fontSize = 12.sp)
                Text(
                    text = "${summary.total}",
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = tint,
                )
            }
        }
        if (picking && onPick != null) {
            PulseReactionPicker(
                selected = summary.mine,
                onPick = { emoji ->
                    picking = false
                    onPick(emoji)
                },
                onDismiss = { picking = false },
            )
        }
    }
}

/**
 * Right-aligned colored chip in the post header. Resolves intent →
 * foreground/background tokens against the existing design system.
 */
@Composable
fun PulseIntentChip(
    intent: PulseIntent,
    label: String = intent.cardChipLabel,
) {
    val (fg, bg) = intent.tintColors()
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(bg)
                .padding(horizontal = Spacing.s2, vertical = 2.dp)
                .semantics { contentDescription = "${intent.label} post" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = intent.icon,
            contentDescription = null,
            size = 10.dp,
            tint = fg,
        )
        Text(
            text = label.uppercase(),
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold,
            color = fg,
        )
    }
}

private val attendeeTints =
    listOf(FeedAvatarTint.Orange, FeedAvatarTint.Sky, FeedAvatarTint.Violet, FeedAvatarTint.Green)

/** The intent chip's foreground and background colours; the Pulse map's pins take the foreground. */
internal fun PulseIntent.tintColors(): Pair<Color, Color> =
    when (this) {
        PulseIntent.All, PulseIntent.Generic -> PantopusColors.appTextSecondary to PantopusColors.appSurfaceSunken
        PulseIntent.Ask -> PantopusColors.warmAmber to PantopusColors.warmAmberBg
        PulseIntent.Recommend -> PantopusColors.success to PantopusColors.successLight
        PulseIntent.Event -> PantopusColors.magic to PantopusColors.magicBg
        PulseIntent.Lost -> PantopusColors.rose to PantopusColors.roseBg
        PulseIntent.Alert -> PantopusColors.error to PantopusColors.errorBg
        PulseIntent.Deal -> PantopusColors.success to PantopusColors.successBg
        PulseIntent.Announce -> PantopusColors.slate to PantopusColors.slateBg
        PulseIntent.NeighborhoodWin -> PantopusColors.warning to PantopusColors.warningBg
        PulseIntent.VisitorGuide -> PantopusColors.info to PantopusColors.infoBg
    }

/** What the card's label says about the post it quotes; the quoted card itself reads the rest. */
private fun quotedA11yPart(quoted: PulseQuotedCard): String =
    when (quoted) {
        is PulseQuotedCard.Post -> "Quotes a post by ${quoted.authorName}"
        PulseQuotedCard.Unavailable -> PulsePostCopy.QUOTED_UNAVAILABLE
    }

/** What TalkBack reads for the card; [kind] is its chip's word, null where the card has no chip. */
private fun buildA11yLabel(
    content: PulsePostCardContent,
    kind: String?,
): String {
    val parts = mutableListOf<String>()
    content.repostedBy?.let { parts.add(it) }
    parts.add(content.bylineName)
    if (content.likePending || content.savePending) parts.add("Pending")
    if (!kind.isNullOrEmpty()) parts.add(kind)
    if (content.isCurator) parts.add("Pantopus curator")
    if (content.isVisitor) parts.add("Visitor")
    content.title?.takeIf { it.isNotEmpty() }?.let { parts.add(it) }
    if (content.body.isNotEmpty()) parts.add(content.body)
    content.source?.let { parts.add(it.label) }
    content.event?.whenText?.let { parts.add(it) }
    content.event?.place?.let { parts.add(it) }
    content.status?.let { parts.add(it.spoken) }
    if (content.mediaUrls.isNotEmpty()) {
        parts.add("${content.mediaUrls.size} attached ${if (content.mediaUrls.size == 1) "photo" else "photos"}")
    }
    content.quoted?.let { parts.add(quotedA11yPart(it)) }
    // A part that already ends a sentence keeps its own mark: TalkBack reads a doubled period aloud ("2 period").
    return parts.map(String::trimEnd).filter(String::isNotEmpty).joinToString(" ") { part ->
        if (part.last() in ".?!") part else "$part."
    }
}
