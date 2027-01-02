@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.LocationWordsDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.orders.commercePalette

private const val MAX_WORDS = 300

/** One of the two texts a location can have for itself: where to come, or where to park. */
internal enum class LocationText(
    val key: String,
    val about: String,
    val of: (LocationWordsDto) -> String?,
    val with: (LocationWordsDto, String) -> LocationWordsDto,
) {
    Come("pickup_instructions", "Where to pick up", { it.pickupInstructions }, { place, text -> place.copy(pickupInstructions = text) }),
    Park("car_side_instructions", "Where to park", { it.carSideInstructions }, { place, text -> place.copy(carSideInstructions = text) }),
}

/** By location, only the texts that differ from what is saved, and an emptied one as null. Empty: nothing changed. */
internal fun wordsChanges(
    saved: List<LocationWordsDto>,
    now: List<LocationWordsDto>,
    texts: List<LocationText>,
): Map<String, Map<String, String?>> =
    saved
        .mapNotNull { was ->
            val place = now.firstOrNull { it.locationId == was.locationId } ?: return@mapNotNull null
            val changed =
                texts
                    .filter { it.of(place).orEmpty().trim() != it.of(was).orEmpty() }
                    .associate { text -> text.key to text.of(place)?.trim()?.ifEmpty { null } }
            changed.takeIf { it.isNotEmpty() }?.let { was.locationId to it }
        }.toMap()

/**
 * Under the shop's text: what one of its locations says in its place. Only for a shop with several, and out of the way until one has something
 * to say.
 */
@Composable
internal fun LocationWords(
    text: LocationText,
    /** The shop's own, which counts where a location has none. */
    shop: String,
    places: List<LocationWordsDto>,
    canEdit: Boolean,
    onChange: (List<LocationWordsDto>) -> Unit,
) {
    if (places.isEmpty()) return
    var open by rememberSaveable(text) { mutableStateOf(places.any { !text.of(it).isNullOrBlank() }) }
    val tag = "businessOrders.settings.words.${text.name.lowercase()}"
    if (!open) {
        if (!canEdit) return
        TextButton(
            onClick = { open = true },
            modifier = Modifier.testTag("$tag.open").semantics { contentDescription = "${text.about}: say something else at one location" },
        ) {
            Text("Say something else at one location", color = commercePalette.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        }
        return
    }
    places.forEach { place ->
        PantopusTextField(
            label = "${text.about}: ${place.name ?: "a location"}",
            value = text.of(place).orEmpty(),
            onValueChange = {
                    typed ->
                onChange(places.map { if (it.locationId == place.locationId) text.with(it, typed.take(MAX_WORDS)) else it })
            },
            placeholder = if (shop.isBlank()) "Nothing yet" else "Same as above",
            enabled = canEdit,
            minLines = 2,
            fieldTestTag = "$tag.${place.locationId}",
        )
    }
    Text("Anybody filling a bag can read these.", color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp)
}
