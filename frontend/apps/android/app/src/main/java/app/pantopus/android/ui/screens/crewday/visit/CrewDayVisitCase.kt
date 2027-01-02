package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayOfferToSettleDto
import app.pantopus.android.data.api.models.crewday.CrewDayPayDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaseFile
import app.pantopus.android.ui.screens.crewday.CrewDayComingBack
import app.pantopus.android.ui.screens.crewday.CrewDayHistory
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySettleOffer
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.LOWER_PRICE
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/**
 * The household's report: what it said, the crew's offer with a yes or a no, and how it ended. Saying nothing is never a
 * yes, and a yes to a lower price is asked twice, since it pays.
 */
@Composable
@Suppress("CyclomaticComplexMethod")
internal fun Report(
    visit: CrewDayVisitDto,
    busy: String?,
    viewModel: CrewDayVisitViewModel,
    answers: CrewDayAnswers,
    onAppeal: () -> Unit,
) {
    val report = visit.problem ?: return
    val offer = report.offer
    var accepting by rememberSaveable { mutableStateOf(false) }
    if (offer != null && offer.isOpen) {
        CrewDayCard(title = offerTitle(visit, offer), modifier = Modifier.testTag("crewDay.case.offer")) {
            CrewDaySettleOffer(offer, report.originalTotalCents)
            if (answers.yes || answers.no) {
                val accept: () -> Unit = {
                    if (offer.kind == LOWER_PRICE) accepting = true else viewModel.settle(CrewDayVisitViewModel.ACCEPT)
                }
                val decline: () -> Unit = { viewModel.settle("decline") }
                Answer(offer, busy, accept.takeIf { answers.yes }, decline.takeIf { answers.no })
            }
        }
    }
    // While the return visit is only agreed, the card at the top of the page says so already.
    report.comingBack?.takeIf { it.status != "booked" }?.let { back ->
        CrewDayComingBack(back)
        if (back.status == "reported" && (answers.yes || answers.no)) IsItRight(visit.payBeside("answer"), busy, viewModel, answers)
    }
    // Opened by Pantopus over the crew's late report: the household said nothing, and nothing is missing from it.
    val theirs = !report.isBare || report.can.withdraw || report.photos.isNotEmpty()
    CrewDayCard(title = if (theirs) "Your report" else report.kindLabel ?: "Under review") {
        if (report.can.withdraw) CrewDayQuiet("You haven't told us what's wrong yet. Add it whenever you're ready.")
        report.kindLabel?.takeIf { theirs }?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        report.note?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        CrewDayPhotos(report.photos, "Photo from your report")
        report.moneyText?.let { CrewDayQuiet(it) }
        CrewDayCaseFile(report.caseNo, report.next, report.ownerText)
        report.outcomeText?.let { CrewDayIconLine(PantopusIcon.CheckCircle, it, style = smallBold, color = PantopusColors.appText) }
        if (report.can.withdraw) {
            CrewDayButton(
                "It was a mistake. Unpause.",
                viewModel::unpause,
                Modifier.testTag("crewDay.case.unpause"),
                CrewDayButtonStyle.Quiet,
                busy = busy == CrewDayVisitViewModel.UNPAUSE,
            )
        }
        if (report.can.help) {
            CrewDayButton(
                "Ask Pantopus to step in",
                { viewModel.settle(CrewDayVisitViewModel.HELP) },
                Modifier.testTag("crewDay.case.help"),
                CrewDayButtonStyle.Quiet,
                busy = busy == CrewDayVisitViewModel.SETTLE + CrewDayVisitViewModel.HELP,
            )
        }
        if (report.can.appeal) {
            CrewDayButton("I don't agree with this", onAppeal, Modifier.testTag("crewDay.case.appeal"), CrewDayButtonStyle.Secondary)
        }
    }
    CrewDayHistory(report.history)
    if (accepting && answers.yes && offer?.isOpen == true) {
        AcceptSheet(visit, offer, busy, onClose = { accepting = false }) {
            accepting = false
            viewModel.settle(CrewDayVisitViewModel.ACCEPT, offer.pay)
        }
    }
}

/** The crew came back and says it is put right: only the household's yes closes it. */
@Composable
private fun IsItRight(
    pay: CrewDayPayDto?,
    busy: String?,
    viewModel: CrewDayVisitViewModel,
    answers: CrewDayAnswers,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PayWords(pay)
        if (answers.yes) {
            CrewDayButton(
                "It's right now",
                { viewModel.settle(CrewDayVisitViewModel.ACCEPT, pay) },
                Modifier.testTag("crewDay.case.right"),
                busy = busy == CrewDayVisitViewModel.SETTLE + CrewDayVisitViewModel.ACCEPT,
                enabled = busy == null,
            )
        }
        if (answers.no) {
            CrewDayButton(
                "Still not right",
                { viewModel.settle("decline") },
                Modifier.testTag("crewDay.case.notRight"),
                CrewDayButtonStyle.Secondary,
                busy = busy == CrewDayVisitViewModel.SETTLE + "decline",
                enabled = busy == null,
            )
        }
        if (answers.yes) CrewDayQuiet("If it's right, the case closes and the payment goes on.")
    }
}

/** The words the server wants read before a tap that pays; [tap]: whose they are. */
internal fun CrewDayVisitDto.payBeside(tap: String): CrewDayPayDto? = pay?.takeIf { it.with == tap && it.text.isNotBlank() }

private const val BANK_ASKS = " Your bank will ask you to approve it."

/** [approved]: the bank has the approval already. Only what is shown changes: a yes is compared with the server's own words. */
@Composable
internal fun PayWords(
    pay: CrewDayPayDto?,
    approved: Boolean = false,
) {
    if (pay == null) return
    val now = " This may take your payment of ${crewDollars(pay.totalCents)} now."
    val words = if (approved && pay.text.endsWith(BANK_ASKS)) pay.text.removeSuffix(BANK_ASKS) + now else pay.text
    Text(words, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
}

private fun offerTitle(
    visit: CrewDayVisitDto,
    offer: CrewDayOfferToSettleDto,
): String {
    val crew = visit.day.crew?.name ?: "The crew"
    return when (offer.kind) {
        "finish" -> "$crew offers to come back"
        LOWER_PRICE -> "$crew offers a lower price"
        else -> "$crew answered"
    }
}

@Composable
private fun Answer(
    offer: CrewDayOfferToSettleDto,
    busy: String?,
    /** Null for an answer that can't be given now. */
    onAccept: (() -> Unit)?,
    onDecline: (() -> Unit)?,
) {
    val yes =
        when (offer.kind) {
            "finish" -> "Let them come back"
            LOWER_PRICE -> "Look at ${crewDollars(offer.totalCents ?: 0)} and accept"
            else -> "That settles it"
        }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (onAccept != null) {
            CrewDayButton(
                yes,
                onAccept,
                Modifier.testTag("crewDay.case.accept"),
                busy = busy == CrewDayVisitViewModel.SETTLE + CrewDayVisitViewModel.ACCEPT,
                enabled = busy == null,
            )
        }
        if (onDecline != null) {
            CrewDayButton(
                "No, that doesn't settle it",
                onDecline,
                Modifier.testTag("crewDay.case.decline"),
                CrewDayButtonStyle.Secondary,
                busy = busy == CrewDayVisitViewModel.SETTLE + "decline",
                enabled = busy == null,
            )
        }
        CrewDayQuiet("Saying nothing keeps this open. It never counts as a yes.")
    }
}

@Composable
private fun AcceptSheet(
    visit: CrewDayVisitDto,
    offer: CrewDayOfferToSettleDto,
    busy: String?,
    onClose: () -> Unit,
    onAccept: () -> Unit,
) {
    val total = offer.totalCents ?: return
    val paid = visit.status == "paid"
    val back = crewDollars(offer.backCents ?: 0)
    val pay = offer.pay
    val (words, button) =
        when {
            pay != null -> "${pay.text} The case closes." to pay.button
            total == 0 && paid -> "Everything you paid, $back, goes back to your card, and the case closes." to "Accept and get $back back"
            total == 0 -> "The total is ${crewDollars(0)} now, and the case closes." to "Agree to ${crewDollars(0)} in all"
            paid -> "$back goes back to your card, and the case closes." to "Accept and get $back back"
            // When it is paid, only the server says: an earlier hold may still be on its way back, and its own line stands above.
            else -> "You pay ${crewDollars(total)} instead of the first total, and the case closes." to "Agree to pay ${crewDollars(total)}"
        }
    CrewDaySheet("Accept this price?", onClose, "crewDay.case.acceptSheet") {
        CrewDaySettleOffer(offer, visit.problem?.originalTotalCents)
        Text(words, style = PantopusTextStyle.body, color = PantopusColors.appTextStrong)
        CrewDayButton(button, onAccept, Modifier.testTag("crewDay.case.acceptSheet.button"), enabled = busy == null)
        CrewDayButton("Not yet", onClose, style = CrewDayButtonStyle.Secondary)
    }
}
