package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitTermsDto
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.LocalDateTime

/** The helper's two longer answers, and the choice of a card. They close only once the server has the answer. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AnswerSheet(
    frame: SheetFrame,
    refusal: String?,
    onClose: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val held by rememberUpdatedState(frame.touched || frame.send.busy)
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = { if (!held) onClose() },
        sheetState =
            rememberModalBottomSheetState(
                skipPartiallyExpanded = true,
                confirmValueChange = { it != SheetValue.Hidden || !held },
            ),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s5)
                    .padding(bottom = Spacing.s5)
                    .testTag(frame.tag),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            content()
            refusal?.let { DealSaid(it, Modifier.testTag("${frame.tag}.refusal")) }
            DealButtons(
                frame.send,
                quiet = DealAction("Not now", onClose, enabled = !frame.send.busy, tag = "${frame.tag}.notNow"),
                why = frame.why,
            )
        }
    }
}

private enum class Reason(val wire: String, val words: String) {
    Busy("busy", "Busy at that time"),
    Rest("break", "Taking a break"),
    Unsaid("private", "I’d rather not say"),
}

/** "Tell Pat why, if you like." */
@Composable
internal fun VisitDeclineSheet(
    ui: VisitRequestUi,
    online: Boolean,
    viewModel: VisitRequestViewModel,
) {
    val name = ui.request?.otherName ?: "them"
    var reason by rememberSaveable { mutableStateOf<Reason?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    val send =
        DealAction(
            "Tell $name",
            { viewModel.send(VisitAnswer.No, reason = reason?.wire, note = note) },
            enabled = ui.can(VisitAnswer.No) && online,
            busy = ui.busy == VisitAnswer.No,
            tag = "visitDecline.send",
        )
    val frame = SheetFrame("visitDecline", note.isNotEmpty(), send, DealWords.OFFLINE.takeIf { !online })
    AnswerSheet(frame, ui.refusal, { viewModel.open(null) }) {
        DealHeading("Tell $name why, if you like")
        Reason.entries.forEach { choice ->
            DealChoice(
                choice.words,
                null,
                reason == choice,
                { reason = choice.takeIf { it != reason } },
                Modifier.testTag("visitDecline.${choice.wire}"),
            )
        }
        VisitNoteField("Add a note (optional)", note, { note = it }, "visitDecline.note")
        DealNote(
            if (reason == Reason.Unsaid) {
                "$name is told only that you can’t make it, and your note if you write one."
            } else {
                "$name reads this. This request ends, and nothing is booked."
            },
        )
    }
}

/** The one change: the time, the length, or the price where the visit has one. */
@Composable
internal fun VisitChangeSheet(
    ui: VisitRequestUi,
    request: VisitRequestDto,
    online: Boolean,
    viewModel: VisitRequestViewModel,
) {
    val zone = request.zone
    val asked = remember(request.id) { gigInstant(request.asked.start)?.atZone(zone)?.toLocalDateTime() }
    val askedMinutes = request.asked.minutes ?: AN_HOUR
    var start by rememberSaveable { mutableStateOf<LocalDateTime?>(asked) }
    var minutes by rememberSaveable { mutableIntStateOf(askedMinutes) }
    var note by rememberSaveable { mutableStateOf("") }
    // A free visit stays free here.
    val hasPrice = request.asked.price > 0
    var price by rememberSaveable { mutableStateOf(typedDollars(request.asked.price)) }
    val amount = if (hasPrice) VisitMoneyWords.amount(price) else request.asked.price
    val changed = start != asked || minutes != askedMinutes || amount != request.asked.price
    val at = start?.atZone(zone)?.toInstant()
    val why = if (online) whyNotYet(at.takeIf { changed }, hasPrice, amount) else DealWords.OFFLINE
    val send =
        DealAction(
            "Send to ${request.otherName}",
            {
                val terms = at?.let { VisitTermsDto(it.toString(), minutes, amount ?: request.asked.price) }
                if (terms != null) viewModel.send(VisitAnswer.Suggest, note = note, change = terms)
            },
            enabled = why == null && ui.can(VisitAnswer.Suggest),
            busy = ui.busy == VisitAnswer.Suggest,
            tag = "visitChange.send",
        )
    AnswerSheet(SheetFrame("visitChange", changed || note.isNotEmpty(), send, why), ui.refusal, { viewModel.open(null) }) {
        DealHeading("Suggest a change")
        DealNote("You can do this once. ${request.otherName} says yes or no.")
        VisitTimeRows(request.askedTime, "${request.otherName} asked for")
        DealLabel("Your suggestion")
        VisitTimeFields(start, minutes, VisitLimits(zone), "visitChange") { newStart, newMinutes ->
            start = newStart
            minutes = newMinutes
        }
        if (hasPrice) {
            VisitPriceField("Your price ($)", price, { price = it }, "visitChange.price")
            DealNote("This is what ${request.otherName} pays. What you get of it stands on your request once it is sent.")
        }
        VisitNoteField("A short note", note, { note = it }, "visitChange.note")
        DealNote("${request.otherName} reads this.")
    }
}

/** What a change still needs before it can go. Without a [start], nothing was changed yet. */
private fun whyNotYet(
    start: Instant?,
    hasPrice: Boolean,
    amount: Double?,
): String? =
    when {
        start == null && hasPrice -> "Change the time, the length or the price first."
        start == null -> "Change the time or the length first."
        amount == null -> VisitMoneyWords.ENTER_PRICE
        start <= Instant.now() -> "Choose a time that is still ahead."
        else -> null
    }

private const val AN_HOUR = 60

/** What the sheets have: why it didn't go, the two buttons, and words that a swipe doesn't throw away. */
internal class SheetFrame(
    val tag: String,
    val touched: Boolean,
    val send: DealAction,
    val why: String?,
)
