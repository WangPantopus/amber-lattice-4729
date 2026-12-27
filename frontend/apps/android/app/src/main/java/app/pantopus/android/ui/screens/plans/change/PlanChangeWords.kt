package app.pantopus.android.ui.screens.plans.change

import app.pantopus.android.data.api.models.plans.PlanDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.plans.isOnline
import java.time.Duration
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs

private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val WEEKDAY = DateTimeFormatter.ofPattern("EEEE", Locale.US)
private val DATE = DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.US)
private const val DAYS_IN_A_WEEK = 7
private const val AS_IT_WAS = "Keep it as it was"

/** The day by its name; from a week's distance on with its date, so two Saturdays are told apart. */
private fun dayOf(
    was: LocalDateTime,
    start: LocalDateTime,
): String {
    val apart = abs(ChronoUnit.DAYS.between(was.toLocalDate(), start.toLocalDate()))
    return was.format(if (apart < DAYS_IN_A_WEEK) WEEKDAY else DATE)
}

/** "Was 9:00 AM" when only the hour moved, "Was Saturday at 9:00 AM" when the day did; null while the start stays. */
internal val PlanChangeUi.wasWords: String?
    get() {
        val was = originalStart ?: return null
        val now = start ?: return null
        return when {
            was == now -> null
            was.toLocalDate() == now.toLocalDate() -> "Was ${was.format(CLOCK)}"
            else -> "Was ${dayOf(was, now)} at ${was.format(CLOCK)}"
        }
    }

/** The place the plan has now, by name. */
internal val PlanChangeUi.placeNow: String?
    get() = if (plan?.isOnline == true) null else (plan?.place?.name ?: plan?.area?.label)?.takeIf { it.isNotBlank() }

private val PlanChangeUi.movesPlace: Boolean get() = newPlace != null || locationMoved

/** The second button names what it keeps: the hour, the day or the place that would change. More than one: all of it. */
internal val PlanChangeUi.keepWords: String?
    get() {
        val was = originalStart ?: return null
        val now = start ?: return null
        val clock = "Keep ${was.format(CLOCK)}"
        val sameLength = originalEnd == null || end == null || Duration.between(was, originalEnd) == Duration.between(now, end)
        return when {
            !changed -> clock
            changesBesides || (timesMoved && movesPlace) -> AS_IT_WAS
            movesPlace -> placeNow?.let { "Keep $it" } ?: AS_IT_WAS
            !sameLength -> AS_IT_WAS
            was.toLocalDate() == now.toLocalDate() -> clock
            was.toLocalTime() == now.toLocalTime() -> "Keep ${dayOf(was, now)}"
            else -> AS_IT_WAS
        }
    }

/** Something other than when it starts and where it meets. */
private val PlanChangeUi.changesBesides: Boolean
    get() =
        listOf(
            onlineChanged,
            repeatChanged,
            dealChanged,
            money.changed,
            room.changed,
            times.changed,
            chipIn.changed,
            gift.changed,
        ).any { it }

/** The hour is all that can be changed here: a plan at home, whose place stays. */
internal val PlanChangeUi.pageTitle: String
    get() {
        val more = canChangePlace || canChangeLocation || room.shows
        return if (more || plan == null) "Change the plan" else "Change the time"
    }

/** A clear no. Anything else may have arrived, and only its answer was lost. */
internal val NetworkError.isRefusal: Boolean get() = (code ?: 0) in REFUSALS && code != TIMED_OUT

private const val TIMED_OUT = 408
private val REFUSALS = 400..499

/**
 * Whether everything this was about to save is in [now], the plan as it was read again. A part with its own form only has
 * to be another one than before: nobody but its host changes it.
 */
internal fun PlanChangeUi.isSavedIn(
    now: PlanDto,
    /** The same screen, as it would open on [now]. */
    fresh: PlanChangeUi,
): Boolean {
    val before = plan ?: return false
    val place = !(movesPlace || onlineChanged) || now.place != before.place || now.isOnline != before.isOnline
    return listOf(
        !timesMoved || (fresh.originalStart == start && fresh.originalEnd == end),
        place,
        !repeatChanged || now.repeat != before.repeat,
        !dealChanged || now.deal != before.deal,
        !money.changed || now.price != before.price || now.payHere != before.payHere,
        !room.changed || now.spots != before.spots || now.kidsWelcome != before.kidsWelcome,
        !times.changed || now.dates?.options != before.dates?.options,
        !chipIn.changed || now.chipIn != before.chipIn,
        !gift.changed || now.gift != before.gift,
    ).all { it }
}
