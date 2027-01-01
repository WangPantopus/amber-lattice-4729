package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayActionDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayWalkUpDto
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

// Joining on the day itself, while the crew is on the street: a price, then a card that is held at once. Without a hold there is
// no visit, and nothing here says that there is one.

internal const val HOLD_SOON = "There's no visit until your card is held. We stop after about 5 minutes."
private const val NOT_HELD = "You don't have a visit, and nothing was charged. Write to the crew below about another day."

/** Null once the crew is on its way or at work, or the visit went to another date: then it is a visit like any other. */
internal val CrewDayVisitDto.today: CrewDayWalkUpDto?
    get() = walkUp?.takeUnless { it.state == "joined" && (state.key != "ready" || it.title == null) }

/** There is a price to say yes to: the ordinary way, or on the day itself while a visit still fits. */
internal fun CrewDayVisitDto.canReserve(): Boolean =
    quote != null && paidRoutes?.open != false && walkUp.let { it == null || it.state == "price" }

/** The steps of the day itself: the page's own way to the hold, and nothing that needs a visit while the card is asked. */
internal fun CrewDayVisitDto.stepsToday(steps: List<CrewDayActionDto>): List<CrewDayActionDto> {
    val now = today ?: return steps
    val price = quote
    val hold =
        if (now.state == "price" && price != null && canReserve()) {
            listOf(CrewDayActionDto("reserve", "Review and hold ${crewDollars(price.totalCents)}", "primary"))
        } else {
            emptyList()
        }
    return hold +
        steps.filter { it.key != "reserve" && (now.state != "asking" || it.key in WHILE_ASKED) }
            .map { if (now.state == "closed" && it.key == "leave") it.copy(label = "Close my request") else it }
}

private val WHILE_ASKED = setOf("fix_card", "leave")

/** Where joining stands, at the top of the visit's page. */
@Composable
internal fun TodayState(
    visit: CrewDayVisitDto,
    now: CrewDayWalkUpDto,
) {
    val said =
        when (now.state) {
            "price" ->
                CrewDaySaid(
                    "good",
                    visit.quote?.let { "A visit fits today for ${crewDollars(it.totalCents)}" } ?: visit.state.title,
                    listOfNotNull(visit.arrives(now), "There's no visit until your card is held."),
                    visit.state.deadlineLine,
                )
            "asking" ->
                CrewDaySaid(
                    "warn",
                    visit.state.title,
                    listOfNotNull(visit.state.body, "We stop after about 5 minutes. Nothing was charged."),
                )
            "joined" ->
                CrewDaySaid("good", now.title ?: visit.state.title, listOfNotNull(visit.arrives(now), visit.state.body))
            else -> CrewDaySaid("warn", now.title ?: now.text.trimEnd('.'), listOfNotNull(now.text.takeIf { now.title != null }, NOT_HELD))
        }
    CrewDayStateCard(
        said.tone,
        said.title,
        said.lines.filter(String::isNotBlank).joinToString(" "),
        Modifier.testTag("crewDay.today.${now.state}"),
        deadline = said.deadline,
        content =
            if (now.state == "joined") {
                { Text(now.text, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            } else {
                null
            },
    )
}

private data class CrewDaySaid(
    val tone: String,
    val title: String,
    val lines: List<String>,
    val deadline: String? = null,
)

/** "Cedar Crew arrives about 11:20 AM and is done by about 12:05 PM.", until the crew says another time. */
private fun CrewDayVisitDto.arrives(now: CrewDayWalkUpDto): String? {
    val from = now.arrivesText?.takeUnless { visit.etaText != null } ?: return null
    val until = now.doneByText?.let { " and is done by ${it.replaceFirstChar(Char::lowercase)}" }.orEmpty()
    return "${crewName.replaceFirstChar(Char::uppercase)} arrives ${from.replaceFirstChar(Char::lowercase)}$until."
}

/** Beside the button that holds the card, on the day itself. */
@Composable
internal fun TodayHold(now: CrewDayWalkUpDto) =
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        if (now.text.isNotBlank()) CrewDayQuiet(now.text)
        CrewDayQuiet(HOLD_SOON)
    }
