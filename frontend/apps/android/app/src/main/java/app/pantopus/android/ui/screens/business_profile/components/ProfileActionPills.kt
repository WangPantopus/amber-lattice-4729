@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.business_profile.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * A customer's quick buttons under the business's stats: Follow (or Following), Endorse, Pay while its counter takes
 * payments, and Website. Each shows only when it does something; with none, nothing is drawn.
 */
@Composable
fun ProfileActionPills(
    following: Boolean?,
    modifier: Modifier = Modifier,
    onFollow: (() -> Unit)? = null,
    onPay: (() -> Unit)? = null,
    onWebsite: (() -> Unit)? = null,
    /** How many of its categories the viewer's home endorses. */
    endorsed: Int = 0,
    onEndorse: (() -> Unit)? = null,
) {
    val follow = onFollow.takeIf { following != null }
    if (listOf(follow, onPay, onWebsite, onEndorse).all { it == null }) return
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .testTag("businessProfile.actions"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        follow?.let {
            val on = following == true
            ActionPill(
                label = if (on) "Following" else "Follow",
                icon = if (on) PantopusIcon.Check else PantopusIcon.Plus,
                tag = "businessProfile.follow",
                filled = on,
                onClick = it,
            )
        }
        onEndorse?.let {
            ActionPill(
                label = if (endorsed > 0) "Endorsed" else "Endorse",
                icon = PantopusIcon.ThumbsUp,
                tag = "businessProfile.endorse",
                filled = endorsed > 0,
                onClick = it,
            )
        }
        onPay?.let { ActionPill(label = "Pay", icon = PantopusIcon.CreditCard, tag = "businessProfile.pay", onClick = it) }
        onWebsite?.let { ActionPill(label = "Website", icon = PantopusIcon.Globe, tag = "businessProfile.website", onClick = it) }
    }
}

@Composable
private fun ActionPill(
    label: String,
    icon: PantopusIcon,
    tag: String,
    onClick: () -> Unit,
    filled: Boolean = false,
) {
    // The pill is drawn small, in a full touch target.
    Box(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(if (filled) PantopusColors.businessBg else PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.business.copy(alpha = 0.35f), RoundedCornerShape(Radii.pill))
                    .padding(horizontal = Spacing.s3, vertical = 7.dp)
                    .clearAndSetSemantics { },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 14.dp, tint = PantopusColors.business)
            Text(text = label, color = PantopusColors.business, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}
