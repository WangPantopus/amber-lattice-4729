@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GeoApi
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.ui.screens.feed.living.LivingFoundPlace
import app.pantopus.android.ui.screens.feed.living.LivingPlacesViewModel
import app.pantopus.android.ui.screens.feed.living.findPlaces
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.delay

/*
 * The lens finds places too (founder, 2026-11-29), as the web's (`AskTheMap.tsx`) and the iPhone's: as the words are
 * typed, up to four towns or places come first (from the phone's own place search, the one Places you follow uses), and
 * picking one takes the map there at the zoom the map opens at; the list follows the map, so it lists that place. While a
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

@EntryPoint
@InstallIn(SingletonComponent::class)
private interface ReinventedGeoEntryPoint {
    fun geoApi(): GeoApi
}

/** Whether a place is inside this box. */
internal fun ReinventedBox.holds(place: ReinventedSearchedPlace): Boolean = place.latitude in south..north && place.longitude in west..east

/** Under the open lens, once it holds words: the places found, each with a small Follow. */
@Composable
internal fun ReinventedLensPlaces(
    words: String,
    onPlace: (ReinventedSearchedPlace) -> Unit,
    places: LivingPlacesViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    var found by remember { mutableStateOf<List<LivingFoundPlace>>(emptyList()) }
    val following = remember { mutableStateMapOf<String, Boolean>() } // label: true once followed, false while saving
    var tried by remember { mutableStateOf(false) }
    val placesState by places.state.collectAsStateWithLifecycle()
    LaunchedEffect(words) {
        if (words.length < 2) {
            found = emptyList()
            return@LaunchedEffect
        }
        delay(FIND_WAIT_MS)
        found = fetchMergedPlaces(context, words)
    }
    found.forEach { place ->
        val label = if (place.line.isEmpty()) place.label else "${place.label}, ${place.line.substringBefore(",")}"
        val searched = ReinventedSearchedPlace(label, place.latitude, place.longitude, isAddress = place.isAddress)
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = 44.dp)
                        .clickable(role = Role.Button) {
                            focusManager.clearFocus()
                            onPlace(searched)
                        }.padding(horizontal = 14.dp)
                        .testTag("reinventedPulse.lens.place"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PantopusIconImage(
                    icon = if (place.isAddress) PantopusIcon.Navigation else PantopusIcon.MapPin,
                    contentDescription = null,
                    size = 16.dp,
                    tint = PantopusColors.primary600,
                )
                Text(
                    label,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (!place.isAddress) {
                FollowChip(label, following[label]) {
                    following[label] = false
                    tried = true
                    places.follow(place.label, place.latitude, place.longitude) { following[label] = true }
                }
            }
        }
    }
    // A follow that didn't go through says why (five places followed, or nothing saved); the row can be tried again.
    val error = placesState.error
    LaunchedEffect(error) { if (error != null) following.keys.filter { following[it] == false }.forEach(following::remove) }
    if (tried && error != null) {
        Text(
            error,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.error,
            modifier = Modifier.padding(horizontal = 14.dp),
        )
    }
}

/** A place row's Follow: [state] null to offer it, false while saving, true once followed. */
@Composable
private fun FollowChip(
    label: String,
    state: Boolean?,
    onFollow: () -> Unit,
) {
    val shape = RoundedCornerShape(percent = 50)
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .widthIn(min = 44.dp)
                .heightIn(min = 44.dp)
                .clickable(enabled = state == null, role = Role.Button, onClick = onFollow)
                .semantics { contentDescription = if (state == true) "Following $label" else "Follow $label" }
                .testTag("reinventedPulse.lens.follow"),
    ) {
        Text(
            if (state == true) "Following" else "Follow",
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = if (state == null) PantopusColors.primary600 else PantopusColors.appTextSecondary,
            modifier = Modifier.clip(shape).border(1.dp, PantopusColors.appBorder, shape).padding(horizontal = 10.dp, vertical = 5.dp),
        )
    }
}

/** The place searched, as a pill with ✕ (the top line, and the top of the list). */
@Composable
internal fun ReinventedPlacePill(
    place: ReinventedSearchedPlace,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
    showsPin: Boolean = true,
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
        if (showsPin) {
            PantopusIconImage(
                icon = if (place.isAddress) PantopusIcon.Navigation else PantopusIcon.MapPin,
                contentDescription = null,
                size = 13.dp,
                tint = PantopusColors.primary600,
            )
        }
        Text(
            place.name,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            // ✕ takes its room first: a long name gets shorter, never the way out.
            modifier = Modifier.weight(1f, fill = false).widthIn(max = 140.dp),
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

private const val FIND_WAIT_MS = 400L
private const val MOST_PLACES = 4

private suspend fun fetchMergedPlaces(
    context: Context,
    words: String,
): List<LivingFoundPlace> {
    val local = findPlaces(context, words)
    if (words.length < 3 || local.size >= MOST_PLACES) return local.take(MOST_PLACES)
    val geo =
        runCatching {
            EntryPointAccessors.fromApplication(context.applicationContext, ReinventedGeoEntryPoint::class.java).geoApi()
        }.getOrNull()
    val remote =
        if (geo != null) {
            val res = safeApiCall { geo.autocomplete(words) }
            (res as? NetworkResult.Success)?.data?.suggestions.orEmpty().mapNotNull { s ->
                val lat = s.latitude
                val lng = s.longitude
                if (lat == null || lng == null) {
                    null
                } else {
                    LivingFoundPlace(
                        label = s.primaryText.ifBlank { s.label },
                        line = s.secondaryText.orEmpty(),
                        latitude = lat,
                        longitude = lng,
                        isAddress = s.kind == "address",
                    )
                }
            }
        } else {
            emptyList()
        }
    return (local + remote).distinctBy { it.label.lowercase() + "|" + it.line.lowercase() }.take(MOST_PLACES)
}
