@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayPayDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayDamageNoted
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayShownPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.rememberCrewDayLeft
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** A receipt whose paper also says what went back. */
private const val WITH_MEMOS = "Receipt and credit memos"

/** What a visit's page is about: the visit to come, the work to look at, or what was paid. */
enum class CrewDayVisitStage(
    val title: String,
) {
    Before("Your visit"),
    Finished("Finished work"),
    Receipt("Receipt"),
}

internal fun CrewDayVisitDto.stage(): CrewDayVisitStage =
    when (status) {
        "done", "payment_failed" -> CrewDayVisitStage.Finished
        "paid", "refunded" -> CrewDayVisitStage.Receipt
        else -> CrewDayVisitStage.Before
    }

/** Work that stopped isn't finished, also once a price for its part is offered. */
internal fun CrewDayVisitDto.pageTitle(): String =
    if (stop != null && stage() == CrewDayVisitStage.Finished) "Work stopped" else stage().title

internal val CrewDayVisitDto.crewName: String get() = day.crew?.name ?: "the crew"

/** The photos and the note beside what was agreed, so both can be compared before anything is paid. */
@Composable
internal fun FinishedWork(
    visit: CrewDayVisitDto,
    problem: String?,
    busy: String?,
    onStep: (String) -> Unit,
    onPay: (CrewDayPayDto) -> Unit,
    report: @Composable () -> Unit,
    /** It isn't known whether the last tap paid: where the visit stood before it, and "Use another card to pay", would mislead. */
    payUnknown: Boolean,
) {
    // The server's title is still the one from before the approval. Only what is shown changes.
    val approved = visit.paymentApproved == true && visit.payBeside(CrewDayVisitViewModel.PAY) != null
    val title = if (approved) "Your bank gave its approval" else visit.state.title
    if (!payUnknown) CrewDayStateCard(visit.state.tone, title, visit.state.body, deadline = visit.state.deadlineLine)
    CrewDayProblem(problem)
    visit.payBeside(CrewDayVisitViewModel.PAY)?.let { pay ->
        CrewDayCard {
            PayWords(pay, approved)
            CrewDayButton(
                pay.button,
                { onPay(pay) },
                Modifier.testTag("crewDay.pay"),
                busy = busy == CrewDayVisitViewModel.PAY,
                enabled = busy == null,
            )
        }
    }
    report()
    Steps(visit, visit.pageSteps(), busy, onStep)
    CrewDayDamageNoted(visit.existingDamage)
    Work(visit, "What ${visit.crewName} sent")
    visit.agreement?.let { terms ->
        CrewDayCard(title = "What you agreed", modifier = Modifier.testTag("crewDay.price")) {
            val scope = terms.scope?.takeIf(String::isNotBlank)
            if (scope != null) {
                Text(
                    scope,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextStrong,
                )
            } else {
                CrewDayChecks(visit.day.included)
            }
            CrewDayRows(priceRows(terms) + cardRows(terms), lined = true)
            TaxInside(terms)
        }
    }
    Private("Only you, ${visit.crewName} and Pantopus support see these photos.")
}

@Composable
internal fun Work(
    visit: CrewDayVisitDto,
    title: String,
) {
    val work = visit.work ?: return
    CrewDayCard(title = title) {
        CrewDayShownPhotos(work.photos, work.proof, work.proofNote, lead = true)
        work.summary?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.body, color = PantopusColors.appTextStrong) }
        work.receivedText?.let { CrewDayQuiet(it) }
    }
}

@Composable
private fun Private(text: String) =
    CrewDayIconLine(PantopusIcon.Lock, text, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)

/** What was paid, for what and with which card, first; then the few things that can still be done. */
@Composable
@Suppress("LongParameterList")
internal fun Receipt(
    visit: CrewDayVisitDto,
    /** From the refusal of a card that came after it was paid; the visit's own words go first. */
    firstPaid: String?,
    problem: String?,
    busy: String?,
    onStep: (String) -> Unit,
    onReceipt: (invoiceId: String) -> Unit,
    /** What the home may be written about later. */
    later: @Composable () -> Unit,
    report: @Composable () -> Unit,
) {
    val steps = visit.pageSteps()
    val help = steps.filter { it.key == "report" }
    val open = visit.problem?.isOpen == true
    if (open) CrewDayStateCard(visit.state.tone, visit.state.title, visit.state.body, deadline = visit.state.deadlineLine)
    CrewDayCard(modifier = Modifier.testTag("crewDay.receipt")) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            if (!open) {
                CrewDayIconLine(
                    if (visit.status == "refunded") PantopusIcon.Undo2 else PantopusIcon.CheckCircle,
                    visit.state.body.orEmpty(),
                    style = PantopusTextStyle.small,
                    tint = PantopusColors.success,
                )
                CrewDayHeading(visit.state.title, style = PantopusTextStyle.h1)
            }
            Text("${visit.day.serviceLabel} by ${visit.crewName}", style = semibold, color = PantopusColors.appText)
        }
        val first = visit.firstPayment?.text?.takeIf(String::isNotBlank) ?: firstPaid
        if (visit.status == "paid") first?.let { CrewDayQuiet(it, Modifier.testTag("crewDay.receipt.firstPayment")) }
        visit.agreement?.let { terms ->
            CrewDayRows(
                visitRows(visit) + CrewDayRowText("Visit", visit.visit.text) + priceRows(terms) + cardRows(terms),
                lined = true,
            )
            TaxInside(terms)
        }
        val receipts = visit.receipts.orEmpty().filter { it.path != null }
        if (receipts.size > 1) {
            receipts.forEach { one ->
                CrewDayButton(
                    "${if (one.creditMemos) WITH_MEMOS else "Receipt"}: ${one.label}, ${crewDollars(one.amountCents)}",
                    { onReceipt(one.invoiceId) },
                    Modifier.testTag("crewDay.receipt.${one.invoiceId}"),
                    CrewDayButtonStyle.Secondary,
                )
            }
        } else {
            val memos = receipts.singleOrNull()?.creditMemos == true
            val step = steps.filter { it.key == "receipt" }
            Steps(visit, if (memos) step.map { it.copy(label = WITH_MEMOS) } else step, busy, onStep)
        }
    }
    Private("Private to you. Other people in your home can't see it.")
    CrewDayProblem(problem)
    report()
    Steps(visit, steps.filter { it.key != "receipt" && it.key != "report" }, busy, onStep)
    Work(visit, "The finished work")
    later()
    if (help.isNotEmpty()) {
        CrewDayCard(title = "Need help with this visit?") {
            CrewDayQuiet("Tell us and Pantopus support looks into it. The crew hears too, so it can put it right.")
            Steps(visit, help.map { it.copy(style = "secondary") }, busy, onStep)
        }
    }
}

/**
 * Extra work the crew found: what it saw, what changes to the cent, and how long there is to answer. Approving and keeping
 * the original stand under it; saying nothing keeps the original.
 */
@Composable
internal fun ExtraWork(
    visit: CrewDayVisitDto,
    onOver: () -> Unit,
) {
    val extra = visit.extra
    if (extra == null) {
        val last = visit.extraLast ?: return
        last.text?.takeIf(String::isNotBlank)?.let { CrewDayStateCard(if (last.status == "approved") "good" else "neutral", it, null) }
        return
    }
    val left = rememberCrewDayLeft(extra, onOver)
    if (extra.photos.isNotEmpty()) {
        CrewDayCard(
            title = "What they saw",
        ) { CrewDayPhotos(extra.photos, "Photo of the extra work", lead = true) }
    }
    CrewDayCard(title = "What changes", modifier = Modifier.testTag("crewDay.extra.card")) {
        val more = extra.additionalCents ?: extra.amountCents
        CrewDayRows(
            listOfNotNull(
                visit.agreement?.let { CrewDayRowText("Agreed total", crewDollars(it.totalCents)) },
                CrewDayRowText(extra.description ?: "Extra work", crewDollars(more)),
                CrewDayRowText("New total", crewDollars(extra.totalCents), strong = true),
                extra.minutes?.let { CrewDayRowText("Extra time", "$it minutes") },
            ),
            lined = true,
        )
        listOfNotNull(extra.expiresText, left?.said).takeIf { it.isNotEmpty() }?.let {
            CrewDayIconLine(PantopusIcon.Clock, it.joinToString(". "), style = smallBold, color = PantopusColors.appText)
        }
        visit.agreement?.let { CrewDayQuiet("If you don't answer, the crew does the agreed work for ${crewDollars(it.totalCents)}.") }
    }
}
