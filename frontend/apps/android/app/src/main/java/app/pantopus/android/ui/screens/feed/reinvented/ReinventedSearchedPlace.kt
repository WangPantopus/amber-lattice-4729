@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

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
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/*
 * The lens finds places too (founder, 2026-11-29), as the web's (`AskTheMap.tsx`) and the iPhone's: as the words are
 * typed, towns, places and addresses come first in the suggestions, and picking one (or the keyboard's Search key on
 * words that name one) takes the map there at the zoom the map opens at; the list follows the map, so it lists that place. While a
 * place is searched the full list keeps listing it, and a pill with ✕ names it in the top line and at the top of the list.
 * ✕ flies the map back to the person's own place; My place or a new search clears it; a rest of the map with the place out
 * of view (the person panned away) drops it. A fresh open of the app starts around the person.
 */

/** A place or street address searched in the lens: its name with its region, and its point. */
data class ReinventedSearchedPlace(
    val label: String,
    val latitude: Double,
    val longitude: Double,
    val isAddress: Boolean = false,
) {
    /** The town's or street's short name alone, for the pill. */
    val name: String get() = label.substringBefore(",")
}

/** Whether a place is inside this box. */
internal fun ReinventedBox.holds(place: ReinventedSearchedPlace): Boolean = holds(ReinventedPoint(place.latitude, place.longitude))

internal fun ReinventedBox.holds(point: ReinventedPoint): Boolean = point.latitude in south..north && point.longitude in west..east

/** The place searched, as a pill with ✕ (the top line, and the top of the list). */
@Composable
internal fun ReinventedPlacePill(
    place: ReinventedSearchedPlace,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(percent = 50)
    Row(
        modifier =
            modifier
                .height(32.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(start = 10.dp)
                .testTag("reinventedPulse.place"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PantopusIconImage(
            icon = if (place.isAddress) PantopusIcon.Navigation else PantopusIcon.MapPin,
            contentDescription = null,
            size = 13.dp,
            tint = PantopusColors.primary600,
        )
        Text(
            place.name,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 140.dp),
        )
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                Modifier
                    .size(32.dp)
                    .clickable(role = Role.Button, onClick = onClear)
                    .semantics { contentDescription = "Stop showing ${place.label}" }
                    .testTag("reinventedPulse.place.clear"),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = null,
                size = 13.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.primary600,
            )
        }
    }
}

/** The place pill at the top of the list, with the list's side margin. */
@Composable
internal fun ReinventedPlaceRow(
    place: ReinventedSearchedPlace,
    onClear: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
        ReinventedPlacePill(place, onClear)
    }
}
