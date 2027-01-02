package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.crewday.CrewDayAskDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayYesWaysDto
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.Spacing

/** Every step that takes money, and the no beside extra work: after a yes to it that got no answer it would be a second one. */
private val TAKES_MONEY = setOf("looks_good", "fix_card", "approve_extra", DECLINE_EXTRA, "pick_date")

internal const val DECLINE_EXTRA = "decline_extra"

/**
 * The visit while nobody knows whether a tap that takes money went through: everything on it but those taps. What isn't about money stays,
 * above all saying that something is wrong. The buttons come back once that is known, if the server still offers them.
 */
internal fun CrewDayVisitDto.withoutPaying(): CrewDayVisitDto =
    copy(
        pay = null,
        yes = CrewDayYesWaysDto(),
        actions = actions.filterNot { it.key in TAKES_MONEY },
        problem = problem?.let { it.copy(can = it.can.copy(answer = false)) },
        asks = asks.map { ask -> if (ask.holdsCard) ask.copy(actions = ask.actions.filterNot { it.key == "yes" }) else ask },
    )

/**
 * The visit's page. While it isn't known what became of [asked], the last tap that takes money ([silent]), the no beside extra work stays: it asks
 * no card. Not where that tap may have been the yes to the same work, nor where the server says that it can't be given now.
 */
internal fun CrewDayVisitDto.pageWhile(
    silent: Boolean,
    asked: CrewDayAsked?,
): CrewDayVisitDto {
    val page = householdPage(silent)
    val keeps = silent && !bankWaiting && asked?.mayBeYesTo(CrewDayPayTap.Extra, extra?.id) == false
    val steps = if (keeps) actions.filter { it.key == DECLINE_EXTRA || it in page.actions } else page.actions
    return page.copy(actions = if (extra?.canDecline == false) steps.filterNot { it.key == DECLINE_EXTRA } else steps)
}

/** An offer to come back and put it right. */
internal const val COME_BACK = "finish"

/** What may be said now to the crew's offer, or to what it says it has put right. */
internal data class CrewDayAnswers(
    val yes: Boolean,
    val no: Boolean,
)

/**
 * The same for an open report. What the server says of an offer counts while that is open; of a return visit it says nothing there.
 * [passed]: the silent tap took nothing for the visit itself, by its bank's own word, so another yes may follow it where the server takes one.
 */
internal fun CrewDayVisitDto.answers(
    silent: Boolean,
    asked: CrewDayAsked?,
    passed: Boolean = false,
): CrewDayAnswers {
    val may = problem?.can?.answer == true && !bankWaiting
    val offer = problem?.offer
    val open = offer?.takeIf { it.isOpen }
    val ours = silent && asked?.mayBeYesTo(CrewDayPayTap.Settle, offer?.id) != false
    // Coming back asks no card, so that yes stands beside a silent payment where the server says that it can be given.
    val free = open?.canAccept == true && (open.kind == COME_BACK || passed)
    val yes = may && (if (silent) free else open?.canAccept != false)
    return CrewDayAnswers(yes, no = may && !ours && open?.canDecline != false)
}

/** Its yes moves the visit, and the hold with it. The same question from a crew that is late names no card, and takes none. */
internal val CrewDayAskDto.holdsCard: Boolean get() = card != null && actions.any { it.key == "yes" }

/** The server offers a tap that takes money. While it isn't known what became of the last one, that is where the page has to say so. */
internal val CrewDayVisitDto.offersPaying: Boolean
    get() {
        val button = actions.any { it.key in setOf("looks_good", "approve_extra", "pick_date") } || asks.any { it.holdsCard }
        return button || pay != null || waitsForCard || problem?.can?.answer == true
    }

/** Where the paying buttons were: that it isn't known, and the one thing to do. */
@Composable
internal fun PayUnknown(
    /** The visit was read since, and it still can't be said. */
    checked: Boolean,
    /** The tap; null where it is the bank's page nobody heard the end of. */
    note: CrewDayPayNote?,
    checking: Boolean,
    onCheck: () -> Unit,
    /** Another card that went out with a number. */
    strictCard: Boolean,
    /** The bank has answered that tap: nothing was taken for the visit itself. What was paid for extra work may have been. */
    passed: Boolean,
) = Column(
    modifier = Modifier.testTag("crewDay.pay.unknown").semantics { liveRegion = LiveRegionMode.Polite },
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    if (passed) {
        CrewDayStateCard("info", "Your bank has answered", "Nothing was taken for the visit itself. Your bank may still show a hold.")
    } else if (strictCard) {
        CrewDayQuiet(CARD_STATUS_TEXT)
    } else {
        // That sentence says itself when to check.
        val later = if (checked && note?.waitsForWord != true) " Check again in a few minutes." else ""
        CrewDayStateCard("warn", if (checked) "We still don't know" else "We didn't hear back", openWords(note) + later)
    }
    CrewDayButton("Check again", onCheck, Modifier.testTag("crewDay.pay.check"), CrewDayButtonStyle.Secondary, busy = checking)
}

/**
 * The bank said yes, or may have, and nobody knows what came of it. The button may hold or take the money, so the words say so, and how much.
 * Once the server has answered and still asks for it, or where nobody heard the bank, another card stands beside it.
 */
@Composable
internal fun ApprovedByBank(
    visit: CrewDayVisitDto,
    approved: CrewDayApproved,
    busy: String?,
    /** With the sum that stood beside the button. */
    onFinish: (Int) -> Unit,
    onOther: () -> Unit,
) {
    val cents = visit.sumToFinish(approved) ?: return
    val asking = busy == CrewDayVisitViewModel.CHECK
    val hold = visit.holdsAhead
    val either = approved.answered && !asking
    Column(
        modifier = Modifier.testTag("crewDay.bank.approved").semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        when {
            either ->
                CrewDayStateCard(
                    "warn",
                    if (hold) "Your card still needs approval" else "Your payment hasn't gone through yet",
                    approved.text ?: bothWays(hold, approved.sure),
                )
            asking -> CrewDayQuiet("Your ${if (hold) "card" else "payment"} is being checked. This can take a few minutes.")
            approved.sure -> CrewDayQuiet(if (hold) "Your card isn't held yet." else "Your payment isn't through yet.")
            else -> CrewDayQuiet("We didn't hear what your bank said.")
        }
        CrewDayQuiet(finishLine(hold, approved.sure, crewDollars(cents)))
        CrewDayButton(
            finishTitle(hold, approved.sure),
            { onFinish(cents) },
            Modifier.testTag("crewDay.bank.finish"),
            busy = asking,
            enabled = busy == null,
        )
        if (either) {
            CrewDayButton(
                "Use another card",
                onOther,
                Modifier.testTag("crewDay.bank.other"),
                CrewDayButtonStyle.Secondary,
                enabled = busy == null,
            )
        }
    }
}

private fun bothWays(
    hold: Boolean,
    sure: Boolean,
): String =
    when {
        !sure -> "We didn't hear what your bank said. You can use another card."
        hold -> "Your bank approved this card, but the hold isn't there yet. Finish approving it, or use another card."
        else -> "Your bank approved this payment, but it isn't there yet. Finish it, or use another card."
    }

/** What the press may do, in every case: it goes out only beside these words. */
private fun finishLine(
    hold: Boolean,
    sure: Boolean,
    sum: String,
): String =
    when {
        hold && sure -> "Your bank approved this card for $sum. This may hold it now."
        hold -> "Your bank may have approved this card for $sum. This may hold it now."
        sure -> "Your bank said yes. This may take your payment of $sum now."
        else -> "Your bank may have said yes. This may take your payment of $sum now."
    }

private fun finishTitle(
    hold: Boolean,
    sure: Boolean,
): String =
    when {
        hold && sure -> "Finish approving the card"
        hold -> "Finish with this card"
        sure -> "Finish the approved payment"
        else -> "Finish this payment"
    }

private fun openWords(note: CrewDayPayNote?): String =
    when {
        note == null -> "We didn't hear what your bank said. Please don't pay again yet."
        note.kind in setOf(CrewDayPayTap.AskAnswer.name, CrewDayPayTap.NewDate.name, CrewDayPayTap.Instead.name) ->
            "We can't say yet whether your visit has its new date. Please don't choose one again yet."
        note.waitsForWord -> "We don't know yet whether your payment went through. Please don't pay again. Check again in a moment."
        else -> "We can't say yet whether this went through. Please don't pay again yet."
    }
