package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayPhoneDto
import app.pantopus.android.data.api.models.crewday.CrewDayRouteDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayCredit
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDayButtonStyle
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private val CrewDayDetailDto.over: Boolean get() = status == "done" || calledOff

/** The day for someone who works its route and nothing more: the stop to do now, what to do there, and what comes after. */
@Composable
@Suppress("LongParameterList", "CyclomaticComplexMethod")
internal fun CrewDayWorkerRoute(
    day: CrewDayDetailDto,
    route: CrewDayRouteDto?,
    busy: String?,
    problem: String?,
    actions: CrewDayBoardActions,
    viewModel: CrewDayBoardViewModel,
    onDate: (String) -> Unit,
    onLate: () -> Unit,
) {
    val held by viewModel.held.collectAsStateWithLifecycle()
    val next = route?.nextStop(held)
    val finished = route != null && route.total > 0 && route.done == route.total
    CrewDayColumn(modifier = Modifier.testTag("crewDay.worker"), stands = "${day.state.key}${next?.first?.id}${next?.second?.key}") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            CrewDayHeading(route?.dateText ?: day.dateText, style = PantopusTextStyle.h2)
            CrewDayQuiet(
                listOfNotNull(day.title, route?.total?.takeIf { it > 0 }?.let(::stops), day.windowText).joinToString(", "),
            )
            AddressNote(day)
            day.credits.forEach { CrewDayCredit(it) }
        }
        CrewDayProblem(problem)
        OutOfReach(day, viewModel, actions)
        when {
            day.over -> CrewDayStateCard(day.state.tone, day.state.title, null)
            !day.onRoute -> {
                CrewDayStateCard(
                    "neutral",
                    "You're not on this route",
                    "Its addresses and access instructions are only for the people working it. There's nothing you need to do.",
                )
                return@CrewDayColumn
            }
        }
        Dates(day, route, onDate)
        if (route == null) return@CrewDayColumn
        route.stops.filter { it.stop != null }.forEach { StoppedStop(it, day.managerPhone, busy, actions, viewModel) }
        if (next != null) {
            val home = next.first.withoutMoney()
            val steps = stopSteps(home, day, actions, viewModel)
            StopCard(home, next.second, CrewDayStopPlace(route.stops.indexOf(next.first) + 1, route.stops.size), busy, steps)
            AgreedWork("Do here", home.agreedWork(day.included, day.addOns), day.excluded)
            NotNow(home, next.second.key, busy, actions) { steps(it, USUAL_ARRIVAL) }
        } else if (finished) {
            CrewDayStateCard("good", "Every stop is reported", "The reports arrived. Thanks.")
        } else if (!day.over && held.isEmpty() && route.stops.none { it.stop != null }) {
            Ahead(day, route)
        }
        Others(route, next?.first, busy, actions, viewModel)
        if (next != null && !next.first.reportLate) {
            CrewDayButton("Running late", onLate, style = CrewDayButtonStyle.Secondary, icon = PantopusIcon.Clock)
        }
    }
}

private fun stops(count: Int): String = "$count ${if (count == 1) "stop" else "stops"}"

/** A worker reads no prices, in the server's own lines either. */
private fun CrewDayHomeDto.withoutMoney(): CrewDayHomeDto =
    copy(priceCents = null, netCents = null, state = state.copy(line = state.line?.takeUnless { '$' in it }))

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Dates(
    day: CrewDayDetailDto,
    route: CrewDayRouteDto?,
    onDate: (String) -> Unit,
) {
    if (day.routes.size < 2) return
    FlowRow(
        modifier = Modifier.selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        day.routes.forEach { CrewDayPill("${it.dateText} (${it.total})", it.date == route?.date, { onDate(it.date) }) }
    }
}

/** Before the day: enough to load the van, and when the rest opens. */
@Composable
private fun Ahead(
    day: CrewDayDetailDto,
    route: CrewDayRouteDto,
) {
    CrewDayCard(title = "What's ahead", modifier = Modifier.testTag("crewDay.ahead")) {
        CrewDayRows(
            listOf(
                CrewDayRowText("Where", listOf(day.streetLabel, day.city).filter(String::isNotBlank).joinToString(", ")),
                CrewDayRowText("Work", "${day.serviceLabel}, ${homes(route.total)}"),
                CrewDayRowText("Hours", day.windowText),
            ),
        )
        route.stops.firstOrNull { it.address == null }?.let { HowToGetIn(it) }
    }
    AgreedWork("At each home", day.included, day.excluded)
}

private val ASIDE = setOf("extra_note", "extra", "withdraw_extra", "new_time")

/** Asked again after a tap: these open the home, with its own sheet. */
private val STOPPED_STEPS = setOf(STOP_REPORT, "resume")

/** A stop whose work was stopped stays in sight, above the next one: who was told, whether to wait, and what is still missing. */
@Composable
private fun StoppedStop(
    home: CrewDayHomeDto,
    manager: CrewDayPhoneDto?,
    busy: String?,
    actions: CrewDayBoardActions,
    viewModel: CrewDayBoardViewModel,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(home.address?.line ?: home.label)
        StoppedWork(home, manager)
        home.actions.filter { it.key in STOPPED_STEPS }.forEach { step ->
            CrewDayButton(
                step.label,
                { if (step.key in SIMPLE_STEPS) viewModel.simple(home.id, step.key) else actions.onOpenHome(home.id, step.key) },
                Modifier.testTag("crewDay.stopped.${step.key}"),
                crewDayButtonStyle(step.style),
                busy = busy == step.key,
                enabled = busy == null || busy == step.key,
            )
        }
    }
}

/** When this stop can't be done as planned. */
@Composable
private fun NotNow(
    home: CrewDayHomeDto,
    /** The step of the card above. */
    now: String,
    busy: String?,
    actions: CrewDayBoardActions,
    onStep: (String) -> Unit,
) {
    val open = { step: String -> actions.onOpenHome(home.id, step) }
    CrewDayCard(title = "Something else?") {
        // The next home is often next door: nobody has to say they are on the way first.
        if (home.has("start") && now != "start") {
            CrewDayButton(
                "Already here? Start work",
                { onStep("start") },
                Modifier.testTag("crewDay.stop.start"),
                CrewDayButtonStyle.Secondary,
                busy = busy == "start",
                enabled = busy == null || busy == "start",
            )
        }
        CrewDayButton(
            "Message this home",
            { open(CrewDayHomeViewModel.MESSAGE) },
            Modifier.testTag("crewDay.stop.message"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.MessageCircle,
        )
        home.actions.filter { it.key in ASIDE }.forEach { step ->
            CrewDayButton(step.label, { open(step.key) }, Modifier.testTag("crewDay.stop.${step.key}"), CrewDayButtonStyle.Secondary)
        }
        if (home.has(SKIP)) {
            CrewDayButton(
                "Skip for now",
                { onStep(SKIP) },
                Modifier.testTag("crewDay.stop.skip"),
                CrewDayButtonStyle.Secondary,
                busy = busy == SKIP,
                enabled = busy == null || busy == SKIP,
            )
        }
        if (home.has(STOP)) {
            CrewDayButton(
                "Damage that was already here",
                { open(DAMAGE) },
                Modifier.testTag("crewDay.stop.damage"),
                CrewDayButtonStyle.Quiet,
            )
        }
        // Someone who forgot to tap Start still sends what they did.
        val offered = home.actions.firstOrNull { it.key == CrewDayHomeViewModel.DONE && it.key != now && it.style != "primary" }
        val late = offered?.label ?: "Already done here? Report it".takeIf { home.has("start") }
        if (late != null) {
            CrewDayButton(
                late,
                { onStep(CrewDayHomeViewModel.DONE) },
                Modifier.testTag("crewDay.stop.report"),
                CrewDayButtonStyle.Quiet,
            )
        }
    }
}

/** The rest of the route: what comes after, what is done, and homes kept off it until their card is fixed. */
@Composable
private fun Others(
    route: CrewDayRouteDto,
    next: CrewDayHomeDto?,
    busy: String?,
    actions: CrewDayBoardActions,
    viewModel: CrewDayBoardViewModel,
) {
    var ordering by rememberSaveable { mutableStateOf(false) }
    val others = route.stops.filter { it.id != next?.id }
    if (others.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading(if (next == null) "The route" else "Other stops")
            (if (ordering) route.stops else others).forEach { stop ->
                val at = route.stops.indexOf(stop)
                Column {
                    HomeRow(stop.withoutMoney(), at = at + 1) { actions.onOpenHome(stop.id, null) }
                    if (ordering) {
                        MoveStop(stop, at, route.stops.size, enabled = busy == null) { to ->
                            val ids = route.stops.map { it.id }.toMutableList()
                            ids.add(to, ids.removeAt(at))
                            viewModel.setOrder(ids)
                        }
                    }
                }
            }
            if (next != null) {
                CrewDayButton(
                    if (ordering) "Done" else "Change the order",
                    { ordering = !ordering },
                    Modifier.testTag("crewDay.worker.order"),
                    CrewDayButtonStyle.Quiet,
                )
            }
        }
    }
    if (route.offRoute.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Off the route until their card is fixed")
            route.offRoute.forEach { home -> HomeRow(home.withoutMoney()) { actions.onOpenHome(home.id, null) } }
        }
    }
}
