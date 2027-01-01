@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.inbox.chat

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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.inbox.conversation.ai.ChatAiAvatar
import app.pantopus.android.ui.screens.inbox.group.GroupMark
import app.pantopus.android.ui.screens.moments.MomentOpenHolder
import app.pantopus.android.ui.screens.moments.components.MomentCardBackground
import app.pantopus.android.ui.screens.moments.components.MomentImages
import app.pantopus.android.ui.screens.moments.components.momentCardGradient
import app.pantopus.android.ui.screens.moments.components.momentsRing
import app.pantopus.android.ui.screens.moments.components.rememberMomentImage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

@Composable
fun ConversationRow(
    content: ConversationRowContent,
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .fillMaxWidth()
                .background(
                    if (content.pinned) PantopusColors.primary50.copy(alpha = 0.5f) else PantopusColors.appSurface,
                )
                .clickable(onClick = onTap)
                // The line under the row runs along its bottom edge, as on iPhone, clear of the rings around the
                // picture (the Moments ring and the profile mark reach past the picture's own bottom).
                .drawBehind {
                    val line = 1.dp.toPx()
                    drawRect(
                        color = PantopusColors.appBorderSubtle,
                        topLeft = Offset(0f, size.height - line),
                        size = Size(size.width, line),
                    )
                }
                .padding(horizontal = Spacing.s4, vertical = Spacing.s4)
                .semantics(mergeDescendants = true) {
                    contentDescription = buildA11yLabel(content)
                }
                .testTag("conversationRow_${content.id}"),
    ) {
        if (content.pinned) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.CenterStart)
                        .offset(x = (-16).dp)
                        .width(3.dp)
                        .height(48.dp)
                        .background(PantopusColors.primary600),
            )
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Avatar(content)
            Middle(content, modifier = Modifier.weight(1f))
            content.momentReply?.takeIf { !it.ended }?.let { reply -> MomentThumb(reply) }
            Trailing(content)
        }
    }
}

/**
 * The replied-to Moment's small picture (board N3: 40 × 54), the text card's mark when it has none. While Moments is
 * on, a tap on it opens that Moment in the viewer (the rest of the row opens the conversation, as always).
 */
@Composable
private fun MomentThumb(reply: ConversationMomentReply) {
    var gone by remember(reply.momentId) { mutableStateOf(false) }
    if (gone) return
    val open = MomentOpenHolder.current
    Box(
        modifier =
            Modifier
                .size(width = 40.dp, height = 54.dp)
                .clip(RoundedCornerShape(Radii.md))
                .momentCardGradient(MomentCardBackground.fromWire(reply.background))
                .then(
                    if (open != null) {
                        Modifier.clickable(onClickLabel = "Open the Moment", role = Role.Button) { open(reply.momentId) { gone = true } }
                    } else {
                        Modifier
                    },
                ),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = PantopusIcon.CircleDashed, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextInverse)
        // The picture's link is signed and short-lived: memory only, never the image cache on disk.
        rememberMomentImage(reply.thumbUrl, MomentImages.thumbKey(reply.momentId))?.let { picture ->
            AsyncImage(model = picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        }
    }
}

@Composable
private fun Avatar(content: ConversationRowContent) {
    when (val variant = content.variant) {
        ConversationRowVariant.AiAssistant -> ChatAiAvatar(size = 44.dp)
        // A one-to-one row's id is the other person's: their picture wears the Moments ring and plays them.
        ConversationRowVariant.Dm ->
            DmAvatar(
                initials = content.initials,
                verified = content.verified,
                avatarUrl = content.avatarUrl,
                modifier = Modifier.momentsRing(content.id, stroke = 2.5.dp),
            )
        is ConversationRowVariant.Group ->
            if (variant.startedByPeople) GroupMark(size = 46.dp) else GroupAvatar(content.initials, variant)
    }
}

@Composable
private fun DmAvatar(
    initials: String,
    verified: Boolean,
    avatarUrl: String?,
    modifier: Modifier = Modifier,
) {
    Box(modifier = modifier.size(52.dp), contentAlignment = Alignment.BottomEnd) {
        InitialsCircle(
            size = 52.dp,
            color = PantopusColors.personalBg,
            initials = initials,
            fg = PantopusColors.primary600,
        )
        if (!avatarUrl.isNullOrBlank()) {
            AsyncImage(
                model = avatarUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(52.dp).clip(CircleShape).border(2.dp, PantopusColors.appSurface, CircleShape),
            )
        }
        if (verified) {
            Box(
                modifier =
                    Modifier
                        .size(16.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.primary600)
                        .border(2.dp, PantopusColors.appSurface, CircleShape)
                        .offset(x = 1.dp, y = 1.dp)
                        .semantics { contentDescription = "Verified" },
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Check,
                    contentDescription = null,
                    size = 9.dp,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

@Composable
private fun GroupAvatar(
    primary: String,
    group: ConversationRowVariant.Group,
) {
    Box(modifier = Modifier.size(46.dp)) {
        // Back tile
        Box(modifier = Modifier.offset(x = (-3).dp, y = (-3).dp)) {
            InitialsCircle(size = 32.dp, color = PantopusColors.warning, initials = primary)
        }
        // Front tile (extras)
        val front = group.extraAvatars.firstOrNull() ?: "+${group.extraCount.coerceAtLeast(1)}"
        Box(modifier = Modifier.align(Alignment.BottomEnd).offset(x = 3.dp, y = 3.dp)) {
            InitialsCircle(size = 32.dp, color = PantopusColors.success, initials = front)
        }
    }
}

@Composable
private fun InitialsCircle(
    size: Dp,
    color: Color,
    initials: String,
    fg: Color = PantopusColors.appTextInverse,
) {
    Box(
        modifier =
            Modifier
                .size(size)
                .clip(CircleShape)
                .background(color)
                .border(2.dp, PantopusColors.appSurface, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = initials,
            fontSize = (size.value * 0.34f).sp,
            fontWeight = FontWeight.Bold,
            color = fg,
        )
    }
}

@Composable
private fun Middle(
    content: ConversationRowContent,
    modifier: Modifier = Modifier,
) {
    val isAiRow = content.variant == ConversationRowVariant.AiAssistant
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = content.displayName,
                fontSize = 16.sp,
                fontWeight = if (content.unread > 0 || isAiRow) FontWeight.Bold else FontWeight.Medium,
                // A15.3 swaps the AI row's business purple for primary blues.
                color = if (isAiRow) PantopusColors.primary700 else PantopusColors.appText,
                maxLines = 1,
            )
            if (isAiRow) {
                Text(
                    text = "AI",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.primary700,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.primary50)
                            .padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
            content.identityChip?.let { IdentityDisclosureChip(chip = it) }
        }
        content.momentReply?.let { reply ->
            Text(
                text = reply.label,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
                maxLines = 1,
                modifier = Modifier.testTag("conversationRow.moment_${content.id}"),
            )
        }
        Text(
            text = content.preview,
            fontSize = 14.sp,
            fontWeight = if (content.unread > 0) FontWeight.SemiBold else FontWeight.Normal,
            color =
                when {
                    isAiRow -> PantopusColors.primary600
                    content.unread > 0 -> PantopusColors.appTextStrong
                    else -> PantopusColors.appTextSecondary
                },
            maxLines = 1,
        )
        if (content.topics.isNotEmpty()) {
            TopicPillsRow(topics = content.topics)
        }
    }
}

/**
 * Up to two topic pills under the preview plus a "+N" overflow pill.
 * The Column's spacedBy already contributes 4dp; the extra 2dp top
 * padding lands the designed 6dp gap.
 */
@Composable
private fun TopicPillsRow(topics: List<ConversationRowTopic>) {
    Row(
        modifier = Modifier.padding(top = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        topics.take(2).forEach { topic ->
            TopicPill(title = topic.title, icon = rowTopicIcon(topic.topicType))
        }
        val overflow = topics.size - 2
        if (overflow > 0) {
            TopicPill(title = "+$overflow", icon = null)
        }
    }
}

@Composable
private fun TopicPill(
    title: String,
    icon: PantopusIcon?,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurfaceSunken)
                .padding(horizontal = Spacing.s2, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        if (icon != null) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 10.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
        Text(
            text = title,
            fontSize = 11.sp,
            color = PantopusColors.appTextSecondary,
            maxLines = 1,
        )
    }
}

/** Icon per topic type — mirrors the conversation screen's topic strip. */
private fun rowTopicIcon(type: String): PantopusIcon =
    when (type) {
        "task", "gig" -> PantopusIcon.Briefcase
        "listing" -> PantopusIcon.Tag
        "marketplace" -> PantopusIcon.ShoppingBag
        else -> PantopusIcon.MessageCircle
    }

@Composable
private fun Trailing(content: ConversationRowContent) {
    if (content.variant == ConversationRowVariant.AiAssistant) {
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.primary600,
        )
        return
    }
    Column(
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            if (content.isMuted) {
                PantopusIconImage(
                    icon = PantopusIcon.BellOff,
                    contentDescription = "Muted",
                    size = 14.dp,
                    tint = PantopusColors.appTextMuted,
                )
            }
            Text(
                text = content.timeLabel,
                fontSize = 12.sp,
                fontWeight = if (content.unread > 0) FontWeight.SemiBold else FontWeight.Normal,
                color = if (content.unread > 0) PantopusColors.primary600 else PantopusColors.appTextMuted,
            )
        }
        if (content.unread > 0) {
            Box(
                modifier =
                    Modifier
                        .heightIn(min = 20.dp)
                        .widthIn(min = 20.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(PantopusColors.primary600)
                        .padding(horizontal = 6.dp, vertical = 1.dp)
                        .semantics { contentDescription = "${content.unread} unread" },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "${content.unread}",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

@Composable
private fun IdentityDisclosureChip(chip: ConversationIdentityChip) {
    val fg: Color
    val bg: Color
    val icon: PantopusIcon
    when (chip) {
        ConversationIdentityChip.Business -> {
            fg = PantopusColors.business
            bg = PantopusColors.businessBg
            icon = PantopusIcon.ShoppingBag
        }
        ConversationIdentityChip.Home -> {
            fg = PantopusColors.home
            bg = PantopusColors.homeBg
            icon = PantopusIcon.Home
        }
    }
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.xs))
                .background(bg)
                .padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = Radii.md, tint = fg)
        Text(
            text = chip.label.uppercase(),
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = fg,
        )
    }
}

private fun buildA11yLabel(content: ConversationRowContent): String {
    val parts = mutableListOf<String>()
    parts.add(content.displayName)
    content.identityChip?.label?.let { parts.add(it) }
    if (content.verified) parts.add("verified")
    content.momentReply?.let { parts.add(it.label) }
    parts.add(content.preview)
    if (content.unread > 0) parts.add("${content.unread} unread")
    if (content.isMuted) parts.add("muted")
    return parts.asSentences()
}

/** One sentence after the other for a screen reader; what ends with a dot already ("Maya T.") gets no second one. */
internal fun List<String>.asSentences(): String = joinToString(" ") { if (it.endsWith(".")) it else "$it." }.removeSuffix(".")
