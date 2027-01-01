package app.pantopus.android.ui.screens.businessmap

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.pulse.ReinventedPoint

/** What another screen asks the business map to open on; without one it opens where the person is. */
sealed interface BusinessMapOpening {
    /**
     * Where the page that asks looked, so the map shows what it listed: around [around], else around the home. Its [words]
     * are looked for there, and its Open now stays on.
     */
    data class Nearby(
        val words: String = "",
        val around: ReinventedPoint? = null,
        val openNow: Boolean = false,
    ) : BusinessMapOpening

    /**
     * One place's card. One that serves an area has no [point] (its address is never shown): the map opens [around] where
     * the page that asks looked, else around the home.
     */
    data class Place(
        val id: String,
        val name: String,
        val group: String? = null,
        val category: String? = null,
        val city: String? = null,
        val point: ReinventedPoint? = null,
        val around: ReinventedPoint? = null,
    ) : BusinessMapOpening

    /**
     * One place by its id, from a link to it (`/app/discover?view=map&place=`), which says no name and maybe not where it
     * is: its card reads both, and the map goes there then.
     */
    data class Link(
        val id: String,
        val point: ReinventedPoint? = null,
    ) : BusinessMapOpening

    /** As the map's route carries it ([ARGUMENTS]). */
    fun query(): String {
        val parts =
            when (this) {
                is Nearby ->
                    listOf(
                        AROUND_KEY to (around?.written() ?: HOME),
                        WORDS_KEY to words.trim(),
                        OPEN_NOW_KEY to openNow.takeIf { it }?.toString(),
                    )
                is Place ->
                    listOf(
                        PLACE_KEY to id,
                        NAME_KEY to name,
                        GROUP_KEY to group,
                        CATEGORY_KEY to category,
                        CITY_KEY to city,
                        POINT_KEY to point?.written(),
                        AROUND_KEY to around?.written(),
                    )
                is Link ->
                    listOf(
                        LINK_KEY to id,
                        POINT_KEY to point?.written(),
                    )
            }
        return parts
            .filterNot { (_, value) -> value.isNullOrBlank() }
            .joinToString("&") { (key, value) -> "$key=${Uri.encode(value)}" }
    }

    companion object {
        private const val AROUND_KEY = "around"
        private const val WORDS_KEY = "words"
        private const val OPEN_NOW_KEY = "openNow"
        private const val LINK_KEY = "link"
        private const val PLACE_KEY = "place"
        private const val NAME_KEY = "placeName"
        private const val GROUP_KEY = "placeGroup"
        private const val CATEGORY_KEY = "placeCategory"
        private const val CITY_KEY = "placeCity"
        private const val POINT_KEY = "placeAt"

        /** [AROUND_KEY] with no place of its own. */
        private const val HOME = "home"

        /** The map route's optional arguments. */
        val ARGUMENTS =
            listOf(AROUND_KEY, WORDS_KEY, OPEN_NOW_KEY, LINK_KEY, PLACE_KEY, NAME_KEY, GROUP_KEY, CATEGORY_KEY, CITY_KEY, POINT_KEY)

        internal fun from(args: SavedStateHandle): BusinessMapOpening? {
            fun arg(key: String): String? = args.get<String>(key)?.takeIf { it.isNotBlank() }
            val place = arg(PLACE_KEY)
            val link = arg(LINK_KEY)
            val around = arg(AROUND_KEY)
            return when {
                place != null ->
                    Place(
                        id = place,
                        name = arg(NAME_KEY).orEmpty(),
                        group = arg(GROUP_KEY),
                        category = arg(CATEGORY_KEY),
                        city = arg(CITY_KEY),
                        point = arg(POINT_KEY)?.asPoint(),
                        around = around?.asPoint(),
                    )
                link != null -> Link(id = link, point = arg(POINT_KEY)?.asPoint())
                around != null ->
                    Nearby(words = arg(WORDS_KEY).orEmpty(), around = around.asPoint(), openNow = arg(OPEN_NOW_KEY).toBoolean())
                else -> null
            }
        }

        private fun ReinventedPoint.written(): String = "$latitude,$longitude"

        private fun String.asPoint(): ReinventedPoint? =
            split(",").mapNotNull { it.toDoubleOrNull() }.takeIf { it.size == 2 }?.let { (latitude, longitude) ->
                ReinventedPoint(latitude, longitude)
            }
    }
}
