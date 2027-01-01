@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.businessmap

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businessdiscovery.BusinessLiveMomentDto
import app.pantopus.android.ui.screens.feed.reinvented.window.LocalWindowRingPlayer
import app.pantopus.android.ui.screens.moments.MomentRingsHolder
import app.pantopus.android.ui.screens.moments.components.MomentCardBackground
import app.pantopus.android.ui.screens.moments.components.momentCardGradient
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.time.Duration
import java.time.OffsetDateTime
import kotlin.math.ceil

/*
 * Waves B and C on a business's card (business map CONTRACT 11): the live Moment's row, which plays the business's ring
 * in the Moments viewer, and Follow beside the name when the row of buttons is full.
 */

/** Follow beside the name when the row of buttons is full: one tap away. */
@Composable
internal fun FollowMini(
    label: String,
    following: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .heightIn(min = Spacing.s12)
                .clickable(role = Role.Button, onClick = onClick)
                .testTag("businessMap.card.follow"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary700,
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(if (following) PantopusColors.primary50 else PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.primary600, CircleShape)
                    .padding(horizontal = Spacing.s3, vertical = 6.dp),
        )
    }
}

/** "4h left", "40m left", as the Moments viewer says it; null once it has ended. */
private fun timeLeft(expiresAt: String): String? {
    val ends = runCatching { OffsetDateTime.parse(expiresAt) }.getOrNull() ?: return null
    val minutes = ceil(Duration.between(OffsetDateTime.now(), ends).seconds / 60.0).toLong()
    if (minutes <= 0) return null
    return if (minutes > 59) "${ceil(minutes / 60.0).toLong()}h left" else "${minutes}m left"
}

/**
 * The business's live Moment (Wave B, CONTRACT 11): its picture or its text's colour, "Live · 4h left", one line, and its
 * action chip's words. A tap plays the business's ring in the Moments viewer, as a profile picture's ring does; it is
 * drawn only while that ring can be played (Moments on for the person, and the business not muted or blocked).
 */
@Composable
internal fun LiveMoment(
    moment: BusinessLiveMomentDto,
    business: PantopusBusiness,
    actions: BusinessCardActions,
) {
    val left = timeLeft(moment.expiresAt) ?: return
    val entry = MomentRingsHolder.current ?: return
    LaunchedEffect(entry, business.id) { entry.want(business.id) }
    val rings by entry.rings.collectAsStateWithLifecycle()
    val ring = rings[business.id] ?: return
    val play = LocalWindowRingPlayer.current ?: entry.play
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .padding(top = 14.dp)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClickLabel = "Watch their Moment") {
                    actions.watching()
                    play(ring)
                }.padding(10.dp)
                .semantics(mergeDescendants = true) {}
                .testTag("businessMap.card.liveMoment"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        val thumb = Modifier.size(44.dp).clip(RoundedCornerShape(10.dp))
        if (moment.kind == "text") {
            Box(thumb.momentCardGradient(MomentCardBackground.fromWire(moment.background)))
        } else {
            AsyncImage(
                model = moment.thumbnailUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = thumb.background(PantopusColors.primary50),
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Live · $left", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary700)
            moment.line?.let {
                Text(it, fontSize = 14.sp, color = PantopusColors.appText, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            moment.chip?.let {
                Text(
                    it,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.primary700,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier =
                        Modifier
                            .clip(CircleShape)
                            .background(PantopusColors.primary50)
                            .padding(horizontal = Spacing.s2, vertical = 2.dp),
                )
            }
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
    }
}
