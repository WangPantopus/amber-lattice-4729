@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.deals.bid

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.BidAnswerDto
import app.pantopus.android.data.api.models.deals.BidPreviewResponse
import app.pantopus.android.data.api.models.deals.GigRequirementDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.gigs.offerWord
import app.pantopus.android.ui.screens.settings.rules.CarePage

/** "Send a bid" (09B) and, once it is filled in, "Review your bid" (02A). */
@Composable
fun BidFormScreen(
    onBack: () -> Unit,
    /** Closes the form, with what the page under it says. */
    onSent: (said: String) -> Unit,
    onOpenPayouts: () -> Unit,
    viewModel: BidFormViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.sent) { ui.sent?.let(onSent) }
    BackHandler(enabled = ui.reviewing && !ui.sending) { viewModel.edit() }
    val gig = ui.gig
    when {
        gig == null || ui.closed != null -> BidFormWaiting(ui, onBack, viewModel::load)
        ui.reviewing -> ReviewYourBid(ui, gig, online, viewModel)
        else -> SendABid(ui, gig, online, viewModel, onBack)
    }
    if (ui.payoutsFirst) {
        PayoutsFirst(
            onSetUp = {
                viewModel.payoutsShown()
                onOpenPayouts()
            },
            onDismiss = viewModel::payoutsShown,
        )
    }
}

@Composable
private fun BidFormWaiting(
    ui: BidFormUi,
    onBack: () -> Unit,
    onRetry: () -> Unit,
) = CarePage(title = "Send a bid", onBack = onBack, modifier = Modifier.testTag("bidForm.page")) {
    when {
        ui.closed != null && !ui.loading ->
            DealGroup {
                DealCard(ui.closed, null, Modifier.testTag("bidForm.closed"))
                CareButton("Back to the task", onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
            }
        ui.failed -> DealCouldntLoad(onRetry, busy = ui.loading)
        else -> CareRowsPlaceholder(rows = 5)
    }
}

/** "bid", "quote" for licensed work, "offer" on a posted price. */
private fun GigDto.word(): String = offerWord(priceStyle, category = category)

private fun pageTitle(
    ui: BidFormUi,
    gig: GigDto,
): String =
    when {
        ui.mine != null -> "Your ${gig.word()}"
        // A posted price never speaks of bids.
        ui.purpose != BidPurpose.Bid -> "Send an offer"
        else -> "Send a ${gig.word()}"
    }

/** Which small sheet is open over the form: a requirement by its key, the time or the extras. */
private const val TIME = "time"
private const val EXTRAS = "extras"
private const val ROW = "row:"

@Composable
private fun SendABid(
    ui: BidFormUi,
    gig: GigDto,
    online: Boolean,
    viewModel: BidFormViewModel,
    onBack: () -> Unit,
) {
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val price = ui.price
    CarePage(
        title = pageTitle(ui, gig),
        onBack = onBack,
        modifier = Modifier.testTag("bidForm.page"),
        footer = {
            DealFooter(
                primary =
                    DealAction(
                        if (price != null) "Review ${gigMoney(price)} ${gig.word()}" else "Review your ${gig.word()}",
                        viewModel::review,
                        enabled = ui.canReview && online,
                        tag = "bidForm.review",
                    ),
                quiet =
                    DealAction("Save draft", viewModel::saveDraft, tag = "bidForm.saveDraft"),
                why = DealWords.OFFLINE.takeIf { !online },
            )
        },
    ) {
        if (ui.changed) {
            DealCard(
                "The task changed. Check your ${gig.word()}.",
                checkLine(ui),
                Modifier.testTag("bidForm.changed"),
                tone = DealTone.Warn,
                live = true,
            )
        }
        ui.problem?.let { DealSaid(it, Modifier.testTag("bidForm.problem")) }
        DealGroup {
            DealHeading(gig.titleAndDay(), Modifier.testTag("bidForm.title"))
            TimeAndPrice(ui, gig, viewModel) { open = TIME }
            if (ui.tooLow) DealProblem("Enter more than ${gigMoney(gig.price ?: 0.0)}.")
        }
        if (ui.asked.isNotEmpty()) {
            DealGroup {
                DealLabel("What will you provide?")
                ui.asked.forEach { row -> AnswerRow(row, ui.form.answer(row.key)) { open = ROW + row.key } }
            }
        }
        DealGroup {
            if (gig.requirements != null && ui.extras.isNotEmpty()) {
                DealRowsCard(
                    rows =
                        listOf({
                            DealRow(
                                "Other paid extras",
                                extrasWords(ui.extras, ui.form),
                                Modifier.testTag("bidForm.extras"),
                                onClick = { open = EXTRAS },
                            )
                        }),
                )
            }
            if (ui.asked.isNotEmpty()) {
                DealNote("Each row opens Included, Excluded or Unsure. You can add notes about access or equipment.")
            }
            coverageOf(ui.asked, ui.form, gig.word())?.let {
                DealCard(it.title, it.line, Modifier.testTag("bidForm.coverage"), tone = it.tone)
            }
        }
        PantopusTextField(
            label = if (ui.purpose == BidPurpose.Suggest) "Why?" else "Your note to the poster",
            value = ui.form.note,
            onValueChange = viewModel::setNote,
            minLines = 2,
            isRequired = ui.purpose == BidPurpose.Suggest,
            fieldTestTag = "bidForm.note",
            namesTheField = true,
        )
        if (ui.purpose == BidPurpose.Suggest) DealNote("You can do this once. They’ll say yes or pass.")
    }
    BidFormSheet(open, ui, gig, viewModel) { open = it }
}

private fun checkLine(ui: BidFormUi): String =
    when {
        ui.asked.isEmpty() -> "Send it again to confirm."
        ui.asked.none { it.key in ui.form.answers } -> "Say what you’ll provide, then send it again."
        else -> "Your answers are still here for what it asks. Send it again to confirm."
    }

@Composable
private fun TimeAndPrice(
    ui: BidFormUi,
    gig: GigDto,
    viewModel: BidFormViewModel,
    onTime: () -> Unit,
) = DealRowsCard(
    rows =
        listOf(
            {
                DealRow(
                    "Your time",
                    ui.form.timeWords(gig) ?: ui.mine?.proposedTime?.takeIf {
                        it.isNotBlank()
                    } ?: "Choose",
                    Modifier.testTag("bidForm.time"),
                    onClick = onTime,
                    does = "Choose your time",
                )
            },
            {
                if (ui.purpose == BidPurpose.Yes) {
                    DealRow("Total", gigMoney(gig.price ?: 0.0), Modifier.testTag("bidForm.price"))
                } else {
                    DealNumberRow(
                        "Total ${if (gig.priceStyle == GigPriceStyle.SET_PRICE) "price" else gig.word()}",
                        ui.form.amount,
                        viewModel::setAmount,
                        before = "$",
                        placeholder = "$",
                        decimal = true,
                        tag = "bidForm.amount",
                    )
                }
            },
        ),
)

/** A thing the task asks for. Unanswered it is plain; the answer stands under it in words. */
@Composable
private fun AnswerRow(
    row: GigRequirementDto,
    answer: String?,
    onOpen: () -> Unit,
) {
    val said =
        when (answer) {
            BidAnswerDto.EXCLUDED -> "Excluded"
            BidAnswerDto.UNSURE -> "Unsure"
            else -> null
        }
    if (answer == BidAnswerDto.INCLUDED) {
        DealChoice(
            row.label,
            null,
            chosen = true,
            onChoose = onOpen,
            modifier = Modifier.testTag("bidForm.row.${row.key}"),
            kind = ChoiceKind.Opens,
        )
    } else {
        DealCard(row.label, said, Modifier.testTag("bidForm.row.${row.key}"), onClick = onOpen)
    }
}

@Composable
private fun BidFormSheet(
    open: String?,
    ui: BidFormUi,
    gig: GigDto,
    viewModel: BidFormViewModel,
    onOpen: (String?) -> Unit,
) {
    val row = open?.takeIf { it.startsWith(ROW) }?.let { name -> ui.asked.firstOrNull { ROW + it.key == name } }
    when {
        row != null ->
            RequirementSheet(
                row,
                ui,
                onSave = { answer ->
                    viewModel.answer(row.key, answer)
                    onOpen(null)
                },
                onExtras = { answer ->
                    viewModel.answer(row.key, answer)
                    onOpen(EXTRAS)
                },
                onClose = { onOpen(null) },
            )
        open == EXTRAS ->
            ExtrasSheet(
                ui.extras,
                ui.form,
                ui.price,
                onSave = { chosen ->
                    viewModel.change { it.copy(extras = chosen) }
                    onOpen(null)
                },
                onClose = { onOpen(null) },
            )
        open == TIME ->
            YourTimeSheet(
                gig,
                ui.form,
                onSave = { from, to ->
                    viewModel.setTime(from, to)
                    onOpen(null)
                },
                onClose = { onOpen(null) },
            )
    }
}

/** "Review your bid" (02A): the work, the money and what an hour comes to. Only the helper ever sees this page. */
@Composable
private fun ReviewYourBid(
    ui: BidFormUi,
    gig: GigDto,
    online: Boolean,
    viewModel: BidFormViewModel,
) {
    var trip by rememberSaveable { mutableStateOf(false) }
    val shown = ui.preview
    CarePage(
        title = "Review your ${gig.word()}",
        onBack = { if (!ui.sending) viewModel.edit() },
        modifier = Modifier.testTag("bidReview.page"),
        footer = {
            DealFooter(
                primary =
                    DealAction(
                        shown?.button?.withWord(gig.word()) ?: "Send",
                        viewModel::send,
                        enabled = shown != null && online && !ui.previewing && !ui.sending,
                        busy = ui.sending,
                        tag = "bidReview.send",
                    ),
                quiet = DealAction("Edit ${gig.word()}", viewModel::edit, enabled = !ui.sending, tag = "bidReview.edit"),
                why = DealWords.OFFLINE.takeIf { !online },
            )
        },
    ) {
        ui.problem?.let { DealSaid(it, Modifier.testTag("bidReview.problem")) }
        when {
            shown != null -> ReviewBody(shown, gig) { trip = true }
            ui.previewFailed -> DealCouldntLoad(viewModel::preview, busy = ui.previewing)
            else -> CareRowsPlaceholder(rows = 6)
        }
    }
    if (trip && shown != null) {
        TripSheet(
            shown.trip,
            busy = false,
            onUse = {
                trip = false
                viewModel.useTrip(it)
            },
            onClose = { trip = false },
        )
    }
}

/** The server says "Send $85 bid"; licensed work has quotes on every other page. */
private fun String.withWord(word: String): String = if (word == "quote" && endsWith(" bid")) removeSuffix("bid") + word else this

@Composable
private fun ReviewBody(
    shown: BidPreviewResponse,
    gig: GigDto,
    onEditTrip: () -> Unit,
) {
    DealGroup {
        DealHeading(shown.title, Modifier.testTag("bidReview.title"))
        DealRows(shown.work, Modifier.testTag("bidReview.work"))
    }
    DealGroup {
        DealLabel("Your ${gig.word()}")
        DealRows(shown.money, Modifier.testTag("bidReview.money"))
    }
    DealGroup {
        val rate = shown.rate
        if (rate != null) {
            DealCard(
                rate.title,
                rate.line,
                Modifier.testTag("bidReview.rate"),
                tone = if (rate.tone == "warn") DealTone.Warn else DealTone.Info,
            )
        } else {
            DealCard("Say how long it takes to see your hourly pay.", null, Modifier.testTag("bidReview.noRate"))
        }
        shown.leastCents?.let {
            DealNote(
                "$${typedDollars(it / 100.0)} or more reaches your minimum.",
                Modifier.testTag("bidReview.least"),
            )
        }
        shown.warnings.forEach { DealCard(it.line, null, Modifier.testTag("bidReview.warning.${it.kind}"), tone = DealTone.Warn) }
        DealNoteAction(shown.note, "Edit estimate", onEditTrip, Modifier.testTag("bidReview.editEstimate"))
    }
}

@Composable
private fun PayoutsFirst(
    onSetUp: () -> Unit,
    onDismiss: () -> Unit,
) = AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text("Set up how you get paid first.") },
    confirmButton = { TextButton(onClick = onSetUp, modifier = Modifier.testTag("bidReview.setUpPayouts")) { Text("Go to Wallet") } },
    dismissButton = { TextButton(onClick = onDismiss) { Text("Not now") } },
)
