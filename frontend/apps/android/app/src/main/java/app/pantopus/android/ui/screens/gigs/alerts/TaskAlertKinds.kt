package app.pantopus.android.ui.screens.gigs.alerts

import app.pantopus.android.data.api.models.gigs.GigSavedSearchDto
import app.pantopus.android.ui.screens.gigs.GigsCategory
import java.util.Locale
import kotlin.math.abs

/** The kinds of work an alert offers, as the server names them, and how the app says them. Parity: iOS `TaskAlertKind`. */
internal object TaskAlertKind {
    /** In the order of the filters over the tasks. */
    val offered: List<String> = GigsCategory.filterCases.filter { it != GigsCategory.All }.map(::name)

    private fun name(kind: GigsCategory): String =
        when (kind) {
            GigsCategory.PetCare -> "Pet Care"
            GigsCategory.ChildCare -> "Child Care"
            GigsCategory.Tech -> "Tech Support"
            GigsCategory.EventHelp -> "Event Help"
            else -> kind.label
        }

    /** Null is any task. A kind saved elsewhere that isn't offered here keeps its own name. */
    fun label(name: String?): String =
        when (name) {
            null -> "Any task"
            in offered -> GigsCategory.fromBackendKey(name).label
            else -> name
        }
}

/** Every kind saved with the same area, distance and setting. */
internal data class TaskAlert(
    val searches: List<GigSavedSearchDto>,
) {
    val id: String get() = searches.joinToString(",") { it.id }

    val isOn: Boolean get() = searches.first().tells

    /** "Handyman, Gardening, and Moving" */
    val title: String
        get() {
            val names = searches.map { TaskAlertKind.label(it.category) }
            return when {
                names.size < 2 -> names.joinToString()
                names.size == 2 -> names.joinToString(" and ")
                else -> names.dropLast(1).joinToString(", ") + ", and " + names.last()
            }
        }

    /** "25 mi · Paused" */
    val line: String get() = listOfNotNull(milesLabel(searches.first().miles), "Paused".takeIf { !isOn }).joinToString(" · ")

    companion object {
        fun allIn(searches: List<GigSavedSearchDto>): List<TaskAlert> {
            val alerts = mutableListOf<List<GigSavedSearchDto>>()
            searches.filter { it.isPlain }.forEach { one ->
                val index = alerts.indexOfFirst { it.first().isWith(one) }
                if (index < 0) alerts += listOf(one) else alerts[index] = alerts[index] + one
            }
            return alerts.map { alert -> TaskAlert(alert.sortedBy(::rank)) }
        }

        /** Kinds are read in the order they are offered. */
        private fun rank(search: GigSavedSearchDto): Int {
            val kind = search.category ?: return -1
            return TaskAlertKind.offered.indexOf(kind).takeIf { it >= 0 } ?: TaskAlertKind.offered.size
        }
    }
}

internal val GigSavedSearchDto.miles: Double get() = radiusMiles ?: 0.0

internal val GigSavedSearchDto.tells: Boolean get() = notify ?: true

/** Saved by kind only. One with words, a price, a schedule or a pay type is another search and stays in Saved. */
private val GigSavedSearchDto.isPlain: Boolean
    get() {
        val narrowed = listOf(search?.ifEmpty { null }, minPrice, maxPrice, scheduleType, payType)
        return narrowed.all { it == null } && latitude != null && longitude != null
    }

internal fun GigSavedSearchDto.isNear(
    lat: Double,
    lng: Double,
): Boolean {
    val mine = latitude ?: return false
    val other = longitude ?: return false
    return abs(mine - lat) < SAME_PLACE && abs(other - lng) < SAME_PLACE
}

/** The same alert: one area, one distance, one setting. */
internal fun GigSavedSearchDto.isWith(other: GigSavedSearchDto): Boolean {
    val lat = other.latitude ?: return false
    val lng = other.longitude ?: return false
    return isNear(lat, lng) && miles == other.miles && tells == other.tells
}

/** "25 mi" */
internal fun milesLabel(miles: Double): String =
    if (miles % 1.0 == 0.0) "${miles.toInt()} mi" else String.format(Locale.US, "%.1f mi", miles)

/** About 300 feet: an area read again is the same one. */
private const val SAME_PLACE = 0.001
