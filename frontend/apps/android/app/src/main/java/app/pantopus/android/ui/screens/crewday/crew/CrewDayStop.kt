@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayActionDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayRouteDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayPair
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.openCrewDayDirections
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

// One stop of the route, as the people who work it use it: outside, with gloves on, one thing at a time.

/** "Stop 1 of 2". */
data class CrewDayStopPlace(
    val number: Int,
    val of: Int,
)

/** The steps of the day itself, one after the other. */
internal val DAY_STEPS = setOf("on_the_way", "start", "done", "access_restored")

internal const val HERE = "here"
internal const val SKIP = "skip"

/**
 * The first stop with something to do now, and the one thing to do there; the server gives those steps on the day only.
 * After the day it is the first report that is still missing. [held]: homes with a stop this phone hasn't sent yet.
 */
internal fun CrewDayRouteDto.nextStop(held: Set<String>): Pair<CrewDayHomeDto, CrewDayActionDto>? {
    val open = stops.filter { it.id !in held }
    return open.firstNotNullOfOrNull { home ->
        home.actions.firstOrNull { it.key in DAY_STEPS && it.style == "primary" }?.let { home to it }
    } ?: open.firstNotNullOfOrNull { home ->
        home.actions.firstOrNull { home.reportLate && it.key == CrewDayHomeViewModel.DONE }?.let { home to it }
    }
}

internal fun CrewDayHomeDto.has(step: String): Boolean = actions.any { it.key == step }

/** What each step of a stop does from the day's page. */
@Composable
internal fun stopSteps(
    home: CrewDayHomeDto,
    day: CrewDayDetailDto,
    actions: CrewDayBoardActions,
    viewModel: CrewDayBoardViewModel,
): (key: String, minutes: Int) -> Unit {
    val scope = rememberCoroutineScope()
    return { key, minutes ->
        when (key) {
            "on_the_way" -> viewModel.onTheWay(home.id, minutes)
            "start" -> viewModel.startWork(home.id)
            in SIMPLE_STEPS -> viewModel.simple(home.id, key)
            CrewDayHomeViewModel.DONE ->
                scope.launch {
                    viewModel.beginReport(home, day)
                    actions.onReport(viewModel.businessId, home.id)
                }
            else -> actions.onOpenHome(home.id, key)
        }
    }
}

/** The stop to do now, whole: where, how to get in, and one large button that changes. [onOpen]: its own page, if there is more. */
@Composable
internal fun StopCard(
    home: CrewDayHomeDto,
    step: CrewDayActionDto,
    place: CrewDayStopPlace,
    busy: String?,
    onStep: (key: String, minutes: Int) -> Unit,
    onOpen: (() -> Unit)? = null,
) {
    var minutes by rememberSaveable(home.id) { mutableIntStateOf(USUAL_ARRIVAL) }
    CrewDayCard(
        modifier =
            Modifier
                .border(2.dp, PantopusColors.business, RoundedCornerShape(Radii.xl))
                .testTag("crewDay.nextStop"),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Stop ${place.number} of ${place.of}",
                    style = smallBold,
                    color = PantopusColors.business,
                    modifier = Modifier.weight(1f),
                )
                CrewDayChip(home.state.label, home.state.tone)
            }
            CrewDayHeading(home.address?.line ?: home.label, style = PantopusTextStyle.h2)
            CrewDayQuiet(listOfNotNull(home.label.takeIf { home.address != null }, home.details).joinToString(", "))
        }
        home.startedText?.let { CrewDayQuiet(it) }
        ReportBy(home)
        home.note?.takeIf(String::isNotBlank)?.let {
            Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        HowToGetIn(home)
        if (step.key == "on_the_way") ArrivalPicker(minutes, home.agreedUntilText) { minutes = it }
        CrewDayButton(
            step.label,
            { onStep(step.key, minutes) },
            Modifier.heightIn(min = 56.dp).testTag("crewDay.nextStop.${step.key}"),
            busy = busy == step.key,
            enabled = busy == null || busy == step.key,
        )
        if (home.has(HERE)) {
            CrewDayButton(
                "We're here",
                { onStep(HERE, minutes) },
                Modifier.testTag("crewDay.nextStop.here"),
                CrewDayButtonStyle.Secondary,
                busy = busy == HERE,
                enabled = busy == null || busy == HERE,
            )
        }
        StopTools(home) { onStep(it, minutes) }
        onOpen?.let {
            CrewDayButton("Open this home", it, Modifier.testTag("crewDay.nextStop.open"), CrewDayButtonStyle.Quiet)
        }
    }
}

internal const val BLOCKED = "cant_get_in"

/** By when this home's report is due, or that a late one still counts. */
@Composable
internal fun ReportBy(home: CrewDayHomeDto) {
    // Stopped work isn't reported done: what was finished is asked for on its own.
    val text = home.reportByText?.takeIf { home.stop == null } ?: return
    if (home.reportLate) CrewDayCaution(text, icon = PantopusIcon.Clock) else CrewDayIconLine(PantopusIcon.Clock, text, style = smallBold)
}

/** The way there, what to do when it can't be done now, and under them, on every step of the day, how to stop. */
@Composable
internal fun StopTools(
    home: CrewDayHomeDto,
    onStep: (String) -> Unit,
) {
    val context = LocalContext.current
    val address = home.address
    val directions: (@Composable (Modifier) -> Unit)? =
        address?.let {
            { modifier ->
                CrewDayButton(
                    "Directions",
                    { context.openCrewDayDirections(it) },
                    modifier.testTag("crewDay.directions"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.Navigation,
                )
            }
        }
    val blocked: (@Composable (Modifier) -> Unit)? =
        if (!home.has(BLOCKED)) {
            null
        } else {
            { modifier ->
                CrewDayButton(
                    "Can't get in",
                    { onStep(BLOCKED) },
                    modifier.testTag("crewDay.step.$BLOCKED"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.Lock,
                )
            }
        }
    when {
        directions != null && blocked != null -> CrewDayPair(directions, blocked)
        directions != null -> directions(Modifier)
        blocked != null -> blocked(Modifier)
    }
    home.actions.firstOrNull { it.key == STOP }?.let { stop ->
        CrewDayButton(
            stop.label,
            { onStep(STOP) },
            Modifier.testTag("crewDay.step.$STOP"),
            CrewDayButtonStyle.Stop,
            PantopusIcon.TriangleAlert,
        )
    }
}

private const val BY_RULE = "The address and access instructions open to the people on the route at 5 PM the evening before."

/** The household's own words on getting in, or when they and the address open. */
@Composable
internal fun HowToGetIn(home: CrewDayHomeDto) {
    val access = home.accessNote
    val waits = home.state.group in ON_ROUTE_GROUPS && !home.reportLate
    if (home.address == null && waits) {
        CrewDayIconLine(
            PantopusIcon.MapPin,
            home.addressOpensText?.let { "The address: ${it.replaceFirstChar(Char::lowercase)}." } ?: BY_RULE,
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
    }
    if (!access.isNullOrBlank()) {
        CrewDayCaution(access, Modifier.testTag("crewDay.accessNote"), PantopusIcon.KeyRound)
    } else if (home.hasAccessNote && waits) {
        CrewDayIconLine(
            PantopusIcon.KeyRound,
            home.accessOpensText?.let { "Access instructions: ${it.replaceFirstChar(Char::lowercase)}." }
                ?: "There are access instructions. The people on the route see them with the address.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
    }
}

private val ON_ROUTE_GROUPS = setOf("reserved", "ready", "waiting")

/** What was agreed at this home, and what isn't part of it. */
@Composable
internal fun AgreedWork(
    title: String,
    agreed: List<String>,
    excluded: List<String> = emptyList(),
) {
    if (agreed.isEmpty()) return
    CrewDayCard(title = title, modifier = Modifier.testTag("crewDay.agreed")) {
        CrewDayChecks(agreed)
        if (excluded.isNotEmpty()) CrewDayNamed("Not included", excluded.sentences())
    }
}
