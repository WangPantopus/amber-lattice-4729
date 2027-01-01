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
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.Spacing

/** Every step that takes money, and the no beside extra work: after a yes that got no answer it would be a second one. */
private val TAKES_MONEY = setOf("looks_good", "fix_card", "approve_extra", "decline_extra", "pick_date")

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
    /** Of which tap; null where the note can't be read. */
    kind: String?,
    checking: Boolean,
    onCheck: () -> Unit,
    /** Another card that went out with a number. */
    strictCard: Boolean,
) = Column(
    modifier = Modifier.testTag("crewDay.pay.unknown").semantics { liveRegion = LiveRegionMode.Polite },
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    if (strictCard) {
        CrewDayQuiet(CARD_STATUS_TEXT)
    } else {
        CrewDayStateCard(
            "warn",
            if (checked) "We still don't know" else "We didn't hear back",
            openWords(kind) + if (checked) " Check again in a few minutes." else "",
        )
    }
    CrewDayButton("Check again", onCheck, Modifier.testTag("crewDay.pay.check"), CrewDayButtonStyle.Secondary, busy = checking)
}

/** The bank said yes, and nobody knows what came of it. The button may take the money, so it says so, and how much. */
@Composable
internal fun ApprovedByBank(
    approved: CrewDayApproved,
    /** The work is done: it is paid now. Else the card is held for a visit still ahead. */
    pays: Boolean,
    asking: Boolean,
    enabled: Boolean,
    onFinish: () -> Unit,
) = Column(
    modifier = Modifier.testTag("crewDay.bank.approved").semantics { liveRegion = LiveRegionMode.Polite },
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    val sum = crewDollars(approved.cents)
    if (asking || approved.answered) {
        CrewDayQuiet("Your ${if (pays) "payment" else "card"} is being checked. This can take a few minutes.")
    }
    CrewDayQuiet(
        if (pays) {
            "Your bank approved $sum. This may take the payment now."
        } else {
            "Your bank approved this card for $sum. This may hold it now."
        },
    )
    CrewDayButton(
        if (pays) "Finish the approved payment" else "Finish approving the card",
        onFinish,
        Modifier.testTag("crewDay.bank.finish"),
        busy = asking,
        enabled = enabled,
    )
}

private fun openWords(kind: String?): String =
    when (kind) {
        CrewDayPayTap.AskAnswer.name, CrewDayPayTap.NewDate.name, CrewDayPayTap.Instead.name ->
            "We can't say yet whether your visit has its new date. Please don't choose one again yet."
        else -> "We can't say yet whether this went through. Please don't pay again yet."
    }
