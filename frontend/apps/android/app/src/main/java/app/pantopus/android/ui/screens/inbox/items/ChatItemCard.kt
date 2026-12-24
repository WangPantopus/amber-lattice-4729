@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.inbox.items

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
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.chats.ChatItemActionDto
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.time.Instant
import java.time.Year
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val ICONS =
    mapOf(
        "calendar" to PantopusIcon.Calendar,
        "clock" to PantopusIcon.Clock,
        "message" to PantopusIcon.MessageCircle,
        "moment" to PantopusIcon.Sparkles,
        "store" to PantopusIcon.Store,
        "tag" to PantopusIcon.Tag,
        "heart" to PantopusIcon.Heart,
        "briefcase" to PantopusIcon.Briefcase,
        "bag" to PantopusIcon.ShoppingBag,
        "user" to PantopusIcon.User,
        "broadcast" to PantopusIcon.RadioTower,
        "newspaper" to PantopusIcon.FileText,
        "receipt" to PantopusIcon.ReceiptText,
        "home" to PantopusIcon.Home,
        "hand" to PantopusIcon.Hand,
        "pin" to PantopusIcon.MapPin,
        "users" to PantopusIcon.Users,
    )

internal fun chatItemIcon(name: String): PantopusIcon = ICONS[name] ?: PantopusIcon.Sparkles

/** A face or a logo sits beside the name; any other picture runs across the card. */
private val SMALL_PICTURES = setOf("person", "beacon", "business", "booking_page")
private val ROUND_PICTURES = setOf("person", "beacon")
internal val CHAT_ITEM_WIDTH = 272.dp

/** "Sat, Dec 26, 6:00 PM", where the reader is. */
internal fun chatItemTime(iso: String): String? =
    runCatching {
        val at = Instant.parse(iso).atZone(ZoneId.systemDefault())
        val pattern = if (at.year == Year.now().value) "EEE, MMM d, h:mm a" else "EEE, MMM d, yyyy, h:mm a"
        at.format(DateTimeFormatter.ofPattern(pattern, Locale.US))
    }.getOrNull()

/** A square for a list or beside a name: the picture, or the kind's icon. */
@Composable
internal fun ChatItemThumb(
    card: ChatItemCardDto,
    modifier: Modifier = Modifier,
    side: Dp = 44.dp,
) {
    val shape = if (card.kind in ROUND_PICTURES) CircleShape else RoundedCornerShape(Radii.md)
    Box(modifier.size(side).clip(shape).background(PantopusColors.primary50), contentAlignment = Alignment.Center) {
        PantopusIconImage(chatItemIcon(card.icon), contentDescription = null, size = side * 0.45f, tint = PantopusColors.primary600)
        card.imageUrl?.let {
            AsyncImage(model = it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

/**
 * The card of anything in Pantopus, as the server worked it out for this reader. One card draws every kind; what differs
 * (words, picture, buttons) is in the card itself. [onAction] is null while the message is on its way.
 */
@Composable
internal fun ChatItemCard(
    card: ChatItemCardDto,
    isOutgoing: Boolean,
    onOpen: (String) -> Unit,
    onAction: ((ChatItemActionDto) -> Unit)?,
    busy: String? = null,
    problem: String? = null,
) {
    val shape =
        RoundedCornerShape(
            topStart = Radii.xl,
            topEnd = Radii.xl,
            bottomEnd = if (isOutgoing) Radii.sm else Radii.xl,
            bottomStart = if (isOutgoing) Radii.xl else Radii.sm,
        )
    Column(
        Modifier
            .width(CHAT_ITEM_WIDTH)
            .clip(shape)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, shape)
            .testTag("chatItemCard_${card.kind}"),
    ) {
        if (!card.available) {
            Row(
                Modifier.padding(Spacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(chatItemIcon(card.icon), contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
                Text(card.title, fontSize = 13.5.sp, color = PantopusColors.appTextSecondary)
            }
            return@Column
        }
        val href = card.href
        Column(if (href != null) Modifier.clickable(onClickLabel = card.actionLabel, role = Role.Button) { onOpen(href) } else Modifier) {
            Face(card)
        }
        if (card.actions.isNotEmpty() && onAction != null) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
            Buttons(card.actions, busy, problem, onAction)
        }
    }
}

@Composable
private fun Face(card: ChatItemCardDto) {
    val small = card.kind in SMALL_PICTURES
    // A request is read whole: its time, and what happens without an answer, are at its end.
    val lines = if (card.kind == "ask") Int.MAX_VALUE else 2
    if (card.imageUrl != null && !small) {
        AsyncImage(
            model = card.imageUrl,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxWidth().height(136.dp).background(PantopusColors.appSurfaceSunken),
        )
    }
    Column(Modifier.fillMaxWidth().padding(Spacing.s3), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PantopusIconImage(chatItemIcon(card.icon), contentDescription = null, size = 14.dp, tint = PantopusColors.primary600)
            Text(card.label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextSecondary, maxLines = 1)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (small && card.imageUrl != null) ChatItemThumb(card)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    card.title,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = lines,
                    overflow = TextOverflow.Ellipsis,
                )
                card.detail?.let {
                    Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary, maxLines = lines, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        card.startsAt?.let(::chatItemTime)?.let { time ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                PantopusIconImage(PantopusIcon.Calendar, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextSecondary)
                Text(time, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText)
            }
        }
        Foot(card)
    }
}

@Composable
private fun Foot(card: ChatItemCardDto) {
    val opens = card.actionLabel.takeIf { card.href != null }
    if (card.note == null && opens == null) return
    Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        card.note?.let { note ->
            val (ink, fill) =
                when (card.tone) {
                    "good" -> PantopusColors.success to PantopusColors.successBg
                    "warn" -> PantopusColors.warning to PantopusColors.warningBg
                    else -> PantopusColors.appTextSecondary to PantopusColors.appSurfaceSunken
                }
            Text(
                note,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
                modifier = Modifier.clip(RoundedCornerShape(Radii.lg)).background(fill).padding(horizontal = Spacing.s2, vertical = 3.dp),
            )
        }
        Spacer(Modifier.weight(1f))
        opens?.let {
            Text(it, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 13.dp, tint = PantopusColors.primary600)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Buttons(
    actions: List<ChatItemActionDto>,
    busy: String?,
    problem: String?,
    onAction: (ChatItemActionDto) -> Unit,
) {
    // Three: the answer they most likely want across the card, the others side by side under it.
    val first = actions.first().takeIf { actions.size > 2 }
    Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        first?.let { AnswerButton(it, busy, Modifier.fillMaxWidth(), onAction) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            // At the largest text sizes one under another, as everywhere.
            val place = if (largestText) Modifier.fillMaxWidth() else Modifier.weight(1f)
            actions.filter { it != first }.forEach { AnswerButton(it, busy, place, onAction) }
        }
        problem?.let { Text(it, fontSize = 12.sp, color = PantopusColors.error) }
    }
}

@Composable
private fun AnswerButton(
    action: ChatItemActionDto,
    busy: String?,
    modifier: Modifier,
    onAction: (ChatItemActionDto) -> Unit,
) {
    val primary = action.style == "primary"
    Box(
        modifier =
            modifier
                .heightIn(min = 44.dp)
                .alpha(if (busy == null || busy == action.id) 1f else 0.6f)
                .clip(CircleShape)
                .background(if (primary) PantopusColors.primary600 else PantopusColors.appSurface)
                .border(1.dp, if (primary) PantopusColors.primary600 else PantopusColors.appBorderStrong, CircleShape)
                .clickable(enabled = busy == null, role = Role.Button) { onAction(action) }
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .testTag("chatItemAction_${action.id}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            if (busy == action.id) "One moment…" else action.label,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (primary) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
            textAlign = TextAlign.Center,
            maxLines = 2,
        )
    }
}
