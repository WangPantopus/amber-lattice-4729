package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewDayMyStopDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopsDto
import app.pantopus.android.data.api.models.crewday.CrewDayOnDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayPhoneDto
import app.pantopus.android.data.api.models.crewday.CrewDayStopReasonDto
import java.time.Instant

private const val STOPPED = "stopped"
private const val NO_REPORT = "no"
private const val REPORTED = "done"

/**
 * What the phone keeps once it has read [list] for [businessId]. The list replaces every kept home it speaks for: one that isn't in it
 * any more goes, one whose day begins later than the list reaches stays. A home its worker had opened keeps what its page said; a stop
 * nobody opened comes with its number and codes alone, and not at all once its day is over.
 */
internal fun List<CrewDayMorningHome>.after(
    list: CrewDayMyStopsDto,
    businessId: String,
    now: Instant,
): List<CrewDayMorningHome> {
    // Without a time to go by the list says nothing about what isn't in it.
    val reach = runCatching { Instant.parse(list.completeUntil) }.getOrNull() ?: Instant.MIN
    val before = filter { it.businessId == businessId }.associateBy { it.homeId }
    val named = list.stops.map { it.id }.toSet()
    val untouched = filter { it.businessId != businessId || (it.homeId !in named && !it.beginsBefore(reach)) }
    return untouched + list.stops.mapNotNull { it.kept(before[it.id], businessId, list.contact, now) }
}

private fun CrewDayMyStopDto.kept(
    before: CrewDayMorningHome?,
    businessId: String,
    contact: CrewDayPhoneDto?,
    now: Instant,
): CrewDayMorningHome? {
    val opened = before?.opened == true
    val ends = state == STOPPED
    val times =
        CrewDayOnDayDto(
            from = from,
            until = until,
            report = !ends && report != NO_REPORT && report != REPORTED,
            stop =
                when {
                    ends -> emptyList()
                    // Its page named every reason, with the ones for later.
                    opened -> before.onDay.stop
                    else -> stop.map { CrewDayStopReasonDto(key = it, beforeStart = true) }
                },
        )
    if (!times.report && times.stop.isEmpty()) return null
    return CrewDayMorningHome(
        homeId = id,
        businessId = businessId,
        dayId = dayId,
        label = if (opened) before.label else "Stop $n",
        details = before?.details?.takeIf { opened },
        agreed = before?.agreed?.takeIf { opened }.orEmpty(),
        started = state == "started",
        onDay = times,
        manager = contact,
        skipped = state == "skipped",
        service = work.firstOrNull(),
        more = work.drop(1),
        n = n,
        opened = opened,
        goneAt = goneAt,
    ).takeUnless { it.isGone(now) }
}
