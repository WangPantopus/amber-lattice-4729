package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.crewday.CrewDayCompareOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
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

/** The offers of such a street: a day that opened comes first, since only there is something to do. */
@Composable
internal fun EachAnswers(
    request: CrewDayRequestDto,
    ordering: CrewDayOfferOrdering,
    busy: String?,
    /** What went wrong with the last tap, and on which offer: said there. */
    problem: Pair<String, String>?,
    onSay: (offerId: String, body: CrewDayWorksBody) -> Unit,
    onOpenInvitation: (code: String) -> Unit,
    onOpenVisit: (bookingId: String) -> Unit,
) {
    val open = request.openDays
    if (open.isNotEmpty()) {
        CrewDayHeading(if (open.size == 1) "A day is open" else "Days that are open")
        open.forEach { offer ->
            OfferToCompare(offer, each = true, reason = ordering.reason(offer.id)) { OpenDay(offer, onOpenInvitation, onOpenVisit) }
        }
    }
    val running = ordering.sorted(request.offers - open.toSet()) { it.id }
    if (running.isEmpty()) return
    CrewDayHeading(if (open.isEmpty()) "Which days work for you?" else "Other days on your street")
    CrewDayQuiet(
        open.firstOrNull { it.openDay?.bookingId != null }?.let { visit ->
            "You have a visit on ${visit.dateText}. A yes here only counts if that visit falls away."
        } ?: listOfNotNull(
            "Say yes to as many as you like.",
            request.pool?.text?.takeIf(String::isNotBlank),
            "A yes books nothing, holds nothing on a card and costs nothing. When a crew opens its day, you confirm the day, the work " +
                "and the total yourself.",
        ).joinToString(" "),
    )
    ordering.Choices()
    OffersBeside(ordering.sorted(request.beside))
    running.forEach { offer ->
        OfferToCompare(offer, each = true, reason = ordering.reason(offer.id)) {
            WorksForMe(offer, busy, problem?.takeIf { it.first == offer.id }?.second, onSay)
        }
    }
}

@Composable
private fun OpenDay(
    offer: CrewDayCompareOfferDto,
    onOpenInvitation: (code: String) -> Unit,
    onOpenVisit: (bookingId: String) -> Unit,
) {
    val day = offer.openDay ?: return
    val visit = day.bookingId
    if (visit != null) {
        CrewDayButton("Open my visit", { onOpenVisit(visit) }, Modifier.testTag("crewDay.offer.visit"))
    } else {
        CrewDayQuiet("You confirm the day, the work and the total there, if you like.")
        CrewDayButton("Check and reserve", { onOpenInvitation(day.code) }, Modifier.testTag("crewDay.offer.openDay"))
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
