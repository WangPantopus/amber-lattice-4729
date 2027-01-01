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
    unnumberedCard: Boolean,
) = Column(
    modifier = Modifier.testTag("crewDay.pay.unknown").semantics { liveRegion = LiveRegionMode.Polite },
    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
) {
    if (kind == CrewDayPayTap.Card.name) {
        CrewDayQuiet(if (unnumberedCard) UNNUMBERED_CARD_TEXT else CARD_STATUS_TEXT)
    } else {
        CrewDayStateCard(
            "warn",
            if (checked) "We still don't know" else "We didn't hear back",
            openWords(kind) + if (checked) " Check again in a few minutes." else "",
        )
    }
    val label = if (unnumberedCard) "Refresh visit" else "Check again"
    CrewDayButton(label, onCheck, Modifier.testTag("crewDay.pay.check"), CrewDayButtonStyle.Secondary, busy = checking)
}

private fun openWords(kind: String?): String =
    when (kind) {
        CrewDayPayTap.AskAnswer.name, CrewDayPayTap.NewDate.name ->
            "We can't say yet whether your visit has its new date. Please don't choose one again yet."
        else -> "We can't say yet whether this went through. Please don't pay again yet."
    }
