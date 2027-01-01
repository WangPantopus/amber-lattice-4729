@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.listings.PlacePoint
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/*
 * "Show about where it is on the map": the seller's own choice, off until they turn it on. The phone sends the place as it is, and
 * the server gives everybody else a point near it, or none. A phone never blurs one, and a private match never has a pin.
 */

/** Everybody else gets a point near it. */
private const val ABOUT_WHERE = "approx_area"

/** They get no point; a search nearby still finds it. */
private const val NOBODY_IS_SHOWN = "neighborhood_only"

/** Shown to nobody, as the server knows it. */
private val UNSHOWN = setOf(NOBODY_IS_SHOWN, "none")

/** There is a point to show about: the chosen place's, or the one the listing went up with. */
internal val ListingComposeUiState.canShowArea: Boolean
    get() = !isPrivate && (placePoint != null || form.showedArea != null && !form.placeChanged)

/** Sent with a new place; without a point there is nothing to say. */
internal fun ListingComposeFormState.precisionOf(point: PlacePoint?): String? =
    (if (showsArea) ABOUT_WHERE else NOBODY_IS_SHOWN).takeIf { point != null }

/** An edit says it with another place, or where the choice itself is another one. The place doesn't go along then. */
internal fun ListingComposeFormState.changedPrecision(point: PlacePoint?): String? =
    when {
        placeChanged -> precisionOf(point)
        showedArea == null || showedArea == showsArea -> null
        else -> if (showsArea) ABOUT_WHERE else NOBODY_IS_SHOWN
    }

/** Whether buyers see about where a listing is; null: it went up without a point. */
internal val ListingDto.showsArea: Boolean?
    get() = locationPrecision?.takeIf { PlacePoint.of(latitude, longitude) != null }?.let { it !in UNSHOWN }

@Composable
internal fun ShowAreaRow(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    if (!state.canShowArea) return
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .toggleable(state.form.showsArea, role = Role.Switch, onValueChange = vm.place::showArea)
                .heightIn(min = 48.dp)
                .padding(Spacing.s3)
                .testTag("listingCompose_showArea"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "Show about where it is on the map",
                style = PantopusTextStyle.body,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            Text(state.areaWords, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        TogglePill(isOn = state.form.showsArea)
    }
}

/** An edited listing's own place may be neither: it can have gone up on the website, from wherever they were. */
private val ListingComposeUiState.areaWords: String
    get() =
        when (form.locationKind.takeIf { form.showedArea == null || form.placeChanged }) {
            ListingComposeLocationKind.SavedAddress -> "Buyers see a pin near your home, not at it. Never your address."
            ListingComposeLocationKind.MeetPoint -> "Buyers see a pin near the meet point, not at it."
            null -> "Buyers see a pin near it, not at it."
        }
