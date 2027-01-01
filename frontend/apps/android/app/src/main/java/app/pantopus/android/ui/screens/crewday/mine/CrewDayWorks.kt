package app.pantopus.android.ui.screens.crewday.mine

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.crewday.CrewDayCompareOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationLineDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

// A street where each home answers for itself (the server's `pool`): which offers work for this one, and which it likes best. It
// is free, books nothing and can be taken back. The home confirms its visit later, on the crew's own day.

internal val CrewDayRequestDto.openDays: List<CrewDayCompareOfferDto>
    get() = if (pool == null) emptyList() else offers.filter { it.openDay != null }

/** Whether this offer still has its "Works for me" on the page, so that what is wrong with it can be said there. */
internal fun CrewDayRequestDto.asks(offerId: String?): Boolean =
    pool != null && offers.any { it.id == offerId && it.openDay == null && it.can.works }

/** What this home reserved there, until it ended. */
internal val CrewDayRequestDto.liveReservation: CrewDayReservationLineDto?
    get() = reservation?.takeIf { it.status != RESERVATION_ENDED }

/** Where the page stands once a crew opened its day. */
@Composable
internal fun OpenDayState(days: List<CrewDayCompareOfferDto>) {
    val first = days.first()
    val reserved = days.firstOrNull { it.openDay?.bookingId != null }
    if (reserved != null) {
        val which = "${reserved.crew?.name ?: "A crew"}, ${reserved.dateText}"
        CrewDayStateCard("good", "You've reserved", "$which. Your visit has its own page.")
    } else {
        CrewDayStateCard(
            "good",
            if (days.size == 1) "${first.crew?.name ?: "A crew"} opened ${first.dateText}" else "${days.size} days are open",
            "Check the work and the total, and reserve if you like.",
        )
    }
}

/** Where an offer of such a street leads. */
internal class CrewDayWays(
    val onOpenInvitation: (code: String) -> Unit,
    val onOpenVisit: (bookingId: String) -> Unit,
    /** Before a crew has said yes; without an offer: naming several days. */
    val onReserve: (offerId: String?) -> Unit,
)

/** The offers of such a street: a day that opened comes first, since only there is something to do. */
@Composable
internal fun EachAnswers(
    request: CrewDayRequestDto,
    ordering: CrewDayOfferOrdering,
    busy: String?,
    /** What went wrong with the last tap, and on which offer: said there. */
    problem: Pair<String, String>?,
    onSay: (offerId: String, body: CrewDayWorksBody) -> Unit,
    ways: CrewDayWays,
) {
    val open = request.openDays
    val reserved = request.liveReservation
    if (open.isNotEmpty()) {
        CrewDayHeading(if (open.size == 1) "A day is open" else "Days that are open")
        open.forEach { offer ->
            OfferToCompare(offer, each = true, reason = ordering.reason(offer.id)) { OpenDay(offer, ways, reserved?.takeIf { it.waits }) }
        }
    }
    val running = ordering.sorted(request.offers - open.toSet()) { it.id }.filter { it.id !in reserved?.offerIds.orEmpty() }
    if (running.isEmpty()) return
    CrewDayHeading(
        when {
            reserved != null -> "Other offers on your street"
            open.isEmpty() -> "Which days work for you?"
            else -> "Other days on your street"
        },
    )
    val reservable = if (reserved == null) running.filter { it.can.reserve } else emptyList()
    CrewDayQuiet(
        when (val visit = open.firstOrNull { it.openDay?.bookingId != null }.takeIf { reserved == null }) {
            // A home that reserved isn't told that it confirms the day itself.
            null -> if (reserved == null) request.howYesWorks() else NOT_IN_IT
            else -> "You have a visit on ${visit.dateText}. A yes here only counts if that visit falls away."
        },
    )
    if (reservable.size > 1) MatchMe { ways.onReserve(null) }
    ordering.Choices()
    OffersBeside(ordering.sorted(request.beside))
    running.forEach { offer ->
        OfferToCompare(offer, each = true, reason = ordering.reason(offer.id)) {
            WorksForMe(offer, busy, problem?.takeIf { it.first == offer.id }?.second, onSay)
            if (offer in reservable) {
                CrewDayButton(
                    "Reserve",
                    { ways.onReserve(offer.id) },
                    Modifier.testTag("crewDays.offer.reserve.${offer.id}").semantics {
                        contentDescription = "Reserve: ${offer.crew?.name ?: "this crew"}, ${offer.dateText}"
                    },
                    CrewDayButtonStyle.Secondary,
                )
            }
        }
    }
}

private const val NOT_IN_IT = "They aren't part of your reservation. A yes here books nothing."

private fun CrewDayRequestDto.howYesWorks(): String =
    listOfNotNull(
        "Say yes to as many as you like.",
        pool?.text?.takeIf(String::isNotBlank),
        "A yes books nothing, holds nothing on a card and costs nothing. When a crew opens its day, you confirm the day, the work " +
            "and the total yourself.",
    ).joinToString(" ")

@Composable
private fun MatchMe(onReserve: () -> Unit) =
    CrewDayCard(title = "Don't want to wait for one crew?") {
        CrewDayQuiet("Say which of these days are fine, and Pantopus puts you with one of them.")
        CrewDayButton("Let Pantopus match me", onReserve, Modifier.testTag("crewDays.request.matchMe"), CrewDayButtonStyle.Secondary)
    }

/** What this home reserved there, before everything else on the page. One that ended is a note that can be closed for good. */
@Composable
internal fun ReservationLine(
    reservation: CrewDayReservationLineDto,
    onOpen: () -> Unit,
) {
    if (reservation.status != RESERVATION_ENDED) {
        CrewDayStateCard("info", reservation.title, reservation.text)
        CrewDayButton("See your reservation", onOpen, Modifier.testTag("crewDays.request.reservation"))
        return
    }
    val context = LocalContext.current
    val notes = remember { context.getSharedPreferences(CLOSED_NOTES, Context.MODE_PRIVATE) }
    var closed by remember(reservation.id) { mutableStateOf(notes.getString(LAST_CLOSED, null) == reservation.id) }
    if (closed) return
    CrewDayCard(modifier = Modifier.testTag("crewDays.request.reservationEnded")) {
        Text(reservation.title, style = smallBold, color = PantopusColors.appText)
        reservation.text?.let { CrewDayQuiet(it) }
        CrewDayButton(
            "Close",
            {
                notes.edit().putString(LAST_CLOSED, reservation.id).apply()
                closed = true
            },
            style = CrewDayButtonStyle.Quiet,
        )
    }
}

/** Only the id of the last note that was closed. */
private const val CLOSED_NOTES = "crew_day_notes"
private const val LAST_CLOSED = "reservation"

@Composable
private fun OpenDay(
    offer: CrewDayCompareOfferDto,
    ways: CrewDayWays,
    /** What this home reserved and still waits for. */
    reservation: CrewDayReservationLineDto?,
) {
    val day = offer.openDay ?: return
    val visit = day.bookingId
    if (visit != null) {
        CrewDayButton("Open my visit", { ways.onOpenVisit(visit) }, Modifier.testTag("crewDay.offer.visit"))
    } else if (reservation?.checked == true) {
        CrewDayQuiet("This day is open already. A crew is checking your reservation, so to book this one you leave that first.")
    } else {
        CrewDayQuiet(
            if (reservation != null) {
                "This day is open already. If you book it, your reservation ends."
            } else {
                "You confirm the day, the work and the total there, if you like."
            },
        )
        CrewDayButton("Check and reserve", { ways.onOpenInvitation(day.code) }, Modifier.testTag("crewDay.offer.openDay"))
    }
}

/** The yes and the first choice. What the yes means stands below them, so that both stay under the finger. */
@Composable
private fun WorksForMe(
    offer: CrewDayCompareOfferDto,
    busy: String?,
    problem: String?,
    onSay: (offerId: String, body: CrewDayWorksBody) -> Unit,
) {
    val mine = offer.works?.takeIf { it.yes }
    val which = "${offer.crew?.name ?: "this crew"}, ${offer.dateText}"
    if (offer.bookingOpen == false) offer.bookingText?.let { CrewDayQuiet(it) }
    // Before the tick as after it, so that nothing moves under the finger.
    if (offer.priceForMe == null && (offer.can.works || mine != null)) CrewDayQuiet(PRIVATE_PRICE)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (offer.can.works) {
            CrewDayChoice(
                mine != null,
                { onSay(offer.id, CrewDayWorksBody(on = mine == null)) },
                "Works for me",
                Modifier.testTag("crewDay.offer.works").semantics { contentDescription = "Works for me: $which" },
                multiple = true,
                enabled = busy == null,
            )
            if (mine != null) {
                CrewDayChoice(
                    mine.first,
                    { onSay(offer.id, CrewDayWorksBody(on = true, first = !mine.first)) },
                    "My first choice",
                    Modifier.testTag("crewDay.offer.first").semantics {
                        contentDescription = "My first choice: $which. $WISH"
                    },
                    detail = WISH,
                    multiple = true,
                    enabled = busy == null,
                )
            }
        }
        CrewDayProblem(problem)
        mine?.text?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
    }
}

private const val WISH = "A wish, not a promise."
private const val PRIVATE_PRICE =
    "The crew prices homes like yours in private. Your yes counts for the crew once there is a price for you."
