package app.pantopus.android.ui.screens.crewday.mine

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayAgreedDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyReservationDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationDto
import app.pantopus.android.data.api.models.crewday.CrewDayReserveOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservePreviewDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.screens.crewday.visit.CrewDayCardHost
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private const val OPEN = "open"
private const val ASSIGNED = "assigned"
private const val ENDED = "ended"

/** Reserving before a crew has said yes: choosing, reading the exact words, and then the reservation as it stands. */
@Composable
fun CrewDayReserveScreen(
    onBack: () -> Unit,
    onOpenVisit: (bookingId: String) -> Unit,
    viewModel: CrewDayReserveViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val picks by viewModel.picks.collectAsStateWithLifecycle()
    val words by viewModel.preview.collectAsStateWithLifecycle()
    val changing by viewModel.changing.collectAsStateWithLifecycle()
    val ask by viewModel.cardAsk.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var leaving by rememberSaveable { mutableStateOf(false) }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    CrewDayCardHost(ask, viewModel::cardAskShown, viewModel::cardFormEnded)
    LaunchedEffect(Unit) {
        viewModel.done.collect {
            leaving = false
            it.notice?.let(toast::success)
        }
    }
    val mine = state.loaded?.mine?.takeUnless { changing }
    val back: () -> Unit =
        when {
            mine != null -> onBack
            words != null -> viewModel::backToChoosing
            changing -> viewModel::keepAsItIs
            else -> onBack
        }
    BackHandler(enabled = mine == null && (words != null || changing), onBack = back)
    val title =
        when {
            mine != null -> "Your reservation"
            words != null -> "Read this before you reserve"
            else -> "Reserve your visit"
        }
    CrewDayPage(title, back, state, viewModel::load, "crewDays.reserve", toast) { page ->
        val now = words
        val picked = picks
        when {
            mine != null -> Mine(mine, busy, problem, viewModel, onBack, onOpenVisit) { leaving = true }
            now != null -> ReadAndAgree(now, busy, problem, changing, viewModel)
            picked != null -> Choosing(page, picked, busy, problem, viewModel)
        }
    }
    val reserved = mine ?: return
    if (leaving && reserved.can.leave) {
        CrewDaySheet("Leave your reservation?", { leaving = false }, "crewDays.reserve.leave", subhead = reserved.leaveText) {
            CrewDayProblem(problem)
            CrewDayButton(
                "Yes, leave",
                viewModel::leave,
                Modifier.testTag("crewDays.reserve.leave.yes"),
                busy = busy == CrewDayReserveViewModel.LEAVE,
            )
            CrewDayButton("Stay", { leaving = false }, style = CrewDayButtonStyle.Secondary)
        }
    }
}

@Composable
private fun Choosing(
    page: CrewDayReservationDto,
    picks: CrewDayPicks,
    busy: String?,
    problem: String?,
    viewModel: CrewDayReserveViewModel,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        CrewDayColumn(modifier = Modifier.weight(1f)) {
            Text("Nothing is held now, and nothing is charged.", style = smallBold, color = PantopusColors.appText)
            if (!page.can.reserve) {
                page.why?.let { CrewDayStateCard("info", it, null) }
                return@CrewDayColumn
            }
            if (page.can.match) {
                Question("How do you want to reserve?") {
                    CrewDayChoice(
                        picks.mode == THIS_CREW,
                        { viewModel.pickMode(THIS_CREW) },
                        "Reserve this crew",
                        Modifier.testTag("crewDays.reserve.thisCrew"),
                        detail = "One crew on one day, and no other.",
                    )
                    CrewDayChoice(
                        picks.mode == MATCH_ME,
                        { viewModel.pickMode(MATCH_ME) },
                        "Let Pantopus match me",
                        Modifier.testTag("crewDays.reserve.matchMe"),
                        detail = "Pick every day that's fine, up to ${page.most}. You get one of them, and no other.",
                    )
                }
            }
            if (page.homes.size > 1) {
                Question("Which home?") {
                    page.homes.forEach { home ->
                        CrewDayChoice(home.homeId == picks.homeId, { viewModel.pickHome(home.homeId) }, home.label)
                    }
                }
            }
            CrewDayHeading(if (picks.mode == MATCH_ME) "Which days are fine for you?" else "Which crew and day?")
            page.offers.forEach { offer -> DayToPick(offer, picks, viewModel) }
        }
        CrewDayBottomBar {
            CrewDayProblem(problem)
            CrewDayButton(
                "Next: read and agree",
                viewModel::readWords,
                Modifier.testTag("crewDays.reserve.next"),
                busy = busy == CrewDayReserveViewModel.WORDS,
                enabled = page.can.reserve,
            )
        }
    }
}

@Composable
private fun Question(
    ask: String,
    choices: @Composable () -> Unit,
) = Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    CrewDayHeading(ask)
    choices()
}

@Composable
private fun DayToPick(
    offer: CrewDayReserveOfferDto,
    picks: CrewDayPicks,
    viewModel: CrewDayReserveViewModel,
) {
    val many = picks.mode == MATCH_ME
    val day = picks.days.firstOrNull { it.offerId == offer.offerId }
    CrewDayCard(modifier = Modifier.testTag("crewDays.reserve.day.${offer.offerId}")) {
        val name = offer.crew?.name.orEmpty()
        val at = listOf("${offer.dateText}, ${offer.windowText}", offer.needsText.orEmpty()).filter(String::isNotBlank).joinToString(". ")
        if (!offer.can.reserve) {
            Text(name, style = smallBold, color = PantopusColors.appText)
            CrewDayQuiet(at)
            offer.why?.let { CrewDayQuiet(it) }
            return@CrewDayCard
        }
        CrewDayChoice(day != null, { viewModel.pickDay(offer) }, name, detail = at, multiple = many)
        if (day == null) return@CrewDayCard
        if (offer.options.size > 1) {
            Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text("What fits your home?", style = smallBold, color = PantopusColors.appText)
                offer.options.forEach { option ->
                    CrewDayChoice(
                        option.optionId == day.optionId,
                        { viewModel.changeDay(day.copy(optionId = option.optionId)) },
                        option.label,
                        aside = crewDollars(option.priceCents),
                    )
                }
            }
        } else {
            offer.options.firstOrNull()?.let { CrewDayQuiet("${it.label}, ${crewDollars(it.priceCents)}") }
        }
        if (offer.addOns.isNotEmpty()) {
            Text("Anything else?", style = smallBold, color = PantopusColors.appText)
            offer.addOns.forEach { extra ->
                val on = extra.id in day.addOns
                CrewDayChoice(
                    on,
                    { viewModel.changeDay(day.copy(addOns = if (on) day.addOns - extra.id else day.addOns + extra.id)) },
                    extra.label,
                    aside = extra.priceCents?.let { "+${crewDollars(it)}" },
                    multiple = true,
                )
            }
        }
        if (many) {
            CrewDayChoice(
                picks.first == offer.offerId,
                { viewModel.pickFirst(offer.offerId) },
                "My first choice",
                detail = "We try this one first. It isn't a promise.",
                multiple = true,
            )
        }
    }
}

/** The very words that are kept, whole, and one yes to them. */
@Composable
private fun ReadAndAgree(
    words: CrewDayReservePreviewDto,
    busy: String?,
    problem: String?,
    changing: Boolean,
    viewModel: CrewDayReserveViewModel,
) {
    val agreed by viewModel.agreed.collectAsStateWithLifecycle()
    Column(modifier = Modifier.fillMaxSize()) {
        // Other words start at their own top.
        key(words.version) {
            CrewDayColumn(modifier = Modifier.weight(1f)) {
                words.alternatives.forEach { AgreedDay(it) }
                Text(words.consentText, style = PantopusTextStyle.body, color = PantopusColors.appText)
                val days = words.alternatives.size
                CrewDayChoice(
                    agreed,
                    { viewModel.agree(!agreed) },
                    if (days > 1) "I agree to this for each of these $days days." else "I agree to this.",
                    Modifier.testTag("crewDays.reserve.agree"),
                    multiple = true,
                )
                CrewDayCard(title = "Your card") {
                    CrewDayQuiet("We save it now. Nothing is held until 24 to 48 hours before your visit.")
                    if (changing) {
                        CrewDayButton(
                            "Use another card",
                            { viewModel.reserve(newCard = true) },
                            Modifier.testTag("crewDays.reserve.otherCard"),
                            CrewDayButtonStyle.Secondary,
                            enabled = busy == null,
                        )
                    }
                }
            }
        }
        CrewDayBottomBar {
            CrewDayProblem(problem)
            CrewDayButton(
                "Reserve",
                { viewModel.reserve(newCard = !changing) },
                Modifier.testTag("crewDays.reserve.yes"),
                busy = busy == CrewDayReserveViewModel.YES,
            )
            CrewDayQuiet("You can leave free until the crew starts the work.")
        }
    }
}

@Composable
private fun AgreedDay(day: CrewDayAgreedDayDto) {
    CrewDayCard(title = day.crewName) {
        day.stateText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        CrewDayQuiet(day.whenText)
        val work = day.workText ?: day.lineItems.joinToString(", ") { it.label }
        Text("$work, ${crewDollars(day.priceCents)} including tax", style = smallBold, color = PantopusColors.appText)
        if (day.first) CrewDayQuiet("My first choice")
        Text(day.consentText, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
    }
}

/** The reservation as it stands, in the server's words. */
@Composable
private fun Mine(
    mine: CrewDayMyReservationDto,
    busy: String?,
    problem: String?,
    viewModel: CrewDayReserveViewModel,
    onBack: () -> Unit,
    onOpenVisit: (String) -> Unit,
    onLeave: () -> Unit,
) {
    CrewDayColumn(stands = "${mine.status}${mine.title}") {
        mine.lastText?.takeIf(String::isNotBlank)?.let { CrewDayStateCard("neutral", it, null) }
        CrewDayStateCard(
            if (mine.status == ENDED) "neutral" else "info",
            mine.title,
            mine.text,
            deadline = mine.answerByText ?: mine.endsText,
        )
        CrewDayProblem(problem)
        mine.bookingId?.let { visit ->
            CrewDayButton("Open my visit", { onOpenVisit(visit) }, Modifier.testTag("crewDays.reserve.visit"))
        }
        if (mine.status == ENDED) {
            CrewDayButton("Back to my street", onBack, Modifier.testTag("crewDays.reserve.street"), CrewDayButtonStyle.Secondary)
        }
        if (mine.alternatives.isNotEmpty()) {
            CrewDayHeading("What you agreed to")
            mine.alternatives.forEach { AgreedDay(it) }
        }
        mine.card?.let { card ->
            CrewDayQuiet("Card: ${card.label}." + if (mine.status == OPEN || mine.status == ASSIGNED) " Nothing is held yet." else "")
        }
        if (mine.can.change) {
            CrewDayButton(
                "Change my reservation",
                { viewModel.change(mine) },
                Modifier.testTag("crewDays.reserve.change"),
                CrewDayButtonStyle.Secondary,
                enabled = busy == null,
            )
        }
        if (mine.can.leave) {
            CrewDayButton("Leave", onLeave, Modifier.testTag("crewDays.reserve.leaveButton"), CrewDayButtonStyle.Quiet)
        }
    }
}
