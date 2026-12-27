@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.pantopus.android.data.api.models.mailoffers.LocalOfferItemDto
import app.pantopus.android.data.api.models.mailoffers.LocalOffersShelfDto
import app.pantopus.android.ui.components.VerifiedBadge
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.SubcomposeAsyncImage
import kotlinx.coroutines.delay
import java.util.Locale

/**
 * Wave E: the "Local Offers" shelf at the foot of the Home drawer's Incoming list. One calm card that folds away,
 * with its own quiet amber count (the Mail badge never counts these), a row per offer, and Manage for the household's
 * offer settings. Drawn only when the server sends `local_offers_shelf` with something on it.
 */
@Composable
fun LocalOffersShelf(
    shelf: LocalOffersShelfDto,
    onOpen: (LocalOfferItemDto) -> Unit,
    onManage: (() -> Unit)?,
    /** Takes a piece off the shelf. */
    onRemove: (LocalOfferItemDto) -> Unit,
    /** At least half of a piece has been on screen for a second. */
    onShown: (deliveryId: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var open by rememberSaveable { mutableStateOf(true) }
    val count = shelf.items.size
    Column(
        modifier =
            modifier
                .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s4)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .testTag("localOffersShelf"),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clickable(
                        role = Role.Button,
                        onClickLabel = if (open) "Fold Local Offers away" else "Show Local Offers",
                    ) { open = !open }
                    .padding(start = 14.dp, end = Spacing.s2, top = Spacing.s3, bottom = Spacing.s3)
                    .testTag("localOffersShelf.header"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(PantopusColors.warmAmber))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "Local Offers",
                        color = PantopusColors.appText,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.semantics { heading() },
                    )
                    if (shelf.unreadCount > 0) {
                        Text(
                            text = "${shelf.unreadCount} new",
                            color = PantopusColors.warningDeep,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .background(PantopusColors.warmAmberBg)
                                    .padding(horizontal = 7.dp, vertical = 1.dp)
                                    .testTag("localOffersShelf.pill"),
                        )
                    }
                }
                Text(
                    text = "$count from ${if (count == 1) "a verified business" else "verified businesses"} nearby",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                )
            }
            if (onManage != null) {
                Row(
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .clickable(role = Role.Button, onClick = onManage)
                            .padding(horizontal = Spacing.s2, vertical = 6.dp)
                            .testTag("localOffersShelf.manage"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                ) {
                    PantopusIconImage(
                        PantopusIcon.Settings,
                        contentDescription = null,
                        size = 13.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                    Text("Manage", color = PantopusColors.appTextSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            PantopusIconImage(
                icon = if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextMuted,
                modifier = Modifier.padding(end = Spacing.s1),
            )
        }
        AnimatedVisibility(visible = open) {
            Column {
                shelf.items.forEach { item ->
                    Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
                    LocalOfferRow(
                        item,
                        onOpen = { onOpen(item) },
                        onRemove = { onRemove(item) },
                        modifier = Modifier.onScreenForASecond(item.deliveryId, onShown),
                    )
                }
            }
        }
    }
}

/** "You saved $86.40 this year", under the shelf: the way to the person's own savings. */
@Composable
fun SavedLine(
    text: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        modifier =
            modifier
                .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .clickable(role = Role.Button, onClickLabel = "Open your savings", onClick = onOpen)
                .heightIn(min = 48.dp)
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .testTag("localOffersShelf.saved"),
    ) {
        PantopusIconImage(PantopusIcon.Tag, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
        Text(
            text,
            color = PantopusColors.appText,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** Says [id] once at least half of this has been on screen for a second, with the page in front of an open app. */
@Composable
private fun Modifier.onScreenForASecond(
    id: String,
    onShown: (String) -> Unit,
): Modifier {
    var half by remember(id) { mutableStateOf(false) }
    val state by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val inFront = state.isAtLeast(Lifecycle.State.RESUMED)
    LaunchedEffect(id, half, inFront) {
        if (!half || !inFront) return@LaunchedEffect
        delay(ON_SCREEN_MS)
        onShown(id)
    }
    // The part of it inside the list and the window: a row under the bottom bar or scrolled away has none.
    return onGloballyPositioned { row -> half = row.size.height > 0 && row.boundsInWindow().height >= row.size.height / 2f }
}

private const val ON_SCREEN_MS = 1_000L

@Composable
private fun LocalOfferRow(
    item: LocalOfferItemDto,
    onOpen: () -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = modifier.fillMaxWidth()) {
        LocalOfferPiece(item, onOpen, Modifier.weight(1f))
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(48.dp)
                    .clickable(role = Role.Button, onClick = onRemove)
                    .testTag("localOffersShelf.remove.${item.deliveryId}"),
        ) {
            PantopusIconImage(
                PantopusIcon.X,
                contentDescription = "Remove the offer from ${item.business.name}",
                size = 16.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
    }
}

@Composable
private fun LocalOfferPiece(
    item: LocalOfferItemDto,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val detail = listOfNotNull(item.headline?.takeIf { it.isNotBlank() }, item.subline?.takeIf { it.isNotBlank() }).firstOrNull()
    val meta = offerMeta(item)
    Row(
        modifier =
            modifier
                .height(IntrinsicSize.Min)
                .clickable(role = Role.Button, onClick = onOpen)
                .semantics {
                    contentDescription =
                        listOfNotNull(
                            item.business.name,
                            "verified business".takeIf { item.business.verified },
                            item.offerPill,
                            detail,
                            meta,
                            "not opened yet".takeIf { item.unread },
                        ).joinToString(", ")
                }.testTag("localOffersShelf.row.${item.deliveryId}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The ticket's amber edge; faint once the piece has been opened.
        Box(
            Modifier
                .width(4.dp)
                .fillMaxHeight()
                .background(if (item.unread) PantopusColors.warmAmber else PantopusColors.warmAmberBorder),
        )
        Row(
            modifier = Modifier.weight(1f).padding(start = Spacing.s3, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BusinessMonogram(name = item.business.name, initials = item.business.initials, logoUrl = item.business.logoUrl)
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Text(
                        text = item.business.name,
                        color = PantopusColors.appText,
                        fontSize = 13.sp,
                        fontWeight = if (item.unread) FontWeight.Bold else FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (item.business.verified) VerifiedBadge(size = 13.dp)
                }
                if (detail != null) {
                    Text(detail, color = PantopusColors.appTextSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (meta.isNotBlank()) Text(meta, color = PantopusColors.appTextMuted, fontSize = 11.sp, maxLines = 1)
            }
            val pill = item.offerPill?.takeIf { it.isNotBlank() }
            val reward = item.earn?.takeIf { it.eligible && it.rewardCents > 0 }?.rewardCents
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                if (reward != null) {
                    Text(
                        text = "+${LocalOfferViewModel.centsText(reward)} read",
                        color = PantopusColors.success,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.testTag("localOffersShelf.reward.${item.deliveryId}"),
                    )
                }
                if (pill != null) ShelfPill(pill)
            }
        }
    }
}

@Composable
private fun ShelfPill(pill: String) {
    Text(
        text = pill,
        color = PantopusColors.warningDeep,
        fontSize = 12.sp,
        fontWeight = FontWeight.ExtraBold,
        maxLines = 1,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.sm))
                .background(PantopusColors.warmAmberBg)
                .padding(horizontal = Spacing.s2, vertical = 3.dp),
    )
}

/** "0.4 mi · 14d left · Saved": only what the server gave. */
private fun offerMeta(item: LocalOfferItemDto): String =
    listOfNotNull(
        item.distanceMiles?.let { String.format(Locale.US, "%.1f mi", it) },
        when {
            item.kind == "customer_note" -> "A note to you"
            item.daysLeft <= 1 -> "Last day"
            else -> "${item.daysLeft}d left"
        },
        "Clipped".takeIf { item.clipped },
    ).joinToString(" · ")

/** The business's logo, or its initials on the business tint. */
@Composable
internal fun BusinessMonogram(
    name: String,
    initials: String?,
    logoUrl: String?,
    modifier: Modifier = Modifier,
) {
    val letters =
        initials?.takeIf { it.isNotBlank() }
            ?: name.split(' ').filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1) }.uppercase(Locale.US)
    Box(
        modifier = modifier.size(36.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.business),
        contentAlignment = Alignment.Center,
    ) {
        Text(letters, color = PantopusColors.appTextInverse, fontSize = 12.sp, fontWeight = FontWeight.ExtraBold)
        if (!logoUrl.isNullOrBlank()) {
            SubcomposeAsyncImage(model = logoUrl, contentDescription = null, modifier = Modifier.size(36.dp))
        }
    }
}
