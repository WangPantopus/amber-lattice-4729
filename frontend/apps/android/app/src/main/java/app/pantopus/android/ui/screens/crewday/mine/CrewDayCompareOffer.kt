package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayCompareOfferDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayCrewLine
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.priceWords
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private val CrewDayCompareOfferDto.crewName: String get() = crew?.name ?: "this crew"

/** One home chooses for its street. */
@Composable
internal fun OfferToChoose(
    offer: CrewDayCompareOfferDto,
    /** New paid visits aren't paused: only then can a crew be asked to confirm. */
    taking: Boolean,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    reason: String?,
    onChoose: () -> Unit,
) = OfferToCompare(offer, each = false, reason = reason) {
    offer.chooseText?.let { CrewDayQuiet(it) }
    Answers(offer, taking, busy, viewModel, onChoose)
}

/** Which of the crew's listed prices is for a home like this one; null: the crew prices it in private. */
private val CrewDayCompareOfferDto.myOption: String? get() = works?.optionLabel ?: priceForMe?.label

/** The listed prices and extras. With its own visit there a home reads none: that one may cost more than the list says. */
private fun CrewDayCompareOfferDto.listed(each: Boolean): List<CrewDayRowText> {
    if (openDay?.bookingId != null) return emptyList()
    // Where the price above is that of the only listed one, its row would say it twice. A price in private or "From" keeps it.
    val one = priceOptions.singleOrNull()
    val said = one != null && (if (each) priceText != null && myOption == one.label else priceText?.startsWith("$") == true)
    val options = if (said) emptyList() else priceOptions
    return (options + addOns).map { CrewDayRowText(it.label, it.priceWords ?: "Private quote") }
}

/** Whether its day is open, and that it suits others too: about the day, never praise for the crew. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Standing(offer: CrewDayCompareOfferDto) {
    val open = offer.openDay?.let { if (it.bookingId == null) "Open for booking" else "Reserved" }
    if (open == null && offer.recommendedText == null) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        open?.let { CrewDayChip(it, "good") }
        offer.recommendedText?.let { CrewDayChip(it, "info") }
    }
}

/** What it costs this home and why, in the server's words; the same before a yes and after it, so that nothing moves. */
@Composable
private fun MyPrice(offer: CrewDayCompareOfferDto) {
    val price = offer.priceText?.takeIf { offer.openDay?.bookingId == null } ?: return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayHeading(price, Modifier.testTag("crewDay.offer.price"))
        offer.myOption?.let { CrewDayQuiet("For a home like yours: $it") }
    }
}

/**
 * One crew's offer, line by line in the same order as the next one's, so two can be compared; [answers] is what can be said to it.
 * [each]: every home of the street answers for itself.
 */
@Composable
internal fun OfferToCompare(
    offer: CrewDayCompareOfferDto,
    each: Boolean,
    /** Why it fits this home or doesn't, in the server's words. */
    reason: String? = null,
    answers: @Composable () -> Unit,
) {
    CrewDayCard(modifier = Modifier.testTag("crewDays.offer.${offer.id}")) {
        offer.crew?.let { CrewDayCrewLine(it, onOpen = null) }
        CrewDayIconLine(PantopusIcon.CalendarDays, "${offer.dateText}, ${offer.windowText}")
        Reason(reason)
        if (each) Standing(offer)
        MyPrice(offer)
        val listed = offer.listed(each)
        // Such an offer says "tax included" as well: its estimates have the tax in them.
        val taxOnTop = offer.priceOptions.any { it.taxAdded }
        CrewDayRows(
            listed +
                listOfNotNull(
                    CrewDayRowText("Tax", "Depends on your address").takeIf { taxOnTop },
                    offer.needsText?.let { CrewDayRowText("Needs", it) },
                    offer.rainDate?.let { CrewDayRowText("Rain date", it.dateText) },
                    // A day that opened stays open until its booking closes.
                    offer.expiresText
                        ?.takeIf { offer.status == "pending" && offer.openDay == null }
                        ?.let { CrewDayRowText("Offer ends", it.removePrefix("Offer ends ")) },
                ),
            lined = true,
        )
        if (offer.taxIncluded && listed.isNotEmpty() && !taxOnTop) CrewDayQuiet("Tax included.")
        CrewDayChecks(offer.included)
        if (offer.excluded.isNotEmpty()) CrewDayNamed("Not included", offer.excluded.sentences())
        offer.prepNote?.takeIf(String::isNotBlank)?.let { CrewDayNamed("Before the visit", it) }
        if (offer.outsideOnly) CrewDayQuiet("Outside only. You don't need to be home.")
        offer.note?.takeIf(String::isNotBlank)?.let {
            Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        // A reason says it in full.
        if (offer.fitsMyHome == false && reason == null) Outside(each)
        offer.recommendedText?.takeUnless { each }?.let { CrewDayIconLine(PantopusIcon.ThumbsUp, it, style = PantopusTextStyle.small) }
        answers()
    }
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
            listOfNotNull(
                "Pantopus still looks for somebody on duty that day; then the crew answers.".takeIf { offer.waitsForPantopus },
                "Nothing is booked yet. If they can't come, the other offers that are left stand.",
            ).joinToString(" "),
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

/** The same quiet line whether it fits or not: the home may still choose that offer. */
@Composable
private fun Reason(reason: String?) {
    if (reason == null) return
    CrewDayIconLine(PantopusIcon.Home, reason, Modifier.testTag("crewDay.offer.reason"), PantopusTextStyle.small)
}

/** The offer doesn't reach this home, or not in a month it chose. */
@Composable
private fun Outside(each: Boolean) {
    if (each) {
        CrewDayStateCard("neutral", "Your home is outside this day", "Its area or day doesn't fit what you said about your home.")
    } else {
        CrewDayQuiet("Your home may need its own price from this crew.")
    }
}
