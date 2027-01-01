package app.pantopus.android.ui.screens.discoverbusinesses

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.geo.NormalizedAddress
import app.pantopus.android.data.api.models.location.ViewingLocationDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.ViewingLocationRepository
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.screens.feed.FeedContextBarViewModel
import app.pantopus.android.ui.screens.feed.FeedLocationKind
import app.pantopus.android.ui.screens.feed.FeedLocationOption
import app.pantopus.android.ui.screens.feed.FeedLocationSwitcherSheet
import app.pantopus.android.ui.screens.place.today.hasLocationPermission
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import javax.inject.Inject

/**
 * Where "Order, book & shop" looks for a person with no home, and what that is called: "Camas, WA", or [HERE].
 * Parity: iOS `ShopArea.swift`.
 */
data class ShopArea(
    val point: ReinventedPoint,
    val name: String,
) {
    companion object {
        const val HERE = "where you are"

        /** "Camas, Camas, WA", as a picked town is kept, is "Camas, WA". */
        fun tidy(label: String): String = label.split(", ").distinct().joinToString(", ")
    }
}

/**
 * The founder's order of December 29: the area they chose, else an address they saved, else where the phone is. The server
 * says the first two, for web too. A chosen area is the account's own viewing area, the one Pulse uses and web's picker
 * writes, so it is there after a relaunch and on their other devices.
 */
class ShopAreas
    @Inject
    constructor(
        private val viewing: ViewingLocationRepository,
        private val device: LocationProvider,
    ) {
        /** Asks nobody for anything: the phone's place only while it is shared already. */
        suspend fun find(): ShopArea? {
            val known = known()
            if (known != null && !known.isOldFix()) {
                return known.asArea(if (known.type == DEVICE) ShopArea.HERE else ShopArea.tidy(known.label))
            }
            // What "Use my location" found more than a day ago comes behind where the phone is.
            return here() ?: known?.asArea("your last location")
        }

        /** Where the phone is; after a tap it is worth a longer wait. */
        suspend fun here(waitMillis: Long = SHORT_WAIT_MS): ShopArea? =
            (device.cachedCoordinate() ?: device.requestCurrent(waitMillis))
                ?.let { ShopArea(ReinventedPoint(it.latitude, it.longitude), ShopArea.HERE) }

        /** Unread, the area this phone read last. */
        private suspend fun known(): ViewingLocationDto? =
            when (val answer = viewing.resolve()) {
                is NetworkResult.Success -> answer.data.viewingLocation
                is NetworkResult.Failure -> viewing.currentCopy()?.viewingLocation
            }

        private fun ViewingLocationDto.asArea(name: String) = ShopArea(ReinventedPoint(latitude, longitude), name)

        /** Where the device was, not a place they chose: good for a day, as on the server. */
        private fun ViewingLocationDto.isOldFix(): Boolean {
            if (type != DEVICE || isPinned == true) return false
            val read = updatedAt?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } ?: return true
            return Duration.between(read, Instant.now()) > Duration.ofDays(1)
        }

        private companion object {
            const val SHORT_WAIT_MS = 3_000L
            val DEVICE = FeedLocationKind.Current.backendType
        }
    }

/** "Looking around Camas, WA · Change area". */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ShopAreaLine(
    name: String,
    onChange: () -> Unit,
    modifier: Modifier = Modifier,
) {
    FlowRow(
        modifier = modifier.fillMaxWidth().testTag("orderBookShop.area"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            buildAnnotatedString {
                append("Looking around ")
                withStyle(SpanStyle(color = PantopusColors.appText, fontWeight = FontWeight.SemiBold)) { append(name) }
            },
            color = PantopusColors.appTextSecondary,
            fontSize = 14.sp,
            modifier = Modifier.align(Alignment.CenterVertically),
        )
        Text(
            "Change area",
            color = PantopusColors.primary600,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(role = Role.Button, onClick = onChange)
                    .padding(vertical = Spacing.s3)
                    .testTag("orderBookShop.changeArea"),
        )
    }
}

/** Pulse's sheet of places with a search for a town or an address on top. [onChanged] once another area was chosen. */
@Composable
internal fun ShopAreaSheet(
    onChanged: () -> Unit,
    onClose: () -> Unit,
    picker: FeedContextBarViewModel = hiltViewModel(key = "orderBookShop.area"),
) {
    val places by picker.sheetState.collectAsStateWithLifecycle()
    val open by picker.isSheetOpen.collectAsStateWithLifecycle()
    val label by picker.locationLabel.collectAsStateWithLifecycle()
    val notice by picker.sheetNotice.collectAsStateWithLifecycle()
    val locating by picker.isLocating.collectAsStateWithLifecycle()
    // Closed by the choice itself; before it was seen open, "not open" only means not yet.
    var opened by remember { mutableStateOf(false) }
    SideEffect { picker.onChange = onChanged }
    LaunchedEffect(Unit) { picker.openSwitcher() }
    LaunchedEffect(open) {
        if (open) {
            opened = true
        } else if (opened) {
            onClose()
        }
    }
    val context = LocalContext.current
    val question =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) picker.useMyLocation() else picker.locationPermissionDenied()
        }
    FeedLocationSwitcherSheet(
        state = places,
        activeLabel = label,
        onSelect = picker::select,
        onRetry = picker::openSwitcher,
        onDismiss = {
            picker.closeSwitcher()
            onClose()
        },
        onUseMyLocation = {
            if (hasLocationPermission(context)) {
                picker.useMyLocation()
            } else {
                question.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
        },
        notice = notice,
        isLocating = locating,
        top = { AreaSearch(picker::select) },
    )
}

/** A town or an address typed by hand: for a person who doesn't share where they are and saved no place. */
@Composable
private fun AreaSearch(onSelect: (FeedLocationOption) -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    // The place picked has no point on the map.
    var nowhere by remember { mutableStateOf(false) }
    val suggestions = rememberAddressSuggestions(streetOnly = false)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PantopusTextField(
            label = "Search a city or address",
            value = text,
            onValueChange = {
                text = it
                nowhere = false
                suggestions?.onTextChanged(it)
            },
            placeholder = "Camas, WA",
            fieldTestTag = "shopArea.field",
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        if (nowhere) {
            Text("We couldn't find that place on the map. Pick another.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }
        AddressSuggestionList(suggestions, testTagPrefix = "shopArea.suggestion") { place ->
            place.asChoice()?.let(onSelect) ?: run { nowhere = true }
        }
    }
}

private fun NormalizedAddress.asChoice(): FeedLocationOption? {
    val lat = latitude ?: return null
    val lng = longitude ?: return null
    return FeedLocationOption(
        id = "searched",
        // Sent as "searched".
        kind = FeedLocationKind.SavedPlace,
        label = ShopArea.tidy(listOfNotNull(address, city, state).filter { it.isNotBlank() }.joinToString(", ")),
        subtitle = null,
        latitude = lat,
        longitude = lng,
        sourceId = null,
        city = city,
        state = state,
    )
}
