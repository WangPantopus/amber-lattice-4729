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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun CreatorAudienceStrip(
    context: ChatCreatorThreadContext,
    onOpenAudienceProfile: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(start = Spacing.s3, top = 10.dp, end = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .border(1.dp, PantopusColors.business.copy(alpha = 0.18f), RoundedCornerShape(Radii.lg))
                .clickable(onClick = onOpenAudienceProfile)
                .padding(horizontal = 10.dp, vertical = Spacing.s2)
                .testTag("chatCreatorAudienceStrip"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.business),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Users,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.appTextInverse,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = context.personaName?.let { "CREATOR INBOX · ${it.uppercase()}" } ?: "CREATOR INBOX",
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.business,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            // Reach / engagement line only when the caller has real
            // analytics — there is no per-thread analytics payload.
            context.audienceSummary?.let { summary ->
                Text(
                    text = summary,
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = "Open audience profile",
            size = Radii.xl,
            strokeWidth = 2.4f,
            tint = PantopusColors.business,
        )
    }
}

@Composable
internal fun CreatorQuotaMeter(quota: ChatCreatorQuota) {
    val progress =
        if (quota.total <= 0) {
            0f
        } else {
            (quota.used.toFloat() / quota.total.toFloat()).coerceIn(0f, 1f)
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(horizontal = 14.dp, vertical = 9.dp)
                .testTag(if (quota.isMaxed) "chatCreatorQuotaMeterMaxed" else "chatCreatorQuotaMeter"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.MessageSquare,
                    contentDescription = null,
                    size = 11.dp,
                    strokeWidth = 2.5f,
                    tint = PantopusColors.business,
                )
                Text(
                    text = "Replies this week",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            Text(
                text = "${quota.used} of ${quota.total} replies this week",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = if (quota.isMaxed) PantopusColors.error else PantopusColors.appText,
            )
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(PantopusColors.appSurfaceSunken),
        ) {
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth(progress)
                        .height(4.dp)
                        .clip(RoundedCornerShape(Radii.xs))
                        .background(if (quota.isMaxed) PantopusColors.error else PantopusColors.primary600),
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            PantopusIconImage(
                icon = PantopusIcon.RefreshCw,
                contentDescription = null,
                size = 10.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.appTextMuted,
            )
            Text(
                text = quota.resetCopy,
                fontSize = 10.sp,
                color = PantopusColors.appTextMuted,
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
internal fun CreatorQuotaExhaustedPill(
    tierName: String,
    fanName: String,
    total: Int,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.warningBg)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("chatCreatorQuotaExhaustedPill"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = 12.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.warning,
        )
        Text(
            text = "You've used your $total weekly $tierName replies with $fanName",
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextStrong,
        )
    }
}

/**
 * A15.4 `.upgrade-card` — head, optional creator-authored body, perk rows,
 * and the "Not now" / "Send offer" pair. Every string comes from
 * [ChatCreatorUpgradeOffer] (real tier data); nothing is synthesised here,
 * and the whole card is omitted upstream when the offer is null.
 */
@Composable
internal fun CreatorUpgradeFanCard(
    fanName: String,
    currentTierName: String,
    offer: ChatCreatorUpgradeOffer,
    onDismiss: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.xl))
                .padding(14.dp)
                .testTag("chatCreatorUpgradeFanCard"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        CreatorUpgradeFanCardHead(fanName = fanName, currentTierName = currentTierName, offer = offer)
        offer.summary?.let { summary ->
            Text(
                text = summary,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextStrong,
            )
        }
        if (offer.perks.isNotEmpty()) {
            Column(
                modifier = Modifier.testTag("chatCreatorUpgradeFanPerks"),
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                offer.perks.forEach { perk ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.Check,
                            contentDescription = null,
                            size = 12.dp,
                            strokeWidth = 2.5f,
                            tint = PantopusColors.success,
                        )
                        Text(text = perk, fontSize = 11.5.sp, color = PantopusColors.appTextStrong)
                    }
                }
            }
        }
        CreatorUpgradeFanCardActions(canSendOffer = offer.canSendOffer, onDismiss = onDismiss)
        if (!offer.canSendOffer) {
            Text(
                text = "Sending upgrade offers isn't available yet.",
                fontSize = 10.5.sp,
                color = PantopusColors.appTextMuted,
                modifier = Modifier.testTag("chatCreatorUpgradeFanCardUnavailable"),
            )
        }
    }
}

@Composable
internal fun CreatorUpgradeFanCardHead(
    fanName: String,
    currentTierName: String,
    offer: ChatCreatorUpgradeOffer,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.warningLight),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Crown,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.warning,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = "Invite $fanName to ${offer.tierName}",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            // Price plus the fan's current tier — both known values, no
            // perk claim.
            offer.priceLabel?.let { price ->
                Text(
                    text = "$price · currently on $currentTierName",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

@Composable
internal fun CreatorUpgradeFanCardActions(
    canSendOffer: Boolean,
    onDismiss: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            modifier =
                Modifier
                    .weight(1f)
                    .height(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .clickable(onClick = onDismiss)
                    .testTag("chatCreatorUpgradeFanDismiss"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Not now",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextStrong,
            )
        }
        // Enabled only once a creator→fan upgrade-offer endpoint exists;
        // there is none on the wire today.
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .height(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(if (canSendOffer) PantopusColors.warning else PantopusColors.appTextMuted)
                    .alpha(if (canSendOffer) 1f else 0.6f)
                    .clickable(enabled = canSendOffer) {}
                    .testTag("chatCreatorUpgradeFanSend"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Send,
                contentDescription = null,
                size = 13.dp,
                strokeWidth = 2.5f,
                tint = PantopusColors.appTextInverse,
            )
            Text(
                text = "Send offer",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

/**
 * A15.4 `.lock-row` — sits under the composer while the creator's weekly
 * reply allowance for this fan is spent (iOS parity).
 */
@Composable
internal fun CreatorQuotaLockRow(
    tierName: String,
    fanName: String,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3)
                .padding(bottom = Spacing.s2)
                .testTag("chatCreatorQuotaLockRow"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = 11.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.warning,
        )
        Text(
            text = "$tierName cap reached. Upgrade $fanName or wait for the reset.",
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
internal fun CreatorTierChip(
    name: String,
    rank: Int,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(creatorTierBgColor(rank))
                .padding(horizontal = 6.dp, vertical = 2.dp)
                .testTag("chatCreatorTierChip"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        val icon =
            when {
                rank >= 4 -> PantopusIcon.Crown
                rank >= 2 -> PantopusIcon.Shield
                else -> null
            }
        if (icon != null) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 9.dp,
                strokeWidth = 2.4f,
                tint = creatorTierColor(rank),
            )
        }
        Text(
            text = name.uppercase(),
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = creatorTierColor(rank),
        )
    }
}

internal fun creatorTierColor(rank: Int): Color =
    when (rank) {
        1 -> PantopusColors.appTextSecondary
        2 -> PantopusColors.warning
        3 -> PantopusColors.appTextStrong
        4 -> PantopusColors.warning
        else -> PantopusColors.appTextSecondary
    }

internal fun creatorTierBgColor(rank: Int): Color =
    when (rank) {
        1 -> PantopusColors.appSurfaceSunken
        2 -> PantopusColors.warningBg
        3 -> PantopusColors.appSurfaceSunken
        4 -> PantopusColors.warningLight
        else -> PantopusColors.appSurfaceSunken
    }
