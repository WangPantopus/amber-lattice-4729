package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayDatesDto
import app.pantopus.android.data.api.models.crewday.CrewDayTermsDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayAppealSheet
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayCredit
import app.pantopus.android.ui.screens.crewday.CrewDayDetailsFoot
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDetailsForm
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayPackageCard
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayTimeline
import app.pantopus.android.ui.screens.crewday.CrewDayWhoSees
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

@Composable
@Suppress("CyclomaticComplexMethod")
internal fun CrewDayVisitSheets(
    sheet: CrewDayVisitSheet?,
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    onNoDate: () -> Unit,
    onOtherDays: () -> Unit,
    onClose: () -> Unit,
) {
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val quote = visit.quote
    val proposal = visit.proposal
    when (sheet) {
        null -> Unit
        CrewDayVisitSheet.Reserve ->
            if (quote != null) {
                if (visit.revised) {
                    key(visit.address, visit.pack, quote) { ReserveSheet(visit, quote, viewModel, busy, problem, onClose) }
                } else {
                    ReserveSheet(visit, quote, viewModel, busy, problem, onClose)
                }
            }
        CrewDayVisitSheet.Card -> CardSheet(visit, viewModel, busy, problem, onClose)
        CrewDayVisitSheet.Details -> DetailsSheet(visit, viewModel, busy, problem, onClose)
        CrewDayVisitSheet.Access -> AccessSheet(visit, viewModel, busy, problem, onClose)
        CrewDayVisitSheet.Dates -> {
            if (proposal != null) DatesSheet(visit, proposal, viewModel, busy, problem, DatesWays(onNoDate, onOtherDays), onClose)
        }
        CrewDayVisitSheet.NoDate -> if (proposal != null) LeaveSheet(visit, viewModel, busy, problem, onClose, fromDates = true)
        CrewDayVisitSheet.Report -> ReportSheet(visit, viewModel, busy, problem, onClose)
        CrewDayVisitSheet.Appeal -> CrewDayAppealSheet(busy == CrewDayVisitViewModel.APPEAL, problem, onClose, viewModel::appeal)
        CrewDayVisitSheet.HomeSave -> HomeSaveSheet(viewModel, busy == CrewDayVisitViewModel.HOME_SAVE, problem, onClose)
        CrewDayVisitSheet.Leave -> LeaveSheet(visit, viewModel, busy, problem, onClose)
        CrewDayVisitSheet.AskPhoto -> visit.photoAsk()?.let { AskPhotoSheet(visit, it, viewModel, busy, problem, onClose) }
        CrewDayVisitSheet.AskDate -> visit.canAskDate?.let { AskDateSheet(visit, it, viewModel, busy, problem, onClose) }
    }
}

/** Everything reserving means, together, before the card: who, where, when, what, the total, paying and cancelling. */
@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
private fun ReserveSheet(
    visit: CrewDayVisitDto,
    quote: CrewDayTermsDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val day = visit.day
    // What was ticked, not that something was: another price, or other words for the hold, is agreed to again.
    val today = visit.walkUp?.takeIf { it.state == "price" }
    val consentText = today?.consentText ?: quote.consentText
    val terms = "${quote.no}|${quote.totalCents}|$consentText" + quote.packageRevision?.let { "|$it" }.orEmpty()
    var agreedTo by rememberSaveable { mutableStateOf<String?>(null) }
    var askedFor by rememberSaveable { mutableStateOf<String?>(null) }
    var mayArrange by rememberSaveable { mutableStateOf(false) }
    val agreed = agreedTo == terms
    val asked = askedFor == terms
    val missing =
        when {
            quote.permissionText != null && !mayArrange -> "Tick that you may arrange this work."
            consentText != null && !agreed -> "Tick the box to agree to the hold and the charge."
            else -> null
        }
    val sum = crewDollars(quote.totalCents)
    val button = if (today != null) "Hold $sum and book" else "Reserve for $sum"
    CrewDaySheet(
        if (today != null) "Hold today's visit" else "Review and reserve",
        onClose,
        "crewDay.reserve",
        foot = {
            if (today != null) TodayHold(today) else quote.payText?.let { CrewDayQuiet(it, Modifier.fillMaxWidth(), TextAlign.Center) }
            CrewDayProblem(missing.takeIf { asked } ?: problem)
            CrewDayButton(
                button,
                {
                    if (missing == null) {
                        viewModel.useCard(
                            visit,
                            button,
                            mayArrange.takeIf { quote.permissionText != null },
                        )
                    } else {
                        askedFor = terms
                    }
                },
                Modifier.testTag("crewDay.reserve.button"),
                busy = busy == CrewDayVisitViewModel.CARD,
            )
        },
    ) {
        CrewDayCard {
            ExactTotal(visit)
            CrewDayRows(
                listOfNotNull(
                    day.crew?.let { CrewDayRowText("Crew", it.name) },
                    visitAddress(visit)?.let { CrewDayRowText("Home", it) },
                    CrewDayRowText("Arrives", today?.arrivesText ?: visit.visit.text),
                    today?.doneByText?.let { CrewDayRowText("Done by", it) },
                ) + priceRows(quote),
                lined = true,
            )
            TaxInside(quote)
            CrewDayCredit(visit.credit)
        }
        CrewDayPackageCard(visit.pack)
        quote.scope?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        CrewDayChecks(day.included)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (day.excluded.isNotEmpty()) CrewDayNamed("Extra", day.excluded.sentences())
            day.prepNote?.takeIf(String::isNotBlank)?.let { CrewDayNamed("Before the visit", it) }
            quote.cancelText?.let { CrewDayNamed("Canceling", it) }
            day.rainDate?.takeIf { today == null }?.let {
                CrewDayNamed("Rain", it.text ?: "${it.dateText}, ${it.windowText}. It moves only if you agree.")
            }
            quote.ifShortText?.let { CrewDayNamed("If it falls short", it) }
        }
        CrewDayTimeline("When your card is used", quote.cardSteps)
        if (!quote.whoSees.isNullOrEmpty()) CrewDayCard(title = "Who sees your address") { CrewDayWhoSees(quote.whoSees) }
        quote.permissionText?.let { words ->
            CrewDayChoice(
                checked = mayArrange,
                onPick = { mayArrange = !mayArrange },
                title = words,
                multiple = true,
                titleStyle = PantopusTextStyle.small,
                modifier = Modifier.testTag("crewDay.permission"),
            )
        }
        consentText?.let { consent ->
            CrewDayChoice(
                checked = agreed,
                onPick = { agreedTo = terms.takeUnless { agreed } },
                title = consent,
                multiple = true,
                titleStyle = PantopusTextStyle.small,
                modifier = Modifier.testTag("crewDay.consent"),
            )
        }
    }
}

/** Another card, for a hold or a charge that failed, or for a bigger total. */
@Composable
private fun CardSheet(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val read by viewModel.cardTerms.read.collectAsStateWithLifecycle()
    read?.let { return CardYesSheet(visit, it, viewModel, busy == CrewDayVisitViewModel.CARD, problem, onClose) }
    val total = (visit.pay?.totalCents ?: visit.agreement?.knownTotalCents ?: visit.walkUp?.totalCents)?.let(::crewDollars).orEmpty()
    val owed = visit.status == "payment_failed"
    val button = if (owed) "Pay $total" else "Use this card"
    CrewDaySheet(title = visit.cardTitle(owed), onDismiss = onClose, tag = "crewDay.card", subhead = visit.agreement?.cardChangeText) {
        CrewDayProblem(problem)
        CrewDayButton(
            if (owed) button else "Add a card",
            { viewModel.useCard(null, button) },
            Modifier.testTag("crewDay.card.button"),
            busy = busy == CrewDayVisitViewModel.CARD,
        )
    }
}

private fun CrewDayVisitDto.cardTitle(owed: Boolean): String =
    when {
        owed -> "Pay with another card"
        extra != null -> "Use another card"
        // As on the button that opened it: "Confirm my card", when the same one is fine.
        else -> actions.firstOrNull { it.key == "fix_card" }?.label?.takeIf(String::isNotBlank) ?: "Update your card"
    }

/**
 * The same where the visit says what a tap agrees to: the card first, then a tap of its own with the terms right beside it. Only that one
 * asks the bank. [read] stays as it was opened, its button too.
 */
@Composable
private fun CardYesSheet(
    visit: CrewDayVisitDto,
    read: CrewDayCardRead,
    viewModel: CrewDayVisitViewModel,
    asking: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val waits by viewModel.cardTerms.waits.collectAsStateWithLifecycle()
    val chosen by viewModel.cardTerms.chosen.collectAsStateWithLifecycle()
    CrewDaySheet(
        title = visit.cardTitle(read.pays),
        onDismiss = onClose,
        tag = "crewDay.card",
        foot = {
            // Nothing here may ask for another try while nobody knows how this one ended.
            CrewDayProblem(problem)
            if (waits) {
                CrewDayButton("Check again", viewModel::checkAgain, Modifier.testTag("crewDay.card.again"), CrewDayButtonStyle.Secondary)
            } else {
                CardYesText(read.terms.text)
                if (chosen == null) {
                    CrewDayButton("Add a card", viewModel::takeCard, Modifier.testTag("crewDay.card.button"), busy = asking)
                } else {
                    CrewDayButton(
                        if (read.pays) "Pay ${crewDollars(read.terms.totalCents)}" else "Use this card",
                        { viewModel.sayYes(read.terms) },
                        Modifier.testTag("crewDay.card.yes"),
                        busy = asking,
                    )
                }
            }
        },
    ) {
        if (chosen != null && !waits) {
            CrewDayIconLine(
                PantopusIcon.CreditCard,
                "Your new card is ready. It's saved for this visit only.",
                Modifier.testTag("crewDay.card.saved"),
            )
            CrewDayButton(
                "Choose another card",
                viewModel::takeCard,
                Modifier.testTag("crewDay.card.different"),
                CrewDayButtonStyle.Quiet,
                enabled = !asking,
            )
        } else if (!waits) {
            CrewDayQuiet("This card isn't used until you say yes in the next step.")
        }
    }
}

/** What the button under it agrees to, read out again when it changes. */
@Composable
private fun CardYesText(text: String) =
    Text(
        text,
        style = PantopusTextStyle.small.copy(fontWeight = FontWeight.Medium),
        color = PantopusColors.appText,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("crewDay.card.terms"),
    )

@Composable
private fun DetailsSheet(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val details by viewModel.details.ui.collectAsStateWithLifecycle()
    CrewDaySheet(
        if (visit.request != null) "Change my details" else "Check my price",
        onClose,
        "crewDay.details",
        foot = {
            CrewDayProblem(problem)
            CrewDayDetailsFoot(details, visit.day.priceOptions) {
                CrewDayButton(
                    "Continue",
                    viewModel::sendDetails,
                    it.testTag("crewDay.details.send"),
                    busy = busy == CrewDayVisitViewModel.DETAILS,
                )
            }
        },
    ) {
        CrewDayHomeDetailsForm(viewModel.details, details, visit.day.priceOptions, visit.day.addOns, enabled = busy == null)
    }
}

@Composable
private fun AccessSheet(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val saved = visit.access?.note.orEmpty()
    var note by rememberSaveable { mutableStateOf(saved) }
    CrewDaySheet("Access instructions", onClose, "crewDay.access") {
        CrewDayField(
            label = "Gate, pets, parking",
            value = note,
            onValue = { note = it },
            placeholder = "The side gate will be unlocked.",
            hint =
                "Only the people on the route see this, from the evening before. It's deleted when the work is done."
                    .takeIf { visit.whoSees.isNullOrEmpty() },
            lines = 3,
            enabled = busy == null,
            testTag = "crewDay.access.note",
        )
        CrewDayWhoSees(visit.whoSees?.filter { it.key == "access" || it.key == "after" })
        CrewDayProblem(problem)
        CrewDayButton(
            if (note.isNotBlank() || saved.isBlank()) "Save instructions" else "Remove instructions",
            { viewModel.setAccess(note) },
            Modifier.testTag("crewDay.access.save"),
            busy = busy == CrewDayVisitViewModel.ACCESS,
            enabled = note.isNotBlank() || saved.isNotBlank(),
        )
    }
}

/** Neither of the crew's dates: to cancel, or to another of its days. */
private class DatesWays(
    val onNoDate: () -> Unit,
    val onOtherDays: () -> Unit,
)

@Composable
private fun DatesSheet(
    visit: CrewDayVisitDto,
    proposal: CrewDayDatesDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    ways: DatesWays,
    onClose: () -> Unit,
) {
    var picked by rememberSaveable(proposal.id) { mutableStateOf(proposal.dates.firstOrNull()?.date.orEmpty()) }
    val price = visit.agreement?.knownTotalCents?.let { "Same ${crewDollars(it)}. " }.orEmpty()
    val terms = visit.yes?.newDate?.get(picked)?.takeIf { it.isWhole }
    val old by viewModel.termsOld.collectAsStateWithLifecycle()
    val checking by viewModel.checking.collectAsStateWithLifecycle()
    val note by viewModel.payNote.collectAsStateWithLifecycle()
    CrewDaySheet("Pick a date", onClose, "crewDay.dates", subhead = price + "Answer by ${proposal.deadlineText.orEmpty()}.") {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            proposal.dates.forEach { date ->
                CrewDayChoice(picked == date.date, { picked = date.date }, date.dateText, detail = date.windowText)
            }
        }
        CrewDayProblem(problem)
        if (old || note != null) {
            TermsAgain(checking, viewModel::checkAgain)
        } else {
            (terms?.text ?: proposal.cardText)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            CrewDayButton(
                "Book this date",
                { viewModel.pickDate(picked, terms) },
                Modifier.testTag("crewDay.dates.book"),
                busy = busy == CrewDayVisitViewModel.DATES,
                enabled = picked.isNotEmpty(),
            )
        }
        if (visit.otherDays.isNotEmpty()) {
            CrewDayButton("See ${visit.day.crew?.name ?: "this crew"}'s other days", ways.onOtherDays, style = CrewDayButtonStyle.Quiet)
        }
        CrewDayButton("None of these, cancel free", ways.onNoDate, style = CrewDayButtonStyle.Quiet)
    }
}

/** What a report does to the card, as it was approved: no other words promise more. */
internal const val CARD_RESTS = "we won't ask your card for anything more until your report is settled."

@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
private fun ReportSheet(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
) {
    val paused = visit.problem?.isBare == true
    val open = visit.problem?.takeIf { it.isOpen && !it.isBare }
    val photos by viewModel.reportPhotos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.reportPhotos.reading.collectAsStateWithLifecycle()
    var kind by rememberSaveable { mutableStateOf(open?.kind.orEmpty()) }
    var note by rememberSaveable { mutableStateOf("") }
    var pressed by rememberSaveable { mutableStateOf(false) }
    val paid = visit.status == "paid"
    val missing =
        when {
            kind.isEmpty() -> "Pick what happened."
            note.isBlank() -> "Tell us a little more."
            reading > 0 || photos.any { it.sending } -> "Your photos are still being added."
            else -> null
        }
    CrewDaySheet(
        title = if (open != null) "Add to your report" else "What's wrong?",
        onDismiss = onClose,
        tag = "crewDay.report",
        subhead = "Pantopus support takes it from here.".takeIf { paid },
        foot = {
            CrewDayProblem(problem ?: missing.takeIf { pressed })
            if (open == null && !paid && !paused) CrewDayQuiet("Once you send this, $CARD_RESTS")
            CrewDayButton(
                when {
                    open != null -> "Add to my report"
                    paid || paused -> "Send my report"
                    else -> "Report and pause the charge"
                },
                {
                    pressed = true
                    if (missing == null) viewModel.report(kind, note)
                },
                Modifier.testTag("crewDay.report.send"),
                busy = busy == CrewDayVisitViewModel.REPORT,
            )
        },
    ) {
        // How the money stands is the server's to say: a bank may still be to answer a payment from before the report.
        if (paused) CrewDayStateCard("good", "Your report is open. Take your time with the details.", visit.problem?.moneyText)
        if (open == null) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading("What happened?", style = smallBold)
                FlowRow(
                    modifier = Modifier.selectableGroup(),
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    visit.problemKinds.forEach { CrewDayPill(it.label, kind == it.key, { kind = it.key }) }
                }
            }
        }
        CrewDayField(
            label = "Tell us more",
            value = note,
            onValue = { note = it },
            hint = "${visit.day.crew?.name ?: "The crew"} sees this too, so they can put it right.",
            lines = 4,
            max = 1000,
            enabled = busy == null,
            testTag = "crewDay.report.note",
        )
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Photos (optional)", style = smallBold)
            CrewDayPhotoPicker(photos, viewModel.reportPhotos, enabled = busy == null)
            CrewDayQuiet("Only from a safe place.")
        }
        if (visit.problem?.can?.withdraw == true) {
            CrewDayButton(
                "It was a mistake. Unpause.",
                viewModel::unpause,
                Modifier.testTag("crewDay.report.unpause"),
                CrewDayButtonStyle.Quiet,
                busy = busy == CrewDayVisitViewModel.UNPAUSE,
            )
        }
    }
}

@Composable
private fun LeaveSheet(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
    /** From the new dates: none of them work, which the crew hears as its answer. */
    fromDates: Boolean = false,
) {
    val booked = visit.agreement != null
    CrewDaySheet(if (booked) "Cancel your visit?" else "Close your request?", onClose, "crewDay.leave") {
        Text(
            if (booked) {
                "Canceling is free. Your spot is released, any hold still on your card is let go, and nobody else's price changes."
            } else {
                "Closing it is free. You can ask again while booking is open."
            },
            style = PantopusTextStyle.body,
            color = PantopusColors.appTextStrong,
        )
        CrewDayProblem(problem)
        CrewDayButton(
            if (booked) "Yes, cancel free" else "Yes, close it",
            if (fromDates) viewModel::cancelDates else viewModel::leave,
            Modifier.testTag("crewDay.leave.button"),
            busy = busy == CrewDayVisitViewModel.LEAVE || busy == CrewDayVisitViewModel.NO_DATE,
        )
        CrewDayButton(if (booked) "Keep my visit" else "Keep it open", onClose, style = CrewDayButtonStyle.Secondary)
    }
}
