package app.pantopus.android.ui.screens.place.today

import android.os.SystemClock
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.ai.AINeedsActionDto
import app.pantopus.android.data.api.models.ai.AINeedsTodayItemDto
import app.pantopus.android.data.api.models.ideas.IdeaDto
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.takencare.FindingThingsFeature
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.autopilot.ideas.IdeaRoutes
import app.pantopus.android.ui.screens.autopilot.ideas.isOver
import app.pantopus.android.ui.screens.away.AtHomeLine
import app.pantopus.android.ui.screens.away.HomeClock
import app.pantopus.android.ui.screens.mailbox.cards.activity
import app.pantopus.android.ui.screens.place.detail.LeadNote
import app.pantopus.android.ui.screens.place.detail.SHORT_CARD_HEIGHT
import app.pantopus.android.ui.screens.place.detail.isLowScreen
import app.pantopus.android.ui.screens.scheduling.invitee.customer.NEW_TIME_NO
import app.pantopus.android.ui.screens.scheduling.invitee.customer.NEW_TIME_YES
import app.pantopus.android.ui.screens.tables.AskFirst
import app.pantopus.android.ui.screens.tables.TableQuestion
import app.pantopus.android.ui.screens.tables.letGoQuestion
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

/** The pages the simpler Today opens (`taken_care_of`). */
class SimplerTodayRoutes(
    /** "2 more, next by 7:40": everything that needs the person. */
    val onOpenNeeds: () -> Unit,
    /** "Pantopus is taking care of 3 things". */
    val onOpenTakenCare: () -> Unit,
    val onOpenLink: (String) -> Unit,
    val plan: NeedsPlanWays,
    /** "Finding things": what an idea opens. */
    val ideas: IdeaRoutes,
    /** "Buy something", "Sell something", "Find help" and "Find work", under the Ask bar. */
    val starts: @Composable () -> Unit = {},
)

/** Which group is told, and about what: the forecast, or a table that fell through. */
data class TellAsk(
    val planId: String,
    val about: String,
    val requestId: String? = null,
)

/** What a plan's own buttons open. Nothing is sent or changed before the tap there. */
class NeedsPlanWays(
    val onTell: (TellAsk) -> Unit,
    val onChange: (planId: String, startsAt: String?, place: Boolean) -> Unit,
    /** "Ask somewhere else": where businesses are found. */
    val onElsewhere: () -> Unit,
)

/** Today and the page behind "2 more" share one [NeedsNow]. */
@HiltViewModel
class NeedsNowViewModel
    @Inject
    constructor(
        val needs: NeedsNow,
        val finding: FindingThingsFeature,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online = network.isOnline
    }

/** How long Undo is offered (contract section 3.3); longer for someone whose phone gives more time to act. */
private const val UNDO_MS = 5_000L

/** A refresh slower than this says how old the page is. */
private const val SLOW_REFRESH_MS = 2_000L

/** Each of Needs you's buttons, wherever it stands: on the lead or on an opened row. */
class NeedsYouActions internal constructor(
    private val needs: NeedsNow,
    private val undoMillis: Long,
    private val onOpenLink: (String) -> Unit,
    private val onPickupDays: () -> Unit,
    private val plan: NeedsPlanWays,
    private val onAskLetGo: (TableQuestion) -> Unit,
    private val onAskCantCome: (AINeedsTodayItemDto, AINeedsActionDto) -> Unit,
) {
    fun openLink(link: String) = onOpenLink(link)

    /** The buttons this build knows; one it doesn't is left out. */
    fun buttons(
        item: AINeedsTodayItemDto,
        busy: String?,
        /** Offline, a button that would send something is gray; one that only opens a page still works. */
        online: Boolean,
    ): List<NeedsYouButtonUi> =
        item.actions.filter(::known).map { action ->
            NeedsYouButtonUi(
                key = if (action.kind == STILL_COMING) "still_coming.${action.coming}" else action.kind,
                label = action.label,
                filled = action.style == "filled",
                busy = busy == NeedsNow.busyKey(item, action),
                sends = action.kind in SENDS,
                enabled = busy == null && (online || action.kind !in SENDS),
                onClick = { run(item, action) },
            )
        }

    private fun known(action: AINeedsActionDto): Boolean =
        when (action.kind) {
            OPEN -> action.link?.let(DeepLinkRouter::canRoute) == true
            TASK_DONE -> action.homeId != null && action.taskId != null
            STILL_COMING -> action.planId != null && action.coming != null
            PICKUP_DAYS -> true
            WEEK_NOT_NOW -> action.weekId != null
            NEW_TIME_YES, NEW_TIME_NO -> action.bookingId != null && action.startAt != null
            PLAN_TELL, PLAN_CHANGE -> action.planId != null
            TABLE_TAKE, TABLE_LET_GO -> action.requestId != null
            TABLE_ELSEWHERE -> true
            TABLE_ASK_AGAIN -> action.requestId != null
            TABLE_KEEP -> action.requestId != null && action.change != null
            else -> false
        }

    private fun run(
        item: AINeedsTodayItemDto,
        action: AINeedsActionDto,
    ) {
        when (action.kind) {
            OPEN -> {
                needs.opening(item)
                action.link?.let(onOpenLink)
            }
            TASK_DONE -> needs.done(item, action, undoMillis)
            // Leaving a plan tells its host: the plan's own page asks first, and so does this.
            STILL_COMING -> if (action.coming == false) onAskCantCome(item, action) else needs.stillComing(item, action)
            PICKUP_DAYS -> onPickupDays()
            WEEK_NOT_NOW -> needs.notThisWeek(item, action)
            NEW_TIME_YES, NEW_TIME_NO -> needs.answerNewTime(item, action, accept = action.kind == NEW_TIME_YES)
            PLAN_TELL -> plan.onTell(TellAsk(action.planId.orEmpty(), action.about ?: "weather", action.requestId))
            PLAN_CHANGE -> plan.onChange(action.planId.orEmpty(), action.startsAt, action.place)
            TABLE_TAKE -> needs.moveTable(item, action)
            TABLE_KEEP -> needs.keepTable(item, action)
            // It can't be taken back, so it asks once, as the table's own page does.
            TABLE_LET_GO -> onAskLetGo(letGoQuestion(offered = action.label != "Let it go") { needs.moveTable(item, action) })
            // It gives the old table back, which its own page says first: from here nothing is asked.
            TABLE_ASK_AGAIN -> action.requestId?.let { onOpenLink("pantopus://tables/$it") }
            TABLE_ELSEWHERE -> {
                needs.wantTable(action)
                plan.onElsewhere()
            }
        }
    }

    /** What a tap on the item itself does, on the house's door too: its link, or the page its button shows. Never "Done". */
    fun open(item: AINeedsTodayItemDto): (() -> Unit)? =
        item.link?.takeIf(DeepLinkRouter::canRoute)?.let { link ->
            {
                needs.opening(item)
                onOpenLink(link)
            }
        }
            ?: item.actions.firstOrNull { known(it) && it.kind !in SENDS }?.let { action -> { run(item, action) } }

    private companion object {
        const val OPEN = "open"
        const val TASK_DONE = "task_done"
        const val STILL_COMING = "still_coming"
        const val PICKUP_DAYS = "pickup_days"
        const val WEEK_NOT_NOW = "week_not_now"
        const val PLAN_TELL = "plan_tell_open"
        const val PLAN_CHANGE = "plan_change"
        const val TABLE_TAKE = "table_take"
        const val TABLE_LET_GO = "table_let_go"
        const val TABLE_ELSEWHERE = "table_elsewhere"
        const val TABLE_ASK_AGAIN = "table_ask_again"
        const val TABLE_KEEP = "table_keep"
        val SENDS = setOf(TASK_DONE, STILL_COMING, WEEK_NOT_NOW, NEW_TIME_YES, NEW_TIME_NO, TABLE_TAKE, TABLE_LET_GO, TABLE_KEEP)
    }
}

/** The buttons' behavior, with the one question a button can ask first. */
@Composable
fun rememberNeedsYouActions(
    needs: NeedsNow,
    onPickupDays: () -> Unit,
    onOpenLink: (String) -> Unit,
    plan: NeedsPlanWays,
): NeedsYouActions {
    val timeouts = LocalAccessibilityManager.current
    val undoMillis =
        remember(timeouts) { timeouts?.calculateRecommendedTimeoutMillis(UNDO_MS, containsText = true, containsControls = true) ?: UNDO_MS }
    var cantCome by remember { mutableStateOf<Pair<AINeedsTodayItemDto, AINeedsActionDto>?>(null) }
    cantCome?.let { (item, action) ->
        // The second of two quick taps on "Can't make it" isn't an answer to this question.
        val askedAt = remember(item, action) { SystemClock.uptimeMillis() }
        val close = {
            cantCome = null
            AfterAQuestion.closed()
        }
        AlertDialog(
            onDismissRequest = close,
            containerColor = PantopusColors.appSurface,
            title = { Text("Can't make it?") },
            text = {
                Text(
                    "We'll tell your host, and your spot goes to the next person waiting. You'll lose the plan's details and the chat.",
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        if (SystemClock.uptimeMillis() - askedAt >= NeedsNow.REST_MS) {
                            close()
                            needs.stillComing(item, action)
                        }
                    },
                    modifier = Modifier.testTag("needsYou.cantCome.confirm"),
                ) { Text("I can't make it", color = PantopusColors.error) }
            },
            dismissButton = {
                TextButton(onClick = close) { Text("Not now", color = PantopusColors.appTextSecondary) }
            },
        )
    }
    val state by needs.state.collectAsStateWithLifecycle()
    LaunchedEffect(state.opens) {
        state.opens?.let {
            needs.opened()
            onOpenLink(it)
        }
    }
    var letsGo by remember { mutableStateOf<TableQuestion?>(null) }
    letsGo?.let { AskFirst(it, onClose = { letsGo = null }) }
    return remember(needs, undoMillis, onOpenLink, onPickupDays, plan) {
        NeedsYouActions(needs, undoMillis, onOpenLink, onPickupDays, plan, onAskLetGo = { letsGo = it }) { item, action ->
            cantCome = item to action
        }
    }
}

/** The simpler Today's card and what the rest of the page needs from it. */
class SimplerToday internal constructor(
    private val needs: NeedsNow,
    private val known: Boolean,
    private val state: NeedsNowState,
    private val actions: NeedsYouActions,
    private val routes: SimplerTodayRoutes,
    val online: Boolean,
    /** One idea while nothing needs them (`finding_things`), and "Not today". */
    private val idea: Pair<IdeaDto, () -> Unit>? = null,
) {
    /** Today has just appeared. */
    fun appeared() {
        if (known) needs.appeared()
    }

    /** Something changed while Today is on show. */
    fun recheck() {
        if (known) needs.recheck()
    }

    fun pull() = needs.pull()

    /** Tasks Needs you has: "Coming up at home" leaves them out. */
    val taskIds: Set<String> get() = state.taskIds

    /** The house's door: the item that leads, or no note. */
    val leadNote: LeadNote get() = LeadNote(state.items.firstOrNull()?.let { it.title to actions.open(it) })

    val pickupDaysAsked: Boolean get() = state.pickupDaysAsked

    fun pickupDaysShown() = needs.pickupDaysShown()

    /** Due within three hours, or just marked done with its Undo still there. */
    val cantWait: Boolean get() = state.undo != null || state.items.firstOrNull()?.group == "soon"

    /** Something waits, whatever else Today could or couldn't load. */
    val hasLead: Boolean get() = state.items.isNotEmpty()

    /** For the whole page: see [restsAfterAChange]. */
    val rests: Modifier get() = Modifier.restsAfterAChange(needs)

    /** The one thing, or the quiet card, and under it what Pantopus takes care of. */
    @Composable
    fun Card(
        modifier: Modifier,
        /** Only what waits: on the first visit "You're all set" would answer a question nobody asked. */
        onlyWaiting: Boolean = false,
    ) {
        val ui = nowUi()?.takeUnless { onlyWaiting && (it is NeedsYouNowUi.Quiet || it is NeedsYouNowUi.Loading) }
        val line = state.takingCare?.line
        val clock = state.homeClock.takeUnless { onlyWaiting }
        val away = state.away.takeUnless { onlyWaiting }
        if (listOfNotNull(ui, line, away, clock).isEmpty()) return
        Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            clock?.let { HomeClock(it) }
            ui?.let { NeedsYouNow(it) }
            away?.let { AtHomeLine(it, routes.onOpenLink) }
            line?.let { TakingCareLine(it, routes.onOpenTakenCare) }
        }
    }

    /** "Done" with its Undo, over the bottom of Today. */
    @Composable
    fun Toasts(modifier: Modifier) = NeedsNowToasts(needs, modifier)

    @Suppress("CyclomaticComplexMethod") // one line for each thing the card can say
    private fun nowUi(): NeedsYouNowUi? {
        val answer = state.answer
        val lead = state.items.firstOrNull()
        val rest = state.items.size - 1
        return when {
            // Offline with nothing kept, there is nothing to wait for.
            answer == null && (state.failed || !online) -> NeedsYouNowUi.Unchecked(unchecked(COULDNT_CHECK, COULDNT_CHECK_WORDS))
            answer == null -> NeedsYouNowUi.Loading
            lead != null ->
                NeedsYouNowUi.Lead(
                    lead.toLead(actions.buttons(lead, state.busy, online), actions.open(lead)),
                    // The app's own count once it took something away: no "next by", which only the server knows.
                    (if (state.tookAway) "$rest more" else state.moreLine)?.takeIf { rest > 0 }?.let {
                        NeedsYouMoreUi(
                            it,
                            routes.onOpenNeeds,
                        )
                    },
                    unchecked(COULDNT_CHECK_ALL, null).takeIf { answer.state == PARTIAL },
                )
            // Everything it had was done or has passed: what is left to say is the next answer's.
            answer.lead != null -> null
            answer.state == QUIET && idea != null -> NeedsYouNowUi.Idea(idea.first, routes.ideas, idea.second)
            answer.state == QUIET -> answer.quiet?.let { NeedsYouNowUi.Quiet(it.title, it.line) }
            answer.state == PARTIAL ->
                NeedsYouNowUi.Unchecked(unchecked(answer.problem?.title ?: COULDNT_CHECK, answer.problem?.line ?: COULDNT_CHECK_WORDS))
            else -> answer.elsewhere?.line?.let { NeedsYouNowUi.Elsewhere(it) }
        }
    }

    private fun unchecked(
        title: String,
        words: String?,
    ) = NeedsYouUncheckedUi(title, words, "Try again", retrying = state.refreshing && online, onRetry = needs::pull)

    internal companion object {
        const val QUIET = "quiet"
        const val PARTIAL = "partial"

        // The sentences the app holds itself (contract section 9), word for word.
        const val COULDNT_CHECK = "We couldn't check what needs you"
        const val COULDNT_CHECK_WORDS = "Something may be waiting. Things you've set up, like a weekly plan, may still go ahead."
        const val COULDNT_CHECK_ALL = "We couldn't check everything."
    }
}

/** The item as the card draws it. */
internal fun AINeedsTodayItemDto.toLead(
    buttons: List<NeedsYouButtonUi>,
    onOpen: (() -> Unit)?,
) = NeedsYouLeadUi(id, type, needsNowIcon(type), needsNowTone(type), title, subtitle, line, buttons, onOpen)

/** The old list's picture for the same thing (contract section 3.5); a type this build doesn't know gets the bell. */
@Suppress("CyclomaticComplexMethod") // One line for each kind of thing.
internal fun needsNowIcon(type: String): PantopusIcon =
    when (type) {
        "business_orders", "refund_asked" -> PantopusIcon.Store
        "order_ready" -> PantopusIcon.ShoppingBag
        "task" -> PantopusIcon.ListChecks
        "bill", "money_request", "order_help" -> PantopusIcon.ReceiptText
        "appointment", "booking_new_time" -> PantopusIcon.CalendarCheck
        "quote" -> PantopusIcon.FileText
        "mail" -> PantopusIcon.Mail
        "pickup_tomorrow", "home_ask_back" -> PantopusIcon.Trash2
        "your_week" -> PantopusIcon.CalendarDays
        "table_answer", "table_no", "table_lost", "table_unfit" -> PantopusIcon.Utensils
        "chat_ask" -> PantopusIcon.MessageCircle
        "plan_invite" -> PantopusIcon.CalendarDays
        "table_request" -> PantopusIcon.Store
        "away_ready", "away_back" -> PantopusIcon.Home
        "deal_bids" -> PantopusIcon.Copy
        "deal_matches" -> PantopusIcon.Wrench
        "listing_ask" -> PantopusIcon.HelpCircle
        "deal_offers", "offer_outdated" -> PantopusIcon.HandCoins
        "deal_items" -> PantopusIcon.Search
        "listing_talk" -> PantopusIcon.MessageCircle
        "deal_talk" -> PantopusIcon.MessageCircle
        "bid_outdated" -> PantopusIcon.ClipboardList
        "gig_new_time" -> PantopusIcon.Calendar
        "suggestion", "check_back", "plan_weather" -> PantopusIcon.Sparkles
        else -> needsYouIcon(type)
    }

internal fun needsNowTone(type: String): CareTone =
    when (type) {
        "business_orders", "refund_asked", "table_request" -> CareTone.Business
        "order_ready", "order_help", "table_lost" -> CareTone.Amber
        "pickup_tomorrow", "home_ask_back", "away_ready", "away_back" -> CareTone.Home
        else -> CareTone.Sky
    }

/**
 * The simpler Today for the home shown ([homeId], once [known]). It reports when Today appears and when the person leaves
 * it, so a task marked done is sent then.
 */
@Composable
fun rememberSimplerToday(
    routes: SimplerTodayRoutes,
    homeId: String?,
    known: Boolean,
    viewModel: NeedsNowViewModel = hiltViewModel(),
): SimplerToday {
    val needs = viewModel.needs
    val state by needs.state.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val actions = rememberNeedsYouActions(needs, onPickupDays = needs::askPickupDays, onOpenLink = routes.onOpenLink, plan = routes.plan)
    LaunchedEffect(homeId, known) {
        if (known) {
            needs.showHome(homeId)
            needs.appeared()
        }
    }
    SendDoneOnLeaving(needs)
    return SimplerToday(needs, known, state, actions, routes, online, rememberTodayIdea(viewModel.finding, state))
}

/**
 * Two quick taps on "Done": the list moves up, or its Undo appears, under the second one. For half a second after a change
 * no tap on the page does anything, whatever it lands on; scrolling still works and nothing looks different.
 */
internal fun Modifier.restsAfterAChange(needs: NeedsNow): Modifier = restsAfterAChange(needs, needs::justChanged)

internal fun Modifier.restsAfterAChange(
    of: Any,
    justChanged: () -> Boolean,
): Modifier =
    pointerInput(of) {
        awaitPointerEventScope {
            var resting = false
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                if (event.type == PointerEventType.Press && justChanged()) resting = true
                // Without its "up" a touch is no tap, but it can still scroll.
                if (resting) event.changes.filter { it.changedToUp() }.forEach { it.consume() }
                if (event.changes.none { it.pressed }) resting = false
            }
        }
    }

/** Today's idea (contract 11, section 7), unless both switches aren't on, its time has passed, or they said "Not today". */
@Composable
private fun rememberTodayIdea(
    finding: FindingThingsFeature,
    state: NeedsNowState,
): Pair<IdeaDto, () -> Unit>? {
    val on by finding.on.collectAsStateWithLifecycle()
    val said by finding.notTodaySaid.collectAsStateWithLifecycle()
    val idea = state.answer?.idea?.takeUnless { it.isOver(maxOf(state.now, 1L)) }
    val today = LocalDate.now(state.answer?.timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault())
    val notToday = remember(said, today, on) { finding.isNotToday(today) }
    if (!on || idea == null || notToday) return null
    return idea to { finding.sayNotToday(today) }
}

/** The person left the page or the app, so a task marked done is done. Turning the phone isn't leaving. */
@Composable
internal fun SendDoneOnLeaving(needs: NeedsNow) {
    val activity = LocalContext.current.activity()
    LifecycleResumeEffect(needs) { onPauseOrDispose { if (activity?.isChangingConfigurations != true) needs.leftPage() } }
}

/** "Done" with Undo, and "That didn't save": over the bottom of the page. */
@Composable
fun NeedsNowToasts(
    needs: NeedsNow,
    modifier: Modifier = Modifier,
) {
    val state by needs.state.collectAsStateWithLifecycle()
    LaunchedEffect(state.message) {
        state.message?.let {
            delay(toastDurationMillis(it, minimumMillis = MESSAGE_MS))
            needs.messageShown()
        }
    }
    val message = state.message
    when {
        state.undo != null ->
            UndoBar("Done", needs::undo, modifier)
        message != null -> Toast(remember(message) { ToastMessage(message, ToastKind.Error) }, modifier.testTag("needsYou.message"))
    }
}

private const val MESSAGE_MS = 4_000L

/** What was done and the one way back, with a full-size button: it is there for only a few seconds. */
@Composable
fun UndoBar(
    words: String,
    onUndo: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(26.dp))
                .background(PantopusColors.appText)
                .padding(start = 20.dp, end = 6.dp)
                .testTag("needsYou.undoBar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            words,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            color = PantopusColors.appTextInverse,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(24.dp))
                    .clickable(role = Role.Button, onClick = onUndo)
                    .heightIn(min = 50.dp)
                    .padding(horizontal = 16.dp)
                    .testTag("needsYou.undo"),
            contentAlignment = Alignment.Center,
        ) {
            Text("Undo", fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextInverse)
        }
    }
}

/** Where the sky will be, while Today is read or when it can't be. */
@Composable
fun SkyShape(
    modifier: Modifier = Modifier,
    failed: Boolean = false,
    /** The picture with the house needs a little more room than the card without one: the page doesn't jump when it comes. */
    house: Boolean = false,
) {
    val height =
        when {
            house -> 212.dp
            isLowScreen() -> SHORT_CARD_HEIGHT.dp
            else -> 188.dp
        }
    Box(
        modifier =
            modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(18.dp)).background(PantopusColors.appBorder),
        contentAlignment = Alignment.Center,
    ) {
        if (failed) PantopusIconImage(PantopusIcon.CloudOff, null, size = 34.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
    }
}

/** "Couldn't load your day": what may have happened, what still goes ahead, and one way on. */
@Composable
fun TodayCouldntLoadCard(
    onRetry: () -> Unit,
    retrying: Boolean,
    modifier: Modifier = Modifier,
) {
    CareCard(modifier.testTag("today.couldntLoad")) {
        Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                "Couldn't load your day",
                fontSize = 20.sp,
                lineHeight = 25.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.3).sp,
                color = PantopusColors.appText,
            )
            Text(
                "It may be your connection, or it may be us. Things you've set up, like a weekly plan, may still go ahead.",
                fontSize = 15.sp,
                lineHeight = 21.sp,
                color = PantopusColors.appTextSecondary,
            )
            CareButton(
                "Try again",
                onRetry,
                Modifier.padding(top = 12.dp).fillMaxWidth().testTag("today.couldntLoad.retry"),
                kind = CareButtonKind.Filled,
                busy = retrying,
            )
        }
    }
}

/** How old the page is, while a refresh is slow or the phone is offline; nothing otherwise. */
@Composable
fun pageAgeWords(
    refreshing: Boolean,
    fetchedAt: Long,
    online: Boolean,
): String? {
    var slow by remember { mutableStateOf(false) }
    LaunchedEffect(refreshing) {
        slow = false
        if (refreshing) {
            delay(SLOW_REFRESH_MS)
            slow = true
        }
    }
    if (fetchedAt <= 0L) return null
    return when {
        !online -> "You're offline. This is from ${clockWords(fetchedAt)}."
        slow -> "Updating. This is from ${clockWords(fetchedAt)}."
        else -> null
    }
}

private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val DAY_CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.US)

/** "6:58 AM", with the day when it wasn't today. */
internal fun clockWords(at: Long): String {
    val time = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault())
    return time.format(if (time.toLocalDate() == LocalDate.now()) CLOCK else DAY_CLOCK)
}

/** "Updating. This is from 6:58 AM." over the day, while there is something to say about its age. */
@Composable
fun TodayAgeLine(
    refreshing: Boolean,
    fetchedAt: Long,
    online: Boolean,
) {
    pageAgeWords(refreshing, fetchedAt, online)?.let { UpdatingLine(it, Modifier.padding(bottom = 10.dp), turning = online) }
}

/** The first opening: the page's shape, with an Ask bar that works at once. */
@Composable
fun SimplerTodayLoading(
    today: SimplerToday,
    askBar: (@Composable (Modifier) -> Unit)?,
    house: Boolean,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SkyShape(house = house)
        askBar?.invoke(Modifier)
        today.Card(Modifier)
    }
}

/** Today couldn't load: the Ask bar still works, and what needs the person still shows when that much answered. */
@Composable
fun SimplerTodayFailed(
    today: SimplerToday,
    askBar: (@Composable (Modifier) -> Unit)?,
    onRetry: () -> Unit,
    retrying: Boolean,
) {
    Column(modifier = Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SkyShape(failed = true)
        askBar?.invoke(Modifier)
        TodayCouldntLoadCard(onRetry = onRetry, retrying = retrying)
        if (today.hasLead) today.Card(Modifier)
    }
}
