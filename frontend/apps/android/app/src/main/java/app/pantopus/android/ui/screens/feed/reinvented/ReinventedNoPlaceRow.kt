package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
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

/*
 * Posts and Moments without a place (CONTRACT 11b; the founder, 2026-11-29): instead of the small "No place" switch in
 * the sheet's header, one row at the end of Around me's list (after the last placed item, once there is no next page)
 * and in its empty state, saying how many the reader's people have: "2 from your people, without a place ›". A tap opens
 * them in place under "Without a place", and they stay open for the visit. No row when there are none, or on a server
 * that doesn't count them. The count is the first page's `no_place_count` ("N+" past its cap).
 */

/** The row, while Around me's list has some without a place and they are not open yet ([onOpen] null once they are). */
@Composable
internal fun ReinventedNoPlaceRow(
    state: ReinventedPulseState,
    onOpen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    if (onOpen == null || state.reach != ReinventedPulseViewModel.AROUND) return
    val words = reinventedNoPlaceWords(state.noPlaceCount, state.noPlaceCountMore) ?: return
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClickLabel = "Show them", onClick = onOpen)
                .semantics { contentDescription = words }
                .padding(start = 14.dp, end = Spacing.s3, top = Spacing.s2, bottom = Spacing.s2)
                .testTag("reinventedPulse.noPlaceRow"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(words, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText, modifier = Modifier.weight(1f))
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * The row goes after the last placed item: the list has items of the reader's own area and no next page. With only the
 * "Alive elsewhere" shelf's items the empty note already draws the row, and it was drawn a second time after the shelf.
 */
internal val ReinventedPulseState.noPlaceRowAtEnd: Boolean
    get() = items.any { it.band != ReinventedPulseViewModel.ELSEWHERE_BAND } && cursor == null

/** "2 from your people, without a place", "1 from your people, …", "50+ …" past the cap; null when there are none. */
internal fun reinventedNoPlaceWords(
    count: Int,
    more: Boolean,
): String? = if (count > 0) "$count${if (more) "+" else ""} from your people, without a place" else null
