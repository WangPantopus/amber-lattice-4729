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
import app.pantopus.android.data.api.models.crewday.CrewDayCompareOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationLineDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.data.api.models.crewday.CrewDayWorksDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

// A street where each home answers for itself (the server's `pool`): which offers work for this one, and which it likes best. It
// is free, books nothing and can be taken back. The home confirms its visit later, on the crew's own day.

internal val CrewDayRequestDto.openDays: List<CrewDayCompareOfferDto>
    get() = if (pool == null) emptyList() else offers.filter { it.openDay != null }

/** What this home reserved there, until it ended. */
internal val CrewDayRequestDto.liveReservation: CrewDayReservationLineDto?
    get() = reservation?.takeIf { it.status != RESERVATION_ENDED }

/** Where the page stands once a crew opened its day; null before that, and wherever one home chooses for its street. */
@Composable
internal fun OpenDayState(days: List<CrewDayCompareOfferDto>) {
    val first = days.first()
    if (days.any { it.openDay?.bookingId != null }) {
        CrewDayStateCard("good", "You've reserved", "Your visit has its own page.")
    } else {
        CrewDayStateCard(
            "good",
            if (days.size == 1) "${first.crew?.name ?: "A crew"} opened ${first.dateText}" else "${days.size} days are open",
            "Check the work and the total, and reserve if you like.",
        )
    }
}

/** The offers of such a street: a day that opened comes first, since only there is something to do. */
@Composable
internal fun EachAnswers(
    request: CrewDayRequestDto,
    busy: String?,
    /** What went wrong with the last tap, and on which offer: said there. */
    problem: Pair<String, String>?,
    viewModel: CrewDayRequestViewModel,
    onOpenInvitation: (code: String) -> Unit,
    onOpenVisit: (bookingId: String) -> Unit,
    /** Before a crew has said yes; without an offer: naming several days. */
    onReserve: (offerId: String?) -> Unit,
) {
    val open = request.openDays
    val reserved = request.liveReservation
    val running = (request.offers - open.toSet()).filter { it.id !in reserved?.offerIds.orEmpty() }
    if (open.isNotEmpty()) {
        CrewDayHeading(if (open.size == 1) "A day is open" else "Days that are open")
        open.forEach { offer ->
            OfferToCompare(offer, prices = offer.openDay?.bookingId == null) {
                val day = offer.openDay ?: return@OfferToCompare
                val visit = day.bookingId
                CrewDayChip(if (visit == null) "Open for booking" else "Reserved", "good")
                if (visit != null) {
                    CrewDayButton("Open my visit", { onOpenVisit(visit) }, Modifier.testTag("crewDays.offer.visit.${offer.id}"))
                } else {
                    CrewDayQuiet("You confirm the day, the work and the total there, if you like.")
                    CrewDayButton("Check and reserve", { onOpenInvitation(day.code) }, Modifier.testTag("crewDays.offer.day.${offer.id}"))
                }
            }
        }
    }
    if (running.isEmpty()) return
    CrewDayHeading(
        when {
            reserved != null -> "Other offers on your street"
            open.isEmpty() -> "Which days work for you?"
            else -> "Other days on your street"
        },
    )
    // A home that reserved isn't told that it confirms the day itself.
    if (reserved != null) CrewDayQuiet("They aren't part of your reservation. A yes here books nothing.") else HowYesWorks(request)
    val reservable = if (reserved == null) running.filter { it.can.reserve } else emptyList()
    if (reservable.size > 1) {
        CrewDayCard(title = "Don't want to wait for one crew?") {
            CrewDayQuiet("Say which of these days are fine, and Pantopus puts you with one of them.")
            CrewDayButton(
                "Let Pantopus match me",
                { onReserve(null) },
                Modifier.testTag("crewDays.request.matchMe"),
                CrewDayButtonStyle.Secondary,
            )
        }
    }
    running.forEach { offer ->
        OfferToCompare(offer) {
            WorksForMe(offer, busy, problem?.takeIf { it.first == offer.id }?.second, viewModel)
            if (offer in reservable) {
                CrewDayButton(
                    "Reserve",
                    { onReserve(offer.id) },
                    Modifier.testTag("crewDays.offer.reserve.${offer.id}"),
                    CrewDayButtonStyle.Secondary,
                )
            }
        }
    }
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
private fun HowYesWorks(request: CrewDayRequestDto) =
    CrewDayQuiet(
        listOfNotNull(
            "Say yes to as many as you like.",
            request.pool?.text?.takeIf(String::isNotBlank),
            "A yes books nothing, holds nothing on a card and costs nothing. When a crew opens its day, you confirm the day, the " +
                "work and the total yourself.",
        ).joinToString(" "),
    )

@Composable
private fun WorksForMe(
    offer: CrewDayCompareOfferDto,
    busy: String?,
    problem: String?,
    viewModel: CrewDayRequestViewModel,
) {
    val mine = offer.works?.takeIf { it.yes }
    // Below the tick, which so stays under the finger.
    if (!offer.can.works) mine?.let { ItsPrice(offer, it) }
    if (offer.bookingOpen == false) offer.bookingText?.let { CrewDayQuiet(it) }
    if (!offer.can.works) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayChoice(
            mine != null,
            { viewModel.sayWorks(offer.id, CrewDayWorksBody(on = mine == null)) },
            "Works for me",
            Modifier.testTag("crewDays.offer.works.${offer.id}"),
            multiple = true,
            enabled = busy == null,
        )
        if (mine != null) {
            CrewDayChoice(
                mine.first,
                { viewModel.sayWorks(offer.id, CrewDayWorksBody(first = !mine.first)) },
                "My first choice",
                Modifier.testTag("crewDays.offer.first.${offer.id}"),
                detail = "A wish, not a promise.",
                multiple = true,
                enabled = busy == null,
            )
            ItsPrice(offer, mine)
        }
        CrewDayProblem(problem)
    }
}

@Composable
private fun ItsPrice(
    offer: CrewDayCompareOfferDto,
    mine: CrewDayWorksDto,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        // With one price it stands above already.
        if (offer.priceOptions.size != 1 || offer.priceOptions.first().priceCents != mine.priceCents) {
            CrewDayHeading(mine.priceCents?.let(::crewDollars) ?: "Private quote")
            mine.optionLabel?.let { CrewDayQuiet("For a home like yours: $it") }
        }
        val later = "It counts for the crew once there is a price for you.".takeIf { mine.priceState == "asked" }
        val said = listOfNotNull(mine.text, later).joinToString(" ")
        if (said.isNotEmpty()) Text(said, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
    }
}
