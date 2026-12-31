@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.settings.rules

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.ai.AICareReceiptDto
import app.pantopus.android.data.api.models.ai.AICareRowDto
import app.pantopus.android.data.api.models.ai.AITakenCareResponse
import app.pantopus.android.data.api.models.deals.AgainRepeatDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.learning.asExtras
import app.pantopus.android.ui.screens.deals.work.DealControls
import app.pantopus.android.ui.screens.place.today.AfterAQuestion
import app.pantopus.android.ui.screens.place.today.TellAsk
import app.pantopus.android.ui.screens.place.today.UpdatingLine
import app.pantopus.android.ui.screens.place.today.pageAgeWords
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.root.HoldsNotices
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** The pages Taken care of opens. */
class TakenCareRoutes(
    val onBack: () -> Unit,
    /** The page about one thing, by its id. */
    val onOpenThing: (String) -> Unit,
    val onEarlier: () -> Unit,
    val onMemory: () -> Unit,
    /** "Ask for something", with nothing on the page yet. */
    val onAsk: () -> Unit,
    val onOpenLink: (String) -> Unit,
    /** "Tell the group" about the forecast. */
    val onTell: (TellAsk) -> Unit,
    /** "Review and start again", for a deal. */
    val onReviewDeal: (dealId: String) -> Unit = {},
)

private val AICareRowDto.dealLink: String?
    get() = link?.takeIf { (dealId != null || kind == DEAL_HOME) && DeepLinkRouter.canRoute(it) }

/** A button that only opens something: it works offline too, and is never at work. */
private val AICareControlDto.onlyOpens: Boolean get() = kind == "open" || kind == HOME_OPEN || kind == TELL_GROUP

private fun TakenCareRoutes.open(control: AICareControlDto) {
    if (control.kind == TELL_GROUP) {
        onTell(TellAsk(control.planId ?: control.id.orEmpty(), control.about ?: "weather"))
    } else {
        control.link?.let(onOpenLink)
    }
}

/**
 * Taken care of (`taken_care_of`, founder 2026-12-24): everything Pantopus does for the person, in one list with no tabs.
 * Opened from Today, first in the side menu's Activity, from Settings → What Pantopus does for you, and by
 * `pantopus://settings/rules` (a rule card's Open, the assistant's link, a rule's notification).
 */
@Composable
@Suppress("LongMethod", "CyclomaticComplexMethod") // One list, and the sheets it opens.
fun TakenCareScreen(
    routes: TakenCareRoutes,
    /** "Find it for me"; null while it is off. */
    onFindItem: (() -> Unit)? = null,
    /** "Plan my weekend"; null while it is off. */
    onPlanWeekend: (() -> Unit)? = null,
    /** "Repeat this", after something that went well. */
    onRepeat: (AgainRepeatDto) -> (() -> Unit)? = { null },
    /** Everything they sell; null while private matches are off. */
    onSelling: (() -> Unit)? = null,
    viewModel: TakenCareViewModel = hiltViewModel(),
) {
    val stored by viewModel.page.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val work by viewModel.work.collectAsStateWithLifecycle()
    var asksPause by rememberSaveable { mutableStateOf(false) }
    CareLifecycle(viewModel)
    val data = stored.data
    CareFrame(viewModel) {
        CarePage(
            title = "Taken care of",
            onBack = routes.onBack,
            modifier = Modifier.testTag("takenCare.page"),
            pull = rememberCarePull(stored.refreshing, viewModel::load),
            action =
                data?.takeIf { it.count > 0 || it.paused != null }?.let {
                        page ->
                    { place -> PauseAll(page, work, online, place, viewModel) { asksPause = true } }
                },
        ) {
            Unsure(viewModel, work, reading = stored.refreshing)
            when {
                // Offline with nothing kept, there is nothing to wait for.
                data == null && (stored.failure != null || !online) ->
                    CareCouldntLoad(onRetry = viewModel::load, busy = stored.refreshing && online)
                data == null -> TakenCarePlaceholder()
                data.empty -> {
                    CareEmpty(
                        PantopusIcon.Sparkles,
                        "Nothing yet",
                        "When you ask Pantopus for something, you can follow it here.",
                        "Ask for something",
                        routes.onAsk,
                        Modifier.testTag("takenCare.empty"),
                    )
                    MemoryRow(routes.onMemory)
                    data.recap?.let { RecapRow(it, routes.onOpenLink) }
                }
                else ->
                    TakenCareList(
                        data.toUi(work, pageAgeWords(stored.refreshing, stored.fetchedAt, online), online),
                        TakenCareActions(
                            onOpen = { row ->
                                val own = data.ownPage(row.id)
                                if (own != null) routes.onOpenLink(own) else routes.onOpenThing(row.id)
                            },
                            onTurnOn = { row ->
                                data.off.firstOrNull { it.id == row.id }?.let { thing ->
                                    thing.rowControl?.let { control ->
                                        when {
                                            // It says what it would do before anything starts.
                                            control.kind == DealControls.RESUME || control.kind in REPEATS ->
                                                thing.dealId?.let(routes.onReviewDeal)
                                            control.onlyOpens -> routes.open(control)
                                            else -> viewModel.run(thing, control)
                                        }
                                    }
                                }
                            },
                            onEarlier = routes.onEarlier,
                            onMemory = routes.onMemory,
                            onOpenLink = routes.onOpenLink,
                        ),
                        data.learning?.asExtras(routes.onOpenLink, viewModel::load, onRepeat) ?: CareExtras(),
                    )
            }
            if (data != null) onPlanWeekend?.let { PlanWeekendEntry(it) }
            if (data != null) onFindItem?.let { FindItemEntry(it) }
            if (data != null) onSelling?.let { SellingEntry(it) }
            data?.awayRow?.let { GoingAwayRow(it, routes.onOpenLink) }
        }
    }
    if (asksPause && data?.deals == true) {
        // With deals the server says what stops, and what doesn't.
        PauseEverythingSheet(
            onClose = { asksPause = false },
            onOpenLink = { link ->
                asksPause = false
                routes.onOpenLink(link)
            },
            taken = viewModel,
        )
    } else if (asksPause) {
        CareQuestion(
            AICareConfirmDto(
                "Pause everything?",
                "Weekly and repeating plans, pickup reminders, reminders to order again, check-backs, plan alerts, " +
                    "forecast checks for your plans and shop watches stop. " +
                    "Your briefings stay on. What is already posted stays up.",
                "Pause all",
                "Not now",
            ),
            onYes = {
                asksPause = false
                viewModel.pauseAll()
            },
            onNo = { asksPause = false },
        )
    }
}

@Composable
private fun PauseAll(
    page: AITakenCareResponse,
    work: TakenCareWork,
    online: Boolean,
    modifier: Modifier,
    viewModel: TakenCareViewModel,
    onAsk: () -> Unit,
) {
    val paused = page.paused != null
    PauseAllButton(
        work.all ?: if (paused) "Resume" else "Pause all",
        onClick = { if (paused) viewModel.resumeAll() else onAsk() },
        modifier = modifier.testTag(if (paused) "takenCare.resume" else "takenCare.pauseAll"),
        enabled = work.all == null && online,
        paused = paused,
    )
}

/** The page about one thing: what it does, what happens next, its buttons, and what happened lately. */
@Composable
@Suppress("CyclomaticComplexMethod") // each part of the page is there or not
fun CareThingScreen(
    routes: TakenCareRoutes,
    viewModel: TakenCareViewModel = hiltViewModel(),
) {
    val stored by viewModel.page.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val work by viewModel.work.collectAsStateWithLifecycle()
    val gone by viewModel.gone.collectAsStateWithLifecycle()
    CareLifecycle(viewModel)
    val data = stored.data
    val row = data?.let { page -> (page.comingUp + page.off).firstOrNull { it.id == viewModel.thingId } }
    // What the page last showed, while the list it has just left is read again.
    var last by remember { mutableStateOf<AICareRowDto?>(null) }
    LaunchedEffect(row) { row?.let { last = it } }
    LaunchedEffect(gone) { if (gone) routes.onBack() }
    var asks by remember { mutableStateOf<AICareControlDto?>(null) }
    BackHandler(enabled = asks != null) { asks = null }
    val shown = row ?: last
    CareFrame(viewModel) {
        CarePage(
            title = shown?.title ?: "Taken care of",
            onBack = routes.onBack,
            modifier = Modifier.testTag("careThing.page"),
            pull = rememberCarePull(stored.refreshing, viewModel::load),
        ) {
            pageAgeWords(stored.refreshing, stored.fetchedAt, online)?.let { UpdatingLine(it, turning = online) }
            Unsure(viewModel, work, reading = stored.refreshing)
            when {
                shown != null ->
                    CareThingContent(
                        shown.toThing(work, online),
                        onControl = { pressed ->
                            shown.controls.firstOrNull { it.kind == pressed.key }?.let { control ->
                                when {
                                    control.onlyOpens -> routes.open(control)
                                    control.confirm != null -> asks = control
                                    control.kind == TABLE_LET_GO ->
                                        asks = control.copy(confirm = AICareConfirmDto("Let the table go?", null, "Let it go", "Keep it"))
                                    else -> viewModel.run(shown, control)
                                }
                            }
                        },
                        onOpenRun = { run -> shown.lately.getOrNull(run.id.toIntOrNull() ?: -1)?.link?.let(routes.onOpenLink) },
                    )
                data == null && (stored.failure != null || !online) ->
                    CareCouldntLoad(onRetry = viewModel::load, busy = stored.refreshing && online)
                data == null || stored.refreshing -> CareRowsPlaceholder(rows = 3)
                // Opened again after it had ended, or been deleted on another device.
                else ->
                    CareEmpty(
                        PantopusIcon.Check,
                        NOT_HERE,
                        "It was deleted, or it has finished.",
                        "Back to Taken care of",
                        routes.onBack,
                        violet = false,
                    )
            }
        }
    }
    val asked = asks
    val question = asked?.confirm
    if (question != null && shown != null) {
        CareQuestion(
            question,
            destructive = asked.style == "destructive",
            onYes = {
                asks = null
                viewModel.run(shown, asked)
            },
            onNo = { asks = null },
        )
    }
}

/** A tap nobody knows the end of, and the page couldn't be read since either. */
@Composable
private fun Unsure(
    viewModel: TakenCareViewModel,
    work: TakenCareWork,
    reading: Boolean,
) {
    if (!work.unsure) return
    CareCard(Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("takenCare.unsure")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(UNSURE, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
            CareButton("Check again", viewModel::load, Modifier.fillMaxWidth().testTag("takenCare.checkAgain"), busy = reading)
        }
    }
}

/** What was done before today, under its days. */
@Composable
fun CareEarlierScreen(
    routes: TakenCareRoutes,
    viewModel: CareEarlierViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    CarePage(title = "Earlier", onBack = routes.onBack, modifier = Modifier.testTag("careEarlier.page")) {
        when {
            !state.loaded && state.failed -> CareCouldntLoad(onRetry = viewModel::retry, busy = state.loading)
            !state.loaded -> CareRowsPlaceholder(rows = 5)
            state.items.isEmpty() ->
                Text("Nothing here yet", fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary)
            else -> {
                val actions =
                    TakenCareActions({ row -> state.items.firstOrNull { it.id == row.id }?.link?.let(routes.onOpenLink) }, {}, {}, {})
                daysOf(state.items).forEach { (day, items) ->
                    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                        Text(
                            day,
                            fontSize = 14.sp,
                            lineHeight = 19.sp,
                            fontWeight = FontWeight.Bold,
                            color = PantopusColors.appTextMuted,
                            modifier = Modifier.padding(horizontal = 2.dp).semantics { heading() },
                        )
                        CareUiRows(items.map { it.toUi() }, actions, "careEarlier.day")
                    }
                }
                when {
                    state.failed -> CareCouldntLoad(onRetry = viewModel::retry, busy = false)
                    state.loading -> CareRowsPlaceholder(rows = 2)
                    state.next != null -> CareTextAction("Show more", viewModel::more, Modifier.testTag("careEarlier.more"))
                }
            }
        }
    }
}

/** A heading wherever the day changes, in the order the server gave. */
private fun daysOf(items: List<AICareReceiptDto>): List<Pair<String, List<AICareReceiptDto>>> {
    val days = mutableListOf<Pair<String, MutableList<AICareReceiptDto>>>()
    items.forEach { item ->
        if (days.lastOrNull()?.first == item.day) days.last().second += item else days += item.day to mutableListOf(item)
    }
    return days
}

/** Read when the page appears and when the app comes back, and quietly when something changed. */
@Composable
private fun CareLifecycle(viewModel: TakenCareViewModel) {
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    RefreshOnStoreChange(viewModel::recheck)
}

@Composable
private fun CareFrame(
    viewModel: TakenCareViewModel,
    content: @Composable () -> Unit,
) {
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val controller = remember { ToastController() }
    LaunchedEffect(toast) {
        toast?.let { message: ToastMessage ->
            controller.show(message)
            viewModel.consumeToast()
        }
    }
    Box(modifier = Modifier.fillMaxSize().restsAfterAChange(AfterAQuestion, AfterAQuestion::justClosed)) {
        content()
        ToastHost(controller = controller, modifier = Modifier.align(Alignment.BottomCenter))
    }
}

/** "Couldn't load this page" (contract section 9). */
@Composable
private fun CareCouldntLoad(
    onRetry: () -> Unit,
    busy: Boolean,
) = CareEmpty(
    PantopusIcon.CloudOff,
    "Couldn't load this page",
    "It may be your connection, or it may be us. Things you've set up may still go ahead.",
    "Try again",
    onRetry,
    Modifier.testTag("takenCare.couldntLoad"),
    violet = false,
    busy = busy,
)

/** A question before something stops or goes, in the words the server or the contract gives. */
private const val QUESTION_REST_MS = 500L

@Composable
fun CareQuestion(
    words: AICareConfirmDto,
    onYes: () -> Unit,
    onNo: () -> Unit,
    destructive: Boolean = false,
    /** Closed without an answer, where that isn't the same as [onNo]. */
    onDismiss: () -> Unit = onNo,
) {
    HoldsNotices()
    // The tap that opened it, or answered the question before it, isn't an answer to this one.
    val askedAt = remember(words.title, words.body) { SystemClock.uptimeMillis() }
    val answered: (() -> Unit) -> Unit = { answer ->
        AfterAQuestion.closed()
        answer()
    }
    AlertDialog(
        onDismissRequest = { answered(onDismiss) },
        containerColor = PantopusColors.appSurface,
        title = { Text(words.title) },
        // At the largest text a long one is read to its end before the answer.
        text = words.body?.let { { Text(it, Modifier.verticalScroll(rememberScrollState())) } },
        confirmButton = {
            TextButton(
                onClick = { if (SystemClock.uptimeMillis() - askedAt >= QUESTION_REST_MS) answered(onYes) },
                modifier = Modifier.testTag("care.question.yes"),
            ) {
                Text(
                    words.yes,
                    color = if (destructive) PantopusColors.error else PantopusColors.primary600,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = { answered(onNo) }, modifier = Modifier.testTag("care.question.no")) {
                Text(words.no, color = PantopusColors.appTextSecondary)
            }
        },
    )
}

// ---- the server's answer as the page draws it ----

/** What a row opens in place of the page about it: what was done, a deal or a table, which have a page of their own. */
private fun AITakenCareResponse.ownPage(id: String): String? =
    doneToday.firstOrNull { it.id == id }?.link
        ?: (comingUp + off).firstOrNull { it.id == id }?.dealLink
        ?: comingUp
            .firstOrNull { it.id == id && it.kind == "table" }
            ?.controls
            ?.firstOrNull { it.kind == "open" }
            ?.link
            ?.takeIf(DeepLinkRouter::canRoute)

private val AICareRowDto.rowControl: AICareControlDto?
    get() = controls.firstOrNull { it.onRow && it.isKnown && (dealId == null || kind in DEALS || it.kind !in NEEDS_TERMS) }

/** The deals this build can read the terms of. Another kind keeps its row, and only what needs none of them. */
private val DEALS = setOf("deal_work", "deal_bids", "deal_buy", "deal_sell")
private val NEEDS_TERMS = setOf(DealControls.EDIT, DealControls.RESUME)

private fun AITakenCareResponse.toUi(
    work: TakenCareWork,
    updating: String?,
    online: Boolean,
) = TakenCareUi(
    paused = paused?.line,
    comingUp =
        comingUp.map {
            CareRowUi(
                it.id,
                careIcon(it.kind, it.weather),
                careTone(it.kind),
                it.heading,
                it.doing,
                muted = it.state == "paused",
                badge = it.badge,
                works = it.progress != null || it.badge != null,
            )
        },
    doneToday = doneToday.map { it.toUi() },
    doneProblem = doneProblem,
    hasEarlier = hasEarlier,
    deals = deals == true,
    off =
        off.map { row ->
            val control = row.rowControl
            CareRowUi(
                row.id,
                // A comparison that ended with someone hired isn't paused.
                if (row.dealId == null || row.why in PAUSED) PantopusIcon.Pause else careIcon(row.kind, row.weather),
                CareTone.Muted,
                row.title,
                row.line,
                action = control?.label,
                busy = control != null && (work.control != null || (!online && !control.onlyOpens)),
            )
        },
    updating = updating,
    online = online,
    recap = recap,
)

private val PAUSED = setOf(null, "you", "review")

private fun AICareReceiptDto.toUi() =
    CareRowUi(id, careIcon(kind), careTone(kind), title, line, opens = link?.let(DeepLinkRouter::canRoute) == true)

private fun AICareRowDto.toThing(
    work: TakenCareWork,
    online: Boolean,
) = CareThingUi(
    title = title,
    sentence = detail?.sentence.orEmpty(),
    // Off, or with no time of its own, the line of its row says where it stands.
    nextTitle = detail?.next ?: line,
    nextWords = detail?.note,
    controls =
        controls.filter { it.isKnown }.map { control ->
            CareControlUi(
                key = control.kind,
                label = if (work.control == TakenCareViewModel.workKey(this, control)) "Saving…" else control.label,
                filled = control.style == "filled",
                destructive = control.style == "destructive",
                busy = work.control == TakenCareViewModel.workKey(this, control),
                enabled = work.control == null && (online || control.onlyOpens),
            )
        },
    lately =
        lately.mapIndexed { index, run ->
            CareRowUi(
                index.toString(),
                careIcon(kind),
                CareTone.Sky,
                run.day,
                run.line,
                opens = run.link?.let(DeepLinkRouter::canRoute) == true,
            )
        },
)

/** A kind this build doesn't know gets the assistant's own sign and works like any other. */
internal fun careIcon(
    kind: String,
    weather: String? = null,
): PantopusIcon =
    when (kind) {
        "weekly_plan", "repeating_plan", "plan_weather" ->
            when (weather) {
                "dry" -> PantopusIcon.Sun
                "likely" -> PantopusIcon.CloudRainWind
                else -> PantopusIcon.CalendarDays
            }
        "pickup_reminder", "home_ask" -> PantopusIcon.Trash2
        "check_back" -> PantopusIcon.Clock
        "refund_ask" -> PantopusIcon.CreditCard
        "plan_alert" -> PantopusIcon.Flag
        "card" -> PantopusIcon.Check
        "table" -> PantopusIcon.Store
        "deal_work" -> PantopusIcon.Wrench
        "deal_bids" -> PantopusIcon.Copy
        "deal_buy", DEAL_HOME -> PantopusIcon.Search
        "deal_sell" -> PantopusIcon.HandCoins
        "deal_repeat" -> PantopusIcon.ArrowsRepeat
        else -> PantopusIcon.Sparkles
    }

internal fun careTone(kind: String): CareTone =
    when (kind) {
        "pickup_reminder", "home_ask", "plan_alert" -> CareTone.Home
        else -> CareTone.Sky
    }

/** A deal that is on says what was really done so far; and under it what comes next. */
private val AICareRowDto.heading: String get() = progress?.headline?.takeIf { it.isNotBlank() } ?: title
private val AICareRowDto.doing: String?
    get() = listOfNotNull(often, progress?.line, line, homeLine).filter { it.isNotBlank() }.joinToString("\n").ifEmpty { null }
