package app.pantopus.android.ui.screens.gigs

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

internal enum class VisitCadence(val label: String) {
    Weekly("Every week"),
    Biweekly("Every 2 weeks"),
    Monthly("Every month"),
}

internal const val MAX_VISITS = 26
internal const val LAST_MONTHLY_DAY = 28
private const val MAX_MONTHS = 6L
private const val SKIP_HOURS = 24L
private const val SUGGESTED_COUNT = 12
private val visitDay = DateTimeFormatter.ofPattern("EEE, MMM d, uuuu", Locale.US)
private val visitHour = DateTimeFormatter.ofPattern("h:mm a z", Locale.US)
private val dollars = Regex("""[0-9]{1,6}(?:\.[0-9]{0,2})?""")

/** A budget typed for this preview only. A series can exceed Int.MAX_VALUE cents. */
internal fun visitBudgetCents(text: String): Long? =
    text.trim().takeIf { dollars.matches(it) }?.toBigDecimalOrNull()?.movePointRight(2)?.longValueExact()?.takeIf { it > 0 }

internal data class ProposedVisit(val start: ZonedDateTime, val end: ZonedDateTime) {
    val day: String = start.format(visitDay)
    val hours: String
        get() {
            val nextDay = if (start.toLocalDate() == end.toLocalDate()) "" else end.format(visitDay) + ", "
            return "${start.format(visitHour)} – $nextDay${end.format(visitHour)}"
        }
    private val deadline = start.minusHours(SKIP_HOURS)
    val cutoff: String = "${deadline.format(visitDay)}, ${deadline.format(visitHour)}"

    fun beforeCutoff(now: Instant): Boolean = now.isBefore(deadline.toInstant())

    fun cutoffInstant(): Instant = deadline.toInstant()
}

internal sealed interface VisitProjection {
    data class Problem(val message: String) : VisitProjection

    data class Ready(val visits: List<ProposedVisit>) : VisitProjection
}

/** Local calendar proposal only. No money, availability, booking or contact details come from a previous task. */
internal data class GigVisitDraft(
    val zone: ZoneId?,
    val minutes: Int?,
    val day: LocalDate? = null,
    val time: LocalTime? = null,
    val cadence: VisitCadence = VisitCadence.Biweekly,
    /** A null count means the user is choosing an inclusive end date. */
    val count: Int? = SUGGESTED_COUNT,
    val through: LocalDate? = null,
) {
    val lastAllowed: LocalDate? get() = day?.plusMonths(MAX_MONTHS)
    val shortMonth: Boolean get() = cadence == VisitCadence.Monthly && (day?.dayOfMonth ?: 0) > LAST_MONTHLY_DAY

    private fun dateAt(
        first: LocalDate,
        index: Long,
    ): LocalDate =
        when (cadence) {
            VisitCadence.Weekly -> first.plusWeeks(index)
            VisitCadence.Biweekly -> first.plusWeeks(index * 2)
            VisitCadence.Monthly -> first.plusMonths(index)
        }

    private fun problem(): String? =
        when {
            zone == null -> "Choose the time zone where the work would happen."
            day == null -> "Choose the first visit."
            shortMonth -> "Some months are shorter. Choose a day from the 1st to the 28th."
            time == null || minutes == null -> "Choose a start time and visit length to see the dates."
            count != null && count !in 2..MAX_VISITS -> "Choose 2 to 26 visits."
            count != null -> null
            through == null || through < day || through > day.plusMonths(MAX_MONTHS) ->
                "Choose an end date within six months of the first visit."
            through < dateAt(day, 1) -> "Include at least two visits."
            through >= dateAt(day, MAX_VISITS.toLong()) -> "That includes more than 26 visits. Choose an earlier end date."
            else -> null
        }

    fun project(): VisitProjection {
        problem()?.let { return VisitProjection.Problem(it) }
        val first = requireNotNull(day)
        val clock = requireNotNull(time)
        val at = requireNotNull(zone)
        val length = requireNotNull(minutes).toLong()
        val visits = mutableListOf<ProposedVisit>()
        for (index in 0 until (count ?: MAX_VISITS)) {
            val date = dateAt(first, index.toLong())
            if (count == null && through != null && date > through) break
            // Resolve each local start separately. atZone would silently move a gap or choose one side of a fold.
            val local = date.atTime(clock)
            val offsets = at.rules.getValidOffsets(local)
            if (offsets.size != 1) {
                val issue = if (offsets.isEmpty()) "doesn’t exist" else "occurs twice"
                return VisitProjection.Problem("On $date, $clock $issue in $at. Choose another start time or date.")
            }
            val start = ZonedDateTime.ofStrict(local, offsets.single(), at)
            visits.add(ProposedVisit(start, start.plusMinutes(length)))
        }
        return VisitProjection.Ready(visits)
    }
}
