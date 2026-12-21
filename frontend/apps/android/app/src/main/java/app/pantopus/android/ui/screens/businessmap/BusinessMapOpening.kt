package app.pantopus.android.ui.screens.businessmap

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.pulse.ReinventedPoint

/** What another screen asks the business map to open on; without one it opens where the person is. */
sealed interface BusinessMapOpening {
    /** These words, looked for where the map opens. */
    data class Words(val words: String) : BusinessMapOpening

    /** One place's card. One that serves an area has no [point] (its address is never shown): the map stays where it opens. */
    data class Place(
        val id: String,
        val name: String,
        val group: String? = null,
        val category: String? = null,
        val city: String? = null,
        val point: ReinventedPoint? = null,
    ) : BusinessMapOpening

    /** As the map's route carries it ([ARGUMENTS]); empty for a map that opens by itself. */
    fun query(): String {
        val parts =
            when (this) {
                is Words -> listOf(WORDS_KEY to words.trim())
                is Place ->
                    listOf(
                        PLACE_KEY to id,
                        NAME_KEY to name,
                        GROUP_KEY to group,
                        CATEGORY_KEY to category,
                        CITY_KEY to city,
                        POINT_KEY to point?.let { "${it.latitude},${it.longitude}" },
                    )
            }
        return parts
            .filterNot { (_, value) -> value.isNullOrBlank() }
            .joinToString("&") { (key, value) -> "$key=${Uri.encode(value)}" }
    }

    companion object {
        private const val WORDS_KEY = "words"
        private const val PLACE_KEY = "place"
        private const val NAME_KEY = "placeName"
        private const val GROUP_KEY = "placeGroup"
        private const val CATEGORY_KEY = "placeCategory"
        private const val CITY_KEY = "placeCity"
        private const val POINT_KEY = "placeAt"

        /** The map route's optional arguments. */
        val ARGUMENTS = listOf(WORDS_KEY, PLACE_KEY, NAME_KEY, GROUP_KEY, CATEGORY_KEY, CITY_KEY, POINT_KEY)

        internal fun from(args: SavedStateHandle): BusinessMapOpening? {
            fun arg(key: String): String? = args.get<String>(key)?.takeIf { it.isNotBlank() }
            val place = arg(PLACE_KEY)
            val at = arg(POINT_KEY)?.split(",")?.mapNotNull { it.toDoubleOrNull() }?.takeIf { it.size == 2 }
            return when {
                place != null ->
                    Place(
                        id = place,
                        name = arg(NAME_KEY).orEmpty(),
                        group = arg(GROUP_KEY),
                        category = arg(CATEGORY_KEY),
                        city = arg(CITY_KEY),
                        point = at?.let { (latitude, longitude) -> ReinventedPoint(latitude, longitude) },
                    )
                else -> arg(WORDS_KEY)?.let { Words(it) }
            }
        }
    }
}
