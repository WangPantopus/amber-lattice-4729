package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.data.api.models.scheduling.SuggestedTimeDto
import java.time.LocalDate

internal enum class MoveDayPhase { Loading, Unavailable, NotMine, Failed, Loaded }

/** The visit whose customer is being asked now, and how many of how many. */
internal data class Asking(
    val id: String,
    val number: Int,
    val count: Int,
)

/** The visit whose new time is being picked by hand, and the free times of its own service and person. */
internal data class PickingTime(
    val visit: DayVisitDto,
    /** The new time it has now. */
    val shown: String?,
    val loading: Boolean = true,
    val problem: String? = null,
    val slots: List<SlotDto> = emptyList(),
)

internal data class MoveDayUi(
    val phase: MoveDayPhase = MoveDayPhase.Loading,
    val day: LocalDate,
    val visits: List<DayVisitDto> = emptyList(),
    val picked: Set<String> = emptySet(),
    /** The second step: a new time for each picked visit, by visit. */
    val times: Map<String, SuggestedTimeDto>? = null,
    val finding: Boolean = false,
    val asking: Asking? = null,
    /** Why somebody wasn't asked, by visit. */
    val refused: Map<String, String> = emptyMap(),
    val problem: String? = null,
    val picking: PickingTime? = null,
) {
    val busy: Boolean get() = finding || asking != null

    val chosen: List<DayVisitDto> get() = visits.filter { it.canAsk && it.id in picked }

    /** Those with a new time: the ones who are asked. */
    val ready: List<DayVisitDto> get() = chosen.filter { times?.get(it.id)?.newStartAt != null }

    /** Not asked yet, or moved here since: what "Choose all" takes. */
    val open: List<DayVisitDto> get() = visits.filter { it.canAsk && it.asked?.state !in STANDING }

    val waiting: List<DayVisitDto> get() = visits.filter { it.asked?.state == "asked" }

    val canFind: Boolean get() = !busy && chosen.size in 1..MOST

    val canAsk: Boolean get() = !busy && ready.isNotEmpty() && ready.none { clashWith(it) != null }

    /** Back to the day, with the same visits picked. */
    fun startOver(): MoveDayUi = copy(times = null, problem = null, picking = null)

    /** Somebody else of this page who was given a time that overlaps with this one's, with the same person. */
    fun clashWith(visit: DayVisitDto): DayVisitDto? {
        val mine = span(visit) ?: return null
        return ready.firstOrNull { other ->
            val theirs = span(other)
            other.id != visit.id && other.hostUserId == visit.hostUserId && theirs != null &&
                theirs.first < mine.second && mine.first < theirs.second
        }
    }

    private fun span(visit: DayVisitDto) =
        times?.get(visit.id)?.let { time ->
            val start = VisitTime.instant(time.newStartAt)
            val end = VisitTime.instant(time.newEndAt)
            if (start == null || end == null) null else start to end
        }

    companion object {
        /** As many as one answer of the server looks at. */
        const val MOST = 30
        private val STANDING = setOf("asked", "not_told", "kept")
    }
}
