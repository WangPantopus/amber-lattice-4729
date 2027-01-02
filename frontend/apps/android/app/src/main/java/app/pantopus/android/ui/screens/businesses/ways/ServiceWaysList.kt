package app.pantopus.android.ui.screens.businesses.ways

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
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

/** From this text size on, what a way does goes under its button. */
private const val STACK_TEXT = 1.5f

/** A service's ways, one under the other in the server's order. */
@Composable
internal fun ServiceWaysList(
    service: String,
    ways: List<ServiceWay>,
    onPick: (ServiceWay) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        ways.forEach { way ->
            val words = listOfNotNull(way.label, service, way.detail, "Opens outside Pantopus".takeIf { way.leavesPantopus })
            ServiceWayLine(
                label = way.label,
                detail = way.detail,
                isBooking = way.isBooking,
                leavesPantopus = way.leavesPantopus,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.md))
                        .clickable(enabled = enabled, role = Role.Button, onClick = { onPick(way) })
                        .semantics { contentDescription = words.joinToString(", ") }
                        .testTag("serviceWay.${way.key}"),
                isSpoken = false,
            )
        }
    }
}

/** One way: its button's words, and what it does beside them. */
@Composable
internal fun ServiceWayLine(
    label: String,
    detail: String?,
    isBooking: Boolean,
    leavesPantopus: Boolean,
    modifier: Modifier = Modifier,
    /** False where the row around it says the words itself. */
    isSpoken: Boolean = true,
) {
    val quiet = if (isSpoken) Modifier else Modifier.clearAndSetSemantics {}
    val line = modifier.fillMaxWidth().heightIn(min = 48.dp)
    if (LocalDensity.current.fontScale >= STACK_TEXT) {
        Column(modifier = line.padding(vertical = Spacing.s1), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            WayPill(label, isBooking, leavesPantopus, quiet)
            detail?.let { WayDetail(it, quiet) }
        }
    } else {
        Row(
            modifier = line.padding(vertical = Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            WayPill(label, isBooking, leavesPantopus, quiet)
            detail?.let { WayDetail(it, quiet.weight(1f)) }
        }
    }
}

@Composable
private fun WayPill(
    label: String,
    isBooking: Boolean,
    leavesPantopus: Boolean,
    modifier: Modifier = Modifier,
) {
    val ink = if (isBooking) PantopusColors.appTextInverse else PantopusColors.business
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (isBooking) PantopusColors.business else PantopusColors.businessBg)
                .heightIn(min = 32.dp)
                .padding(horizontal = Spacing.s4),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(text = label, color = ink, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        if (leavesPantopus) PantopusIconImage(icon = PantopusIcon.ExternalLink, contentDescription = null, size = 12.dp, tint = ink)
    }
}

@Composable
private fun WayDetail(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text = text, color = PantopusColors.appTextSecondary, fontSize = 12.sp, modifier = modifier)
}
