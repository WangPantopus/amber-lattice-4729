package app.pantopus.android.ui.screens.crewday.invite

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.crewday.CrewDayBothWaysDto
import app.pantopus.android.data.api.models.crewday.CrewDayByItselfDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** Opens the crew's chat with [words] in the message box, not sent. */
typealias AskCrew = (businessId: String, crewName: String, words: String) -> Unit

/** Both ways' totals in the server's own line. Nothing where there is nothing to compare: a home isn't told why. */
@Composable
internal fun BothWays(
    compare: CrewDayBothWaysDto?,
    /** Which price it is, where there are several. */
    of: String? = null,
) {
    val said = compare?.text?.takeIf(String::isNotBlank) ?: return
    Text(
        listOfNotNull(of, said).joinToString(": "),
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextStrong,
        modifier = Modifier.testTag("crewDay.bothWays"),
    )
}

/**
 * The same work without the street: the crew's own booking page, or a message to it that is written but not sent. A quiet
 * second way while the day takes homes, the main one ([main]) once it doesn't. It books nothing and changes no visit.
 */
@Composable
internal fun ByItself(
    way: CrewDayByItselfDto?,
    crewName: String,
    /** Null: this app has no way to the chat, and then none is offered. */
    onAsk: AskCrew?,
    main: Boolean = false,
) {
    if (way == null) return
    val page = way.path?.takeIf { way.kind == "book" && it.startsWith("/book/") && LaunchFeatures.publicScheduling }
    if (page == null && onAsk == null) return
    // Where the app has no booking pages, a question to the crew stands in for them.
    val asksInstead = way.kind == "book" && page == null
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayButton(
            if (asksInstead) "Ask about a visit by itself" else way.label,
            { if (page != null) DeepLinkRouter.handleOver(page) else onAsk?.invoke(way.businessUserId, crewName, way.words) },
            Modifier.testTag("crewDay.byItself"),
            if (main) CrewDayButtonStyle.Primary else CrewDayButtonStyle.Quiet,
        )
        CrewDayQuiet(
            if (asksInstead) "You write to the crew. Nothing is booked yet." else way.text,
            Modifier.fillMaxWidth(),
            TextAlign.Center,
        )
    }
}
