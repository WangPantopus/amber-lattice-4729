@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import app.pantopus.android.ui.components.ListKeptAboveKeyboard
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** "Pick a meet point": its name, the places it could be, and what buyers see of it. */
@Composable
internal fun MeetPointFields(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) = Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    PantopusTextField(
        label = "Meet point name",
        value = state.form.locationLabel,
        onValueChange = vm::setLocationLabel,
        placeholder = "Lincoln Park bandshell",
        fieldTestTag = "listingCompose_locationLabel",
    )
    ListKeptAboveKeyboard(rows = state.place.found) {
        Column(modifier = Modifier.fillMaxWidth()) {
            state.place.found.forEach { one ->
                TextButton(
                    onClick = { vm.place.pick(one) },
                    enabled = !state.place.finding,
                    modifier = Modifier.fillMaxWidth().testTag("listingCompose_place_${one.suggestionId}"),
                ) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Text(one.primaryText, style = PantopusTextStyle.body, color = PantopusColors.appText)
                        Text(one.secondaryText ?: one.label, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                    }
                }
            }
        }
    }
    state.place.problem?.let {
        Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        TextButton(onClick = vm.place::findAgain) { Text("Try search again") }
    }
    PlaceLine(vm.placeLine(state, ListingComposeLocationKind.MeetPoint))
}

/** What buyers see and find: under the choice, and once more before the listing goes up. */
@Composable
internal fun PlaceLine(line: String?) {
    if (line == null) return
    Text(
        line,
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("listingCompose_placeLine"),
    )
}

/** On the review after the camera the seller's home is chosen by itself: its name there and what that means; null while it isn't known. */
internal fun chosenPlace(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
): Pair<String, String>? {
    val kind = state.form.locationKind ?: ListingComposeLocationKind.SavedAddress
    val name = state.form.locationLabel.takeIf { kind == ListingComposeLocationKind.MeetPoint && it.isNotBlank() } ?: kind.label
    return vm.placeLine(state, kind)?.let { name to it }
}

@Composable
internal fun ChosenPlace(
    state: ListingComposeUiState,
    vm: ListingComposeWizardViewModel,
) {
    val (name, line) = chosenPlace(state, vm) ?: return
    Column(modifier = Modifier.testTag("listingCompose_chosenPlace"), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(name, style = PantopusTextStyle.body, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        PlaceLine(line)
    }
}
