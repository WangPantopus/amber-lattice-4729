package app.pantopus.android.ui.screens.crewday.mine

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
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
import app.pantopus.android.data.api.models.crewday.CrewDayReservationLineDto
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
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayTotalUnknown
import app.pantopus.android.ui.screens.crewday.CrewDayWhenClosed
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.exactRows
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.priceWords
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.screens.crewday.visit.CrewDayCardHost
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private const val OPEN = "open"
private const val ASSIGNED = "assigned"
internal const val RESERVATION_ENDED = "ended"

/** It can still be left: no visit came of it yet. */
internal val CrewDayReservationLineDto.waits: Boolean get() = status == OPEN || status == ASSIGNED

internal val CrewDayMyReservationDto.waits: Boolean get() = status == OPEN || status == ASSIGNED

private const val NOTHING_HELD = "Reserving doesn't hold or charge anything yet."

/** Certain only until a crew said yes, for a visit can have its hold by then, and not while a yes is out that nobody answered. */
@Composable
private fun nothingHeld(viewModel: CrewDayReserveViewModel): Boolean {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val unsure by viewModel.unsure.collectAsStateWithLifecycle()
    val mine = state.loaded?.mine
    return !unsure && (mine == null || mine.waits || mine.status == RESERVATION_ENDED)
}

/** A crew is checking it. */
internal val CrewDayReservationLineDto.checked: Boolean get() = status == ASSIGNED

/** Reserving before a crew has said yes: choosing, reading the exact words, and then the reservation as it stands. */
@Composable
@Suppress("CyclomaticComplexMethod")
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
    CrewDayWhenClosed(state) { leaving = false }
    CrewDayCardHost(ask, viewModel::cardAskShown, viewModel::cardFormEnded)
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            leaving = false
            // What became of it stands on the street's own page.
            if (done.key == CrewDayReserveViewModel.LEAVE) onBack()
        }
    }
    // One that became a visit meanwhile is shown as that: there is nothing left to change.
    val mine = state.loaded?.mine?.takeUnless { (changing && it.waits) || it.status == RESERVATION_ENDED }
    val sending = busy == CrewDayReserveViewModel.YES
    val back: () -> Unit =
        when {
            // The yes is on its way: its answer is said here.
            sending -> ({})
            mine != null -> onBack
            words != null -> viewModel::backToChoosing
            changing -> viewModel::keepAsItIs
            else -> onBack
        }
    BackHandler(enabled = sending || (mine == null && (words != null || changing)), onBack = back)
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
            mine != null -> Mine(page, mine, busy, problem, viewModel, onOpenVisit) { leaving = true }
            now != null -> {
                val home = page.homes.firstOrNull { it.homeId == picked?.homeId }?.label
                ReadAndAgree(now, home, busy, problem, changing, viewModel)
            }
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
    // A home that changes its reservation may, though the page says that nothing new can be reserved.
    val may = page.can.reserve || page.mine?.can?.change == true
    Column(modifier = Modifier.fillMaxSize()) {
        CrewDayColumn(modifier = Modifier.weight(1f)) {
            if (nothingHeld(viewModel)) Text(NOTHING_HELD, style = smallBold, color = PantopusColors.appText)
            // While a reservation is changed it stays with its home.
            if (page.mine?.can?.change != true) WhichHome(page, viewModel)
            if (!may) {
                page.why?.let { CrewDayStateCard("info", it, null) }
                return@CrewDayColumn
            }
            if (viewModel.mayMatch(page)) {
                Question("How do you want to reserve?") {
                    CrewDayChoice(
                        picks.mode == THIS_CREW,
                        { viewModel.pickMode(THIS_CREW) },
                        "Reserve one crew",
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
            CrewDayHeading(if (picks.mode == MATCH_ME) "Which days are fine for you?" else "Which crew and day?")
            page.offers.forEach { offer ->
                DayToPick(offer, picks, page.mine?.alternatives?.firstOrNull { it.offerId == offer.offerId }?.workText, viewModel)
            }
        }
        CrewDayBottomBar {
            CrewDayProblem(problem)
            CrewDayButton(
                "Next: read and agree",
                viewModel::readWords,
                Modifier.testTag("crewDays.reserve.next"),
                busy = busy == CrewDayReserveViewModel.WORDS,
                enabled = may,
            )
        }
    }
}

/** Each home of the person on that street has its own prices, and may have its own reservation. */
@Composable
private fun WhichHome(
    page: CrewDayReservationDto,
    viewModel: CrewDayReserveViewModel,
) {
    if (page.homes.size < 2) return
    Question("Which home?") {
        page.homes.forEach { home ->
            CrewDayChoice(home.homeId == page.homeId, { viewModel.pickHome(home.homeId) }, home.label)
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
    /** What was reserved there before, in words. */
    before: String?,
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
        offer.rainText?.let { CrewDayQuiet(it) }
        if (day == null) return@CrewDayCard
        if (day.optionId.isEmpty() && before != null) CrewDayQuiet("You reserved: $before. Pick it again, extras too.")
        if (offer.options.size > 1 || day.optionId.isEmpty()) {
            Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text("What fits your home?", style = smallBold, color = PantopusColors.appText)
                offer.options.forEach { option ->
                    CrewDayChoice(
                        option.optionId == day.optionId,
                        { viewModel.changeDay(day.copy(optionId = option.optionId)) },
                        option.label,
                        detail = option.priceWords.takeIf { option.taxAdded },
                        aside = option.priceWords.takeUnless { option.taxAdded },
                    )
                }
            }
        } else {
            offer.options.firstOrNull()?.let { CrewDayQuiet("${it.label}${if (it.taxAdded) ". " else ", "}${it.priceWords}") }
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
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ReadAndAgree(
    words: CrewDayReservePreviewDto,
    home: String?,
    busy: String?,
    problem: String?,
    changing: Boolean,
    viewModel: CrewDayReserveViewModel,
) {
    val agreed by viewModel.agreed.collectAsStateWithLifecycle()
    // Without the tick the page goes to it: on a long page it is out of sight.
    val tick = remember { BringIntoViewRequester() }
    var missed by remember { mutableIntStateOf(0) }
    LaunchedEffect(missed) { if (missed > 0) tick.bringIntoView() }
    val untold = problem == CrewDayReserveViewModel.TICK_FIRST
    Column(modifier = Modifier.fillMaxSize()) {
        // Other words start at their own top.
        key(words.version) {
            CrewDayColumn(modifier = Modifier.weight(1f)) {
                val days = words.alternatives.size
                if (nothingHeld(viewModel)) Text(NOTHING_HELD, style = smallBold, color = PantopusColors.appText)
                Text(
                    listOfNotNull(
                        if (days > 1) {
                            "As soon as one of these days has a place for you, the visit is yours. We don't ask you again."
                        } else {
                            "When the crew says yes, the visit is yours. We don't ask you again."
                        },
                        home?.takeIf(String::isNotBlank)?.let { "It is for $it." },
                    ).joinToString(" "),
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appText,
                )
                words.alternatives.forEach { day ->
                    AgreedDay(day, asked = true) {
                        Text(day.consentText, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
                    }
                }
                if (!words.priced) return@CrewDayColumn
                Text(words.consentText, style = PantopusTextStyle.body, color = PantopusColors.appText)
                Column(Modifier.bringIntoViewRequester(tick), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    CrewDayChoice(
                        agreed,
                        { viewModel.agree(!agreed) },
                        if (days > 1) "I agree to this for each of these $days days." else "I agree to this.",
                        Modifier.testTag("crewDays.reserve.agree"),
                        multiple = true,
                    )
                    if (untold) CrewDayProblem(problem)
                }
                CrewDayCard(title = "Your card") {
                    val which = if (changing) "The one you saved stays." else "We save it now."
                    val held = if (nothingHeld(viewModel)) " Nothing is held until 24 to 48 hours before your visit." else ""
                    CrewDayQuiet("$which$held")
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
            if (!untold) CrewDayProblem(problem)
            val unsure by viewModel.unsure.collectAsStateWithLifecycle()
            if (unsure) {
                CheckAgain(busy, viewModel)
            } else if (words.priced) {
                CrewDayButton(
                    "Reserve",
                    {
                        if (!agreed) missed++
                        viewModel.reserve(newCard = !changing)
                    },
                    Modifier.testTag("crewDays.reserve.yes"),
                    busy = busy == CrewDayReserveViewModel.YES,
                )
            }
            CrewDayQuiet("You can leave free until the crew starts the work.")
        }
    }
}

/** In place of any other yes, while nobody knows what became of the last one. */
@Composable
private fun CheckAgain(
    busy: String?,
    viewModel: CrewDayReserveViewModel,
) = CrewDayButton(
    "Check again",
    viewModel::checkAgain,
    Modifier.testTag("crewDays.reserve.check"),
    CrewDayButtonStyle.Secondary,
    busy = busy == CrewDayReserveViewModel.CHECK,
)

@Composable
private fun AgreedDay(
    day: CrewDayAgreedDayDto,
    /** Before the yes: without a total there is none, and the card says why. */
    asked: Boolean = false,
    words: @Composable () -> Unit,
) {
    CrewDayCard(title = day.crewName) {
        day.stateText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        CrewDayQuiet(day.whenText)
        val work = day.workText ?: day.lineItems.joinToString(", ") { it.label }
        val total = (if (day.taxAdded) day.totalCents else day.priceCents).takeIf { day.priced || !asked }
        val rows = if (day.taxAdded) day.exactRows(work) else emptyList()
        if (rows.isEmpty()) {
            Text(work + total?.let { ", ${crewDollars(it)} including tax" }.orEmpty(), style = smallBold, color = PantopusColors.appText)
        } else {
            CrewDayRows(rows, lined = true)
        }
        if (asked && !day.priced) CrewDayTotalUnknown()
        if (day.first) CrewDayQuiet("My first choice")
        day.rainText?.let { CrewDayQuiet(it) }
        words()
    }
}

/** Closed at first: they were read before the yes, and can be read again whole. */
@Composable
private fun WordsAgreedTo(text: String) {
    var open by rememberSaveable { mutableStateOf(false) }
    CrewDayButton(
        "The work and the words you agreed to",
        { open = !open },
        style = CrewDayButtonStyle.Quiet,
        icon = if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
    )
    if (open) Text(text, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
}

/** The reservation as it stands, in the server's words. */
@Composable
private fun Mine(
    page: CrewDayReservationDto,
    mine: CrewDayMyReservationDto,
    busy: String?,
    problem: String?,
    viewModel: CrewDayReserveViewModel,
    onOpenVisit: (String) -> Unit,
    onLeave: () -> Unit,
) {
    CrewDayColumn(stands = "${mine.status}${mine.title}") {
        WhichHome(page, viewModel)
        mine.lastText?.takeIf(String::isNotBlank)?.let { CrewDayStateCard("neutral", it, null) }
        CrewDayStateCard(
            "info",
            mine.title,
            mine.text,
            deadline = mine.answerByText ?: mine.endsText,
        )
        CrewDayProblem(problem)
        val unsure by viewModel.unsure.collectAsStateWithLifecycle()
        if (unsure) CheckAgain(busy, viewModel)
        mine.bookingId?.let { visit ->
            CrewDayButton("Open my visit", { onOpenVisit(visit) }, Modifier.testTag("crewDays.reserve.visit"))
        }
        if (mine.alternatives.isNotEmpty()) {
            CrewDayHeading("What you agreed to")
            mine.alternatives.forEach { day -> key(day.offerId) { AgreedDay(day) { WordsAgreedTo(day.consentText) } } }
        }
        mine.card?.let { card -> CrewDayQuiet("Card: ${card.label}.") }
        if (mine.can.change) {
            CrewDayButton(
                if (mine.can.renew) "Keep or change my reservation" else "Change my reservation",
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
