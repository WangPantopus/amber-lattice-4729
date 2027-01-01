package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors

// A crew's side of a street where each home answers for itself: it reads how many say yes, and opens its day when it likes.

/** One home alone is never told, so "nobody" would say too much. */
private const val FEW_YET = "When several homes with a listed price say this works, you read it here."

/** Keep the primary offer first. A street can collect other dates under different request IDs. */
internal val CrewDayRequestDto.ownOffers: List<CrewDayMyOfferDto>
    get() = (listOfNotNull(myOffer) + myOffers.orEmpty()).distinctBy { it.id }

internal val CrewDayRequestDto.hasLiveOffer: Boolean
    get() = ownOffers.any { it.status == "pending" || it.status == "chosen" || it.can.confirm || it.can.withdraw || it.can.decline }

internal val CrewDayRequestDto.needsAnswer: Boolean
    get() = ownOffers.any { it.ready || it.group != null }

/** Its homes answer one by one, by either of the server's words for it. */
internal val CrewDayRequestDto.eachAnswers: Boolean
    get() = pool != null || pooled || ownOffers.any { it.pooled || it.group != null }

/** Nobody has to choose this offer. */
internal val CrewDayMyOfferDto.waitsForHomes: Boolean get() = pooled && status == "pending"

/** Enough homes said yes for what it needs. */
internal val CrewDayMyOfferDto.ready: Boolean get() = waitsForHomes && enough && canOpen

/** Where homes answer one by one an offer needs no payouts yet: they read that this crew can't be booked so far. */
internal fun CrewDayListDto.mayOffer(request: CrewDayRequestDto): Boolean {
    val early = request.eachAnswers && readiness.missing == listOf("set_up_payouts") && readiness.documentsVerified != false
    return request.canOffer && !request.hasLiveOffer && (mayOffer() || early)
}

@Composable
internal fun OfferDate(
    offer: CrewDayMyOfferDto,
    several: Boolean,
) {
    if (!several) return
    val whenOffered = listOf(offer.dateText, offer.windowText).filter(String::isNotBlank).joinToString(" · ")
    if (whenOffered.isNotBlank()) Text(whenOffered, style = smallBold, color = PantopusColors.appText)
}

@Composable
internal fun WhatHomesSay(
    offer: CrewDayMyOfferDto,
    /** Its card's title says it already. */
    saidAbove: Boolean,
    onOpen: () -> Unit,
) {
    if (!saidAbove) Text(offer.worksText ?: FEW_YET, style = smallBold, color = PantopusColors.appText)
    if (!offer.canOpen) {
        // Then it is the reason why not.
        offer.openText?.let { CrewDayQuiet(it) }
        return
    }
    // By way of its calendar, which looks once more at that day's other jobs.
    CrewDayButton(
        "Open this day",
        onOpen,
        Modifier.testTag("crewDay.street.check"),
        if (offer.enough) CrewDayButtonStyle.Primary else CrewDayButtonStyle.Secondary,
    )
}

/** Said before the yes. */
internal fun CrewDayMyOfferDto.whatOpeningDoes(): String =
    if (group != null) {
        "Check the group and your calendar before confirming."
    } else if (waitsForHomes) {
        "Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total for itself."
    } else {
        "Opening it books nobody. Each home checks its own price and decides."
    }

/** The crew's yes was heard, and only somebody on duty at Pantopus is missing: nothing went wrong. */
@Composable
internal fun DutyNotice(heard: String?) {
    if (heard == null) return
    CrewDayStateCard("info", "Pantopus looks for somebody on duty", heard, Modifier.testTag("crewDay.calendarCheck.heard"))
}

/** The crew may open its day from its calendar now. */
internal val CrewDayCalendarCheckDto.opens: Boolean
    get() {
        if (!canConfirm || clash != null || !offer.hasPermissions) return false
        val group = offer.group
        return when {
            group != null ->
                offer.status == "chosen" && group.state == "checking" && group.can.accept && !group.waitsForPantopus &&
                    !group.version.isNullOrBlank() && group.stops > 0 && (group.totalCents ?: 0) > 0
            offer.waitsForHomes -> offer.canOpen && !offer.hasTripConditions
            else -> offer.status == "chosen" && offer.can.confirm && !offer.waitsForPantopus && !offer.pooled
        }
    }

internal val CrewDayMyOfferDto.mayDecline: Boolean
    get() = can.decline && group?.can?.decline != false

@Composable
private fun TripReview(offer: CrewDayMyOfferDto) {
    val group = offer.group
    if (group != null) {
        CrewDayCard(title = group.title.ifBlank { "This group" }) {
            group.text?.let { CrewDayQuiet(it) }
            group.changedText?.let { CrewDayQuiet(it) }
            group.work.forEach { CrewDayQuiet("${it.label} · ${it.homes}") }
            group.minutesText?.let { CrewDayQuiet(it) }
            group.totalCents?.let { CrewDayQuiet("Group total · ${crewDollars(it)}") }
            val estimate = group.netText?.takeIf { group.netCents != null && it.isNotBlank() }
            CrewDayQuiet(estimate?.let { "Estimate · $it" } ?: "No estimate is available yet.")
            group.answerByText?.let { CrewDayQuiet(it) }
        }
    }
    offer.worthText?.takeIf { it.isNotEmpty() }?.let { terms ->
        CrewDayCard(title = "Your trip conditions") {
            terms.forEach { CrewDayQuiet(it) }
        }
    }
}

/** Where the offer stands, above that day's other jobs. */
@Composable
internal fun OfferState(check: CrewDayCalendarCheckDto) {
    val offer = check.offer
    TripReview(offer)
    if (offer.group != null) {
        check.text?.takeUnless { it == offer.group?.text }?.let { CrewDayQuiet(it) }
        return
    }
    if (!offer.waitsForHomes) {
        CrewDayStateCard(
            if (check.canConfirm || (offer.waitsForPantopus && check.clash == null)) "info" else "warn",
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
            Modifier.testTag("crewDay.calendarCheck.clash"),
        )
    }
}
