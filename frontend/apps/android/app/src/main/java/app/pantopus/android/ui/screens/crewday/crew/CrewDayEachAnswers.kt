package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayReadyGroupDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors

// A crew's side of a street where each home answers for itself: it reads how many say yes, and opens its day when it likes.

/** One home alone is never told, so "nobody" would say too much. */
private const val FEW_YET = "You read it here once several homes with a listed price say this works."

/** Its homes answer one by one, by either of the server's words for it. */
internal val CrewDayRequestDto.eachAnswers: Boolean get() = pool != null || pooled || myOffer?.pooled == true

/** Nobody has to choose this offer. */
internal val CrewDayMyOfferDto.waitsForHomes: Boolean get() = pooled && status == "pending"

/** Enough homes said yes for what it needs. */
internal val CrewDayMyOfferDto.ready: Boolean get() = group != null || (waitsForHomes && enough && canOpen)

/** Where homes answer one by one an offer needs no payouts yet: they read that this crew can't be booked so far. */
internal fun CrewDayListDto.mayOffer(request: CrewDayRequestDto): Boolean {
    val early = request.eachAnswers && readiness.missing == listOf("set_up_payouts") && readiness.documentsVerified != false
    return request.canOffer && (mayOffer() || early)
}

@Composable
internal fun WhatHomesSay(
    offer: CrewDayMyOfferDto,
    onOpen: () -> Unit,
) {
    Text(offer.worksText ?: FEW_YET, style = smallBold, color = PantopusColors.appText)
    offer.reservedText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
    if (offer.bookingOpen == false) offer.openText?.let { CrewDayQuiet(it) }
    if (!offer.canOpen) return
    // By way of its calendar, which looks once more at that day's other jobs.
    CrewDayButton(
        "Open this day",
        onOpen,
        Modifier.testTag("crewDays.offer.open.${offer.id}"),
        if (offer.enough) CrewDayButtonStyle.Primary else CrewDayButtonStyle.Secondary,
    )
}

/** Homes that reserved are ready for this offer: answered on its calendar's page, where all of the group stands. */
@Composable
internal fun GroupWaits(
    offer: CrewDayMyOfferDto,
    group: CrewDayReadyGroupDto,
    onOpen: () -> Unit,
) {
    Text(group.title, style = smallBold, color = PantopusColors.appText)
    (group.short?.untilText ?: group.answerByText)?.let { CrewDayQuiet(it) }
    CrewDayButton("Check your calendar", onOpen, Modifier.testTag("crewDays.offer.group.${offer.id}"))
}

/** The crew may open its day from its calendar now. */
internal val CrewDayCalendarCheckDto.opens: Boolean
    get() = canConfirm || (offer.waitsForHomes && offer.canOpen && clash == null)

/** Where the offer stands, above that day's other jobs. */
@Composable
internal fun OfferState(check: CrewDayCalendarCheckDto) {
    val offer = check.offer
    if (!offer.waitsForHomes) {
        CrewDayStateCard(
            if (check.canConfirm) "info" else "warn",
            offer.title ?: "Are you really free?",
            check.text,
            deadline = offer.confirmByText?.let { "Answer by $it" },
        )
        return
    }
    val free = check.clash == null
    CrewDayStateCard(
        if (offer.enough && free) "good" else "info",
        offer.worksText ?: "Your offer is out",
        listOfNotNull(FEW_YET.takeIf { offer.worksText == null }, offer.openText.takeIf { free }).joinToString(" "),
        deadline = offer.expiresText,
    )
    if (!free) {
        CrewDayStateCard(
            "warn",
            "You already have work then",
            "You can't open this day over it. Offer another day, or take this one back.",
        )
    }
}
