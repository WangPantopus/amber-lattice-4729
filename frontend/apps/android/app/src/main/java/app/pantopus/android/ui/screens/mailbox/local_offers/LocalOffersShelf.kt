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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.mailoffers.LocalOfferItemDto
import app.pantopus.android.data.api.models.mailoffers.LocalOffersShelfDto
import app.pantopus.android.ui.components.VerifiedBadge
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.SubcomposeAsyncImage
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
                    LocalOfferRow(item, onOpen = { onOpen(item) })
                }
            }
        }
    }
}

@Composable
private fun LocalOfferRow(
    item: LocalOfferItemDto,
    onOpen: () -> Unit,
) {
    val detail = listOfNotNull(item.headline?.takeIf { it.isNotBlank() }, item.subline?.takeIf { it.isNotBlank() }).firstOrNull()
    val meta = offerMeta(item)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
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
            modifier = Modifier.weight(1f).padding(horizontal = Spacing.s3, vertical = 10.dp),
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
            item.daysLeft <= 0 -> "Ends today"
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
