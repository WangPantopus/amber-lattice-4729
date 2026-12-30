package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayCompareOfferDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayCrewLine
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle

private val CrewDayCompareOfferDto.crewName: String get() = crew?.name ?: "this crew"

/** One crew's offer, line by line in the same order as the next one's, so two can be compared; [answers] is what can be said to it. */
@Composable
internal fun OfferToCompare(
    offer: CrewDayCompareOfferDto,
    /** Each home answers for itself; else one of them chooses for the street. */
    each: Boolean = true,
    /** Off beside this home's own visit, which may cost more than the list says. */
    prices: Boolean = true,
    answers: @Composable () -> Unit,
) {
    CrewDayCard(modifier = Modifier.testTag("crewDays.offer.${offer.id}")) {
        offer.crew?.let { CrewDayCrewLine(it, onOpen = null) }
        CrewDayIconLine(PantopusIcon.CalendarDays, "${offer.dateText}, ${offer.windowText}")
        val listed = if (prices) offer.priceOptions + offer.addOns else emptyList()
        CrewDayRows(
            listed.map { CrewDayRowText(it.label, it.priceCents?.let(::crewDollars) ?: "Private quote") } +
                listOfNotNull(
                    offer.needsText?.let { CrewDayRowText("Goes ahead", it) },
                    offer.rainDate?.let { CrewDayRowText("Rain date", it.dateText) },
                    // A day that opened stays open until its booking closes.
                    offer.expiresText
                        ?.takeIf { offer.openDay == null }
                        ?.let { CrewDayRowText("Offer ends", it.removePrefix("Offer ends ")) },
                ),
            lined = true,
        )
        if (prices && offer.taxIncluded) CrewDayQuiet("Tax included.")
        CrewDayChecks(offer.included)
        if (offer.excluded.isNotEmpty()) CrewDayNamed("Not included", offer.excluded.sentences())
        offer.note?.takeIf(String::isNotBlank)?.let {
            Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        if (offer.fitsMyHome == false) {
            if (each) {
                CrewDayStateCard("neutral", "Your home is outside this day", "Its area or day doesn't fit what you said about your home.")
            } else {
                CrewDayQuiet("Your home may need its own price from this crew.")
            }
        }
        offer.recommendedText?.let {
            // Where each home answers for itself it says that the day suits others too, and nothing about the crew.
            CrewDayIconLine(PantopusIcon.ThumbsUp, if (each) "Works for other homes too" else it, style = PantopusTextStyle.small)
        }
        answers()
    }
}

/** One home chooses for its street. */
@Composable
internal fun OfferToChoose(
    offer: CrewDayCompareOfferDto,
    /** New paid visits aren't paused: only then can a crew be asked to confirm. */
    taking: Boolean,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    onChoose: () -> Unit,
) = OfferToCompare(offer, each = false) {
    offer.chooseText?.let { CrewDayQuiet(it) }
    Answers(offer, taking, busy, viewModel, onChoose)
}

@Composable
private fun Answers(
    offer: CrewDayCompareOfferDto,
    taking: Boolean,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    onChoose: () -> Unit,
) {
    val can = offer.can
    if (offer.status == "chosen") {
        CrewDayStateCard(
            "info",
            "${offer.crewName} is checking its calendar",
            "Nothing is booked yet. If they can't come, the other offers that are left stand.",
            deadline = offer.confirmByText,
        )
    }
    if (can.choose && taking) {
        CrewDayButton(
            "Ask ${offer.crewName} to confirm",
            onChoose,
            Modifier.testTag("crewDays.offer.choose.${offer.id}"),
            enabled = busy == null,
        )
    }
    if (can.recommend) {
        CrewDayChoice(
            offer.recommendedByMe,
            { viewModel.recommend(offer.id, !offer.recommendedByMe) },
            "This one works for me",
            Modifier.testTag("crewDays.offer.recommend.${offer.id}"),
            detail = "The home that asked sees that a neighbor likes it, not who.",
            multiple = true,
            enabled = busy == null,
        )
    }
    if (can.changeMind) {
        CrewDayButton(
            "Choose another crew instead",
            { viewModel.changeMind(offer.id) },
            Modifier.testTag("crewDays.offer.change.${offer.id}"),
            CrewDayButtonStyle.Secondary,
            busy = busy == "change_mind${offer.id}",
        )
    }
    if (offer.status == "expired" && !can.askAgain) CrewDayQuiet("This offer ran out.")
    if (can.askAgain) {
        CrewDayButton(
            "This ran out. Ask if they're still free",
            { viewModel.askAgain(offer.id) },
            Modifier.testTag("crewDays.offer.again.${offer.id}"),
            CrewDayButtonStyle.Secondary,
            busy = busy == "ask_again${offer.id}",
        )
    } else if (offer.askedAgain) {
        CrewDayQuiet("We asked if they're still free.")
    }
}

/** Said before the tap: it asks the crew to check its calendar, and books nobody. */
@Composable
internal fun ChooseSheet(
    offer: CrewDayCompareOfferDto,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onChoose: () -> Unit,
) {
    CrewDaySheet("Ask ${offer.crewName} to confirm?", onClose, "crewDays.chooseSheet", subhead = "${offer.dateText}, ${offer.windowText}") {
        Text(
            "${offer.crewName} checks its calendar first. If it can come, the day opens, and you check your own price and decide then.",
            style = PantopusTextStyle.body,
            color = PantopusColors.appTextStrong,
        )
        CrewDayIconLine(PantopusIcon.Ban, "This books nobody and uses no card.", style = smallBold, color = PantopusColors.appText)
        CrewDayQuiet("Offers from other crews stay until they run out.")
        CrewDayProblem(problem)
        CrewDayButton("Ask them to confirm", onChoose, Modifier.testTag("crewDays.chooseSheet.button"), busy = working)
        CrewDayButton("Not yet", onClose, style = CrewDayButtonStyle.Secondary)
    }
}
