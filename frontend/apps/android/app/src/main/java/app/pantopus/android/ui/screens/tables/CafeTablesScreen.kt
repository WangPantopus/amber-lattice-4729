package app.pantopus.android.ui.screens.tables

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.tables.CafeAnswerRequest
import app.pantopus.android.data.api.models.tables.CafeTableDto
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionCard
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.plans.components.PlanTimePickerDialog
import app.pantopus.android.ui.screens.settings.rules.CareEmpty
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

private const val HOLD = "table_hold"
private const val OTHER = "table_other_time"
private const val NO = "table_no"
private const val TAKE_BACK = "table_take_back"
private const val STOP = "table_stop"
private const val OFFER = "offer"
private const val BACK = "back"

private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val DAY_AND_CLOCK = DateTimeFormatter.ofPattern("EEEE 'at' h:mm a", Locale.US)
private val DATE_AND_CLOCK = DateTimeFormatter.ofPattern("EEEE, MMMM d 'at' h:mm a", Locale.US)
private const val WEEK_DAYS = 6L

private fun Instant.words(
    zone: ZoneId,
    format: DateTimeFormatter,
): String = atZone(zone).format(format)

/** From a week on a weekday alone could be any of several. */
private fun Instant.dayWords(zone: ZoneId): String =
    words(zone, if (isAfter(Instant.now().plus(WEEK_DAYS, ChronoUnit.DAYS))) DATE_AND_CLOCK else DAY_AND_CLOCK)

/** The list, or one of its requests ([CafeTablesViewModel.requestId]). */
@Composable
fun CafeTablesScreen(
    onBack: () -> Unit,
    onOpen: (requestId: String) -> Unit,
    viewModel: CafeTablesViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.read()
        onPauseOrDispose {}
    }
    LookAgain(endsAt = null, soon = false, look = viewModel::read)
    val id = viewModel.requestId
    val requests = ui.requests
    CarePage(
        if (id == null) "Table requests" else "Table request",
        onBack = onBack,
        modifier = Modifier.testTag("cafeTables.screen").restsAfterAChange(viewModel, viewModel::justChanged),
    ) {
        val one = id?.let(ui::one)
        when {
            one != null -> OneRequest(one, ui, online, viewModel)
            requests == null && ui.isRefused ->
                GoneWords("Your role can't open table requests. Ask the business owner for access.")
            requests == null && ui.failed ->
                CareEmpty(
                    PantopusIcon.CloudOff,
                    "Couldn't load table requests",
                    "It may be your connection, or it may be us.",
                    "Try again",
                    viewModel::read,
                    Modifier.testTag("cafeTables.error"),
                    violet = false,
                    busy = ui.reading,
                )
            requests == null -> CareRowsPlaceholder(rows = 3)
            id != null -> if (ui.reading) CareRowsPlaceholder(rows = 2) else GoneWords("This request has ended.")
            requests.isEmpty() -> GoneWords("Nobody has asked for a table right now.")
            else -> RequestList(requests, ui.showsPlaces, onOpen)
        }
    }
}

@Composable
private fun RequestList(
    requests: List<CafeTableDto>,
    showsPlaces: Boolean,
    onOpen: (String) -> Unit,
) {
    val (waiting, rest) = requests.partition { it.state == "asked" }
    listOf("Waiting for you" to waiting, "Nothing to answer" to rest).filter { it.second.isNotEmpty() }.forEach { (title, some) ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            CareSectionTitle(title)
            CareRows(some) { one ->
                val stands = if (one.state == "asked") one.answerLine ?: one.from else one.note ?: one.from
                CareRow(
                    PantopusIcon.Store,
                    CareTone.Business,
                    one.title,
                    listOfNotNull(one.line, one.place.takeIf { showsPlaces }, stands).joinToString("\n"),
                    { onOpen(one.id) },
                    Modifier.testTag("cafeTables.row.${one.state}"),
                )
            }
        }
    }
}

/** What a button of the request does; what needs a second word first comes back as its question. */
private fun CafeTablesViewModel.press(
    key: String,
    request: CafeTableDto,
    times: CafeTimes?,
): TableQuestion? {
    val name = request.firstName
    when (key) {
        HOLD -> times?.until?.let { answer(request, HOLD, CafeAnswerRequest("hold", until = it.toString())) }
        OFFER ->
            times?.offered?.let { at ->
                answer(request, OFFER, CafeAnswerRequest("other_time", at = at.toString(), until = times.until?.toString()))
            }
        OTHER -> offer(true)
        BACK -> offer(false)
        NO ->
            return TableQuestion("Tell $name you can't?", null, "Tell $name", "Not yet", isFinal = false) {
                answer(request, NO, CafeAnswerRequest("no"))
            }
        TAKE_BACK ->
            return TableQuestion("Tell $name you can't hold it?", "You can't hold it again after this.", "Tell $name", "Keep holding it") {
                answer(request, TAKE_BACK, CafeAnswerRequest("take_back"))
            }
    }
    return null
}

@Composable
private fun OneRequest(
    request: CafeTableDto,
    ui: CafeTablesUi,
    online: Boolean,
    viewModel: CafeTablesViewModel,
) {
    val times = remember(request, ui.draft, ui.problem) { request.times(ui.draft) }
    var asks by remember { mutableStateOf<TableQuestion?>(null) }
    asks?.let { AskFirst(it, onClose = { asks = null }) }
    val offers = ui.draft.offers && request.state == "asked"
    BackHandler(enabled = offers) { viewModel.offer(false) }
    val holds = offers || request.action(HOLD) != null
    DecisionCard(
        cafeUi(request, ui, times, online),
        onButton = { asks = viewModel.press(it.key, request, times) ?: asks },
        modifier = Modifier.testTag("cafeTable.${request.state}"),
        extra = if (holds && times != null) ({ CafeTimeRows(request, ui, times, offers, viewModel) }) else null,
    )
    if (offers) return
    request.action(STOP)?.let { stop ->
        val question = stopQuestion { viewModel.answer(request, STOP, CafeAnswerRequest("stop")) }
        CareTextAction(stop.label, { if (ui.busy == null && online) asks = question }, Modifier.testTag("cafeTable.stop"))
    }
    request.stopLine?.let { Text(it, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary) }
}

private fun stopQuestion(onYes: () -> Unit) =
    TableQuestion(
        "Stop getting requests like this?",
        "Requests that wait are answered with “We can't”. You can turn them on again in your ordering settings.",
        "Stop them",
        "Keep getting them",
        onYes = onYes,
    )

private fun CafeTablesUi.button(
    label: String,
    key: String,
    online: Boolean,
    fits: Boolean = true,
) = DecisionButton(
    if (busy == key) "Saving…" else label,
    key,
    busy = busy == key,
    enabled = fits && online && (busy == null || busy == key),
)

private fun CafeTablesUi.warning(online: Boolean): DecisionFact? =
    if (online) problem?.let { DecisionFact(PantopusIcon.AlertCircle, it) } else DecisionFact(PantopusIcon.WifiOff, OFFLINE_LOOK)

/** Another time that day, for the person to say yes or no to. */
private fun offerUi(
    request: CafeTableDto,
    ui: CafeTablesUi,
    times: CafeTimes?,
    online: Boolean,
): DecisionUi {
    val offered = times?.offered?.takeIf { times.offerFits }?.words(times.zone, CLOCK)
    val fits = offered != null && times?.untilFits == true
    return DecisionUi(
        PantopusIcon.Clock,
        CareTone.Business,
        "Offer another time",
        "${request.from}. They asked for ${request.line}." + request.place?.takeIf { ui.showsPlaces }?.let { " $it." }.orEmpty(),
        warning = ui.warning(online),
        primary = ui.button(offered?.let { "Offer $it" } ?: "Offer this time", OFFER, online, fits),
        quiet = listOf(DecisionButton("Back", BACK, enabled = ui.busy == null)),
        ifNothing = request.nothingLine,
        business = true,
    )
}

private fun cafeUi(
    request: CafeTableDto,
    ui: CafeTablesUi,
    times: CafeTimes?,
    online: Boolean,
): DecisionUi {
    val asked = request.state == "asked"
    if (ui.draft.offers && asked) return offerUi(request, ui, times, online)
    return DecisionUi(
        PantopusIcon.Store,
        CareTone.Business,
        request.title,
        request.line,
        facts =
            listOfNotNull(
                DecisionFact(PantopusIcon.Users, request.from),
                request.place?.takeIf { ui.showsPlaces }?.let { DecisionFact(PantopusIcon.MapPin, it) },
                request.note?.let { DecisionFact(PantopusIcon.Info, it) },
                request.answerLine?.takeIf { asked }?.let { DecisionFact(PantopusIcon.Clock, it) },
            ),
        warning = ui.warning(online),
        primary = request.action(HOLD)?.let { ui.button(it.label, HOLD, online, fits = times?.untilFits == true) },
        outlined = request.action(TAKE_BACK)?.let { ui.button(it.label, TAKE_BACK, online) },
        quiet = listOf(OTHER, NO).mapNotNull { key -> request.action(key)?.let { ui.button(it.label, key, online) } },
        ifNothing = request.nothingLine?.takeIf { asked },
        business = true,
    )
}

/** The time they would offer, and until when the table is held. */
@Composable
private fun CafeTimeRows(
    request: CafeTableDto,
    ui: CafeTablesUi,
    times: CafeTimes,
    offers: Boolean,
    viewModel: CafeTablesViewModel,
) {
    var picksTime by remember { mutableStateOf(false) }
    var picksUntil by remember { mutableStateOf(false) }
    val locked = ui.busy != null
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (offers) {
            val time = ui.draft.time?.format(CLOCK)
            val button = if (time == null) "Choose" else "Change"
            TimeLine("The same day at", time ?: "Choose a time", button, "cafeTable.time", locked) { picksTime = true }
        }
        val until =
            when {
                times.until == null -> "Choose a time"
                times.isProposed && request.holdUntilLine != null -> request.holdUntilLine.orEmpty()
                else -> times.until.dayWords(times.zone)
            }
        TimeLine("Hold it until", until, "Change", "cafeTable.until", locked) { picksUntil = true }
        if (!times.untilFits) {
            Text(
                "Hold it for at least an hour from now, and not after the table itself.",
                fontSize = 14.sp,
                lineHeight = 19.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.warning,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
    if (picksTime) {
        PlanTimePickerDialog(
            initial = ui.draft.time ?: instantOf(request.at)?.atZone(times.zone)?.toLocalTime() ?: java.time.LocalTime.NOON,
            onPicked = {
                picksTime = false
                viewModel.offerAt(it)
            },
            onDismiss = { picksTime = false },
        )
    }
    if (picksUntil) {
        FutureDateTimePickerDialogs(
            initial = times.until?.atZone(times.zone)?.toLocalDateTime(),
            onPicked = {
                picksUntil = false
                viewModel.holdUntil(it)
            },
            onDismiss = { picksUntil = false },
        )
    }
}

@Composable
@Suppress("LongParameterList") // a line, its value and its button
private fun TimeLine(
    label: String,
    value: String,
    button: String,
    tag: String,
    locked: Boolean,
    onChange: () -> Unit,
) = Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    Column(modifier = Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
        Text(label, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        Text(value, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    }
    CareTextAction(button, { if (!locked) onChange() }, Modifier.testTag(tag))
}
