package app.pantopus.android.ui.screens.place.today

import android.os.SystemClock
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.ai.AITakenCareRepository
import app.pantopus.android.data.api.models.ai.AINeedsActionDto
import app.pantopus.android.data.api.models.ai.AINeedsTodayItemDto
import app.pantopus.android.data.api.models.ai.AINeedsTodayResponse
import app.pantopus.android.data.api.models.ai.AITakingCareLineDto
import app.pantopus.android.data.api.models.away.AwayTodayDto
import app.pantopus.android.data.api.models.away.HomeClockDto
import app.pantopus.android.data.api.models.homes.UpdateHomeTaskRequest
import app.pantopus.android.data.api.models.tables.TableActionDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.homes.HomeTasksRepository
import app.pantopus.android.data.plans.PlanTellRepository
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.data.tables.TableRequestsRepository
import app.pantopus.android.data.tables.TableRequestsRepository.Companion.isRefusal
import app.pantopus.android.data.takencare.TakenCareFeature
import app.pantopus.android.data.week.YourWeekRepository
import app.pantopus.android.ui.screens.autopilot.ideas.isOver
import app.pantopus.android.ui.screens.scheduling.invitee.customer.NewTimeFirst
import app.pantopus.android.ui.screens.scheduling.invitee.customer.newTimeWords
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** "That didn't save. Try again." (contract section 9). */
internal const val NEEDS_NOT_SAVED = "That didn't save. Try again."

/** What the simpler Today shows of Needs you, on Today and on the page behind "2 more". */
data class NeedsNowState(
    /** The answer on show. It stays while the person looks at it (contract section 3.7); null before the first one. */
    val answer: AINeedsTodayResponse? = null,
    /** "2 more, next by 7:40" from the newest answer, whatever is on show. */
    val moreLine: String? = null,
    val takingCare: AITakingCareLineDto? = null,
    /** What is so at home while the person is away, and home's clock where this phone tells another time. */
    val away: AwayTodayDto? = null,
    val homeClock: HomeClockDto? = null,
    /** When the newest answer came (wall clock). */
    val fetchedAt: Long = 0L,
    val refreshing: Boolean = false,
    /** The last read failed. */
    val failed: Boolean = false,
    /** Items this app took away itself: done, or past their time. */
    val hidden: Set<String> = emptySet(),
    /** The task just marked done, while Undo is offered. */
    val undo: String? = null,
    /** The item and the button that is working. */
    val busy: String? = null,
    val message: String? = null,
    /** A page that has to follow an answer; whoever shows the list opens it once. */
    val opens: String? = null,
    /** Needs you asked for the pickup days: Today opens its calendar once. */
    val pickupDaysAsked: Boolean = false,
    /** Items past their `hide_after` are measured against this. */
    val now: Long = 0L,
) {
    /** What still stands, in the server's order. */
    val items: List<AINeedsTodayItemDto>
        get() = answer?.let { listOfNotNull(it.lead) + it.more }.orEmpty().filterNot { it.id in hidden || it.isOver(now) }

    /** This app took something away since the answer, so the server's own counts no longer fit. */
    val tookAway: Boolean get() = answer?.let { listOfNotNull(it.lead).size + it.more.size != items.size } == true

    /** Tasks shown here: "Coming up at home" leaves them out. The one just marked done stays out of both. */
    val taskIds: Set<String>
        get() =
            answer?.let {
                listOfNotNull(it.lead) + it.more
            }.orEmpty().filter { it.subject?.type == "task" }.mapNotNull { it.subject?.id }.toSet()
}

private fun String.epochMs(): Long? = runCatching { Instant.parse(this).toEpochMilli() }.getOrNull()

private fun AINeedsTodayItemDto.isOver(now: Long): Boolean = hideAfter?.epochMs()?.let { it <= now } == true

/**
 * Needs you, one thing at a time (`taken_care_of`; docs/product/autopilot-v2/10-first-part-contract.md, section 3). One
 * for the app: Today and the page behind "2 more" show the same list, and a task marked done on one is gone on the other.
 *
 * - **Nothing moves under the person's eyes.** A new answer with another lead waits until Today next appears, a pull, or
 *   something the person did; until then only "2 more" follows it.
 * - **Done waits for its Undo.** The server hears of it when the five seconds end or the person leaves the page or the
 *   app, since hearing of it notifies whoever made the task.
 */
@Singleton
@Suppress("TooManyFunctions", "LongParameterList") // reading, the three actions and what each screen reports
class NeedsNow
    @Inject
    constructor(
        private val repo: AITakenCareRepository,
        private val tasks: HomeTasksRepository,
        private val plans: PlansRepository,
        private val week: YourWeekRepository,
        private val bookings: SchedulingRepository,
        private val tables: TableRequestsRepository,
        private val tells: PlanTellRepository,
        private val feature: TakenCareFeature,
        auth: AuthRepository,
        private val deals: DealSwitches? = null,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        private val _state = MutableStateFlow(NeedsNowState())
        val state: StateFlow<NeedsNowState> = _state.asStateFlow()

        private class PendingDone(
            val item: String,
            val homeId: String,
            val taskId: String,
            val timer: Job,
        )

        private var pending: PendingDone? = null
        private var homeId: String? = null

        /** The home Today shows: Your week is for the same one. */
        val shownHome: String? get() = homeId
        private var reading: Job? = null
        private var overTimer: Job? = null

        /** The time the switch turned on ([TakenCareFeature.turns]) that the newest answer belongs to. */
        private var turnRead = 0

        /** The next answer may change what leads: the page has just appeared, was pulled, or the person did something. */
        private var mayMove = true

        /** When what is on show last changed: a tap that was already on its way then does nothing ([justChanged]). */
        private var changedAt = 0L

        private fun changed() {
            changedAt = SystemClock.uptimeMillis()
        }

        fun justChanged(): Boolean = SystemClock.uptimeMillis() - changedAt < REST_MS || AfterAQuestion.justClosed()

        /** Another account's things never show, nor wait to be sent as this one's. */
        private var account = 0

        init {
            scope.launch {
                auth.state.map { (it as? AuthRepository.State.SignedIn)?.user?.id }.distinctUntilChanged().collect {
                    account++
                    pending?.timer?.cancel()
                    pending = null
                    reading?.cancel()
                    overTimer?.cancel()
                    tables.clear()
                    tells.clear()
                    homeId = null
                    mayMove = true
                    _state.value = NeedsNowState()
                }
            }
        }

        /** The home Today shows (null: a saved address, or none). Another home starts from its own answer. */
        fun showHome(id: String?) {
            if (id == homeId) return
            homeId = id
            mayMove = true
            // The other home's read would only be set aside, and would keep this home's from starting.
            reading?.cancel()
            val copy = repo.needsTodayCopy(id, opens(deals))
            _state.update {
                it.copy(
                    answer = null,
                    moreLine = null,
                    away = null,
                    homeClock = null,
                    fetchedAt = 0L,
                    refreshing = false,
                    failed = false,
                )
            }
            copy.data?.let { take(it, copy.fetchedAt) }
        }

        /** Today, or the page, has just appeared: the newest list, and what leads may change. */
        fun appeared() {
            mayMove = true
            read(force = false)
        }

        /** Something changed while the page is on show: read again, without moving what leads. */
        fun recheck() = read(force = false)

        fun pull() {
            mayMove = true
            read(force = true)
        }

        private fun read(force: Boolean) {
            if (reading?.isActive == true) {
                if (!force) return
                reading?.cancel()
            }
            val home = homeId
            val asked = account
            _state.update { it.copy(refreshing = true, now = System.currentTimeMillis()) }
            reading =
                scope.launch {
                    // Just switched on: the copy kept may be the old list's, from before.
                    val turn = feature.turns
                    val opens = opens(deals)
                    val kept = _state.value.items.firstOrNull()?.id
                    var stored = repo.needsToday(home, opens, force || turn != turnRead, kept)
                    // A token refresh at launch can set an answer aside (no data and no failure): ask once more.
                    if (stored.data == null && stored.failure == null) stored = repo.needsToday(home, opens, force = true, kept)
                    if (asked != account || home != homeId) return@launch
                    val data = stored.data
                    if (data != null && data.view == null) {
                        feature.serverSaysOff()
                        return@launch
                    }
                    if (data != null) turnRead = turn
                    _state.update { it.copy(refreshing = false, failed = stored.failure != null) }
                    if (data != null) take(data, stored.fetchedAt)
                }
        }

        /** The newest answer: on show at once when it may move, or when it changes nothing the person is reading. */
        private fun take(
            data: AINeedsTodayResponse,
            fetchedAt: Long,
        ) {
            val now = System.currentTimeMillis()
            val shownBefore = _state.value.takeIf { it.answer != null }?.items?.map { it.id }
            _state.update { before ->
                // A task sent as done leaves the server's list; until its answer says so it stays hidden here.
                val hidden = before.hidden.filterTo(mutableSetOf()) { it == pending?.item || it in sent }
                val listed = (listOfNotNull(data.lead) + data.more).map { it.id }.toSet()
                val shown = before.copy(now = now).items.firstOrNull()?.id
                val next = (listOfNotNull(data.lead) + data.more).firstOrNull { it.id !in hidden && !it.isOver(now) }?.id
                // The same for an idea among "You're all set": it isn't swapped while it is read. Anything else that has
                // nothing left to show makes room.
                val quiet = before.answer?.takeIf { it.state == "quiet" && it.lead == null }
                val sameIdea = quiet == null || quiet.idea?.id == data.idea?.id || next != null
                val moves = mayMove || (if (shown == null) sameIdea else shown == next)
                sent.retainAll(listed)
                before.copy(
                    answer = if (moves) data else before.answer,
                    hidden = if (moves) hidden.filterTo(mutableSetOf()) { it in listed } else before.hidden,
                    // While another item stays first, the newest answer's own line leaves out the one it would lead with.
                    moreLine = data.moreLineKept?.takeIf { !moves && shown != null && data.lead?.id != shown } ?: data.moreLine,
                    takingCare = data.takingCare,
                    away = data.away,
                    homeClock = data.homeClock,
                    fetchedAt = fetchedAt,
                    now = now,
                )
            }
            if (shownBefore != null && shownBefore != _state.value.items.map { it.id }) changed()
            mayMove = false
            watchTheClock()
        }

        /** Tasks the server has been told are done, until its list no longer has them. */
        private val sent = mutableSetOf<String>()

        /** An item whose time has passed goes by itself, at that moment. */
        private fun watchTheClock() {
            overTimer?.cancel()
            val now = System.currentTimeMillis()
            val idea = _state.value.answer?.idea?.takeUnless { it.isOver(now) }
            val ends = _state.value.copy(now = now).items.map { it.hideAfter } + idea?.hideAfter
            val next = ends.mapNotNull { it?.epochMs() }.minOrNull() ?: return
            overTimer =
                scope.launch {
                    delay((next - now).coerceAtLeast(0) + 1)
                    _state.update { it.copy(now = System.currentTimeMillis()) }
                    changed()
                    watchTheClock()
                    recheck()
                }
        }

        // ---- what the person does ----

        /** Marked done: gone at once, with Undo for [undoMillis]; only then does the server hear of it. */
        fun done(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
            undoMillis: Long,
        ) {
            val home = action.homeId ?: return
            val task = action.taskId ?: return
            // A second tap before the page has drawn: this one is done already, and its Undo stands.
            if (item.id in _state.value.hidden) return
            sendPending()
            val timer =
                scope.launch {
                    delay(undoMillis)
                    sendPending()
                }
            pending = PendingDone(item.id, home, task, timer)
            _state.update { it.copy(hidden = it.hidden + item.id, undo = item.id, message = null) }
            changed()
        }

        /** Nothing was sent, so nothing is taken back: the item stands where it was. */
        fun undo() {
            val done = pending ?: return
            done.timer.cancel()
            pending = null
            _state.update { it.copy(hidden = it.hidden - done.item, undo = null) }
            changed()
        }

        /** The person left the page or the app: a task marked done is done. */
        fun leftPage() = sendPending()

        private fun sendPending() {
            val done = pending ?: return
            done.timer.cancel()
            pending = null
            sent += done.item
            val asked = account
            _state.update { it.copy(undo = null) }
            scope.launch {
                val result = tasks.updateHomeTask(done.homeId, done.taskId, UpdateHomeTaskRequest(status = "done"))
                if (asked != account) return@launch
                val error = (result as? NetworkResult.Failure)?.error
                if (error != null && (error.isRefusal || !leftTheList(done.item))) {
                    if (asked != account) return@launch
                    sent -= done.item
                    _state.update { it.copy(hidden = it.hidden - done.item, message = NEEDS_NOT_SAVED) }
                    changed()
                }
                mayMove = true
                read(force = true)
            }
        }

        /** "I'm coming" or, once confirmed, "Can't make it". */
        fun stillComing(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
        ) {
            val plan = action.planId ?: return
            val coming = action.coming ?: return
            answer(item, action) { plans.stillComing(plan, coming) }
        }

        /** Sent now, with the button at work; once the server has it, the item goes. */
        private fun answer(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
            words: (NetworkError) -> String = { NEEDS_NOT_SAVED },
            /** A refusal means it changed since: the list as it is now. */
            readsAgain: Boolean = false,
            send: suspend () -> NetworkResult<Unit>,
        ) {
            if (_state.value.busy != null || item.id in _state.value.hidden) return
            val asked = account
            _state.update { it.copy(busy = busyKey(item, action), message = null) }
            changed()
            scope.launch {
                val result = send()
                if (asked != account) return@launch
                // An answer that was lost says nothing about the tap: the list, read again, does.
                val error = (result as? NetworkResult.Failure)?.error?.takeIf { it.isRefusal || !leftTheList(item.id) }
                if (asked != account) return@launch
                _state.update { it.copy(busy = null, message = error?.let(words)) }
                if (error != null) {
                    if (readsAgain) {
                        mayMove = true
                        read(force = true)
                    }
                    return@launch
                }
                sent += item.id
                _state.update { it.copy(hidden = it.hidden + item.id) }
                changed()
                mayMove = true
                read(force = true)
            }
        }

        /** The newest list no longer has it, so what was sent has arrived; also false when it couldn't be read. */
        private suspend fun leftTheList(item: String): Boolean {
            val stored = repo.needsToday(homeId, opens(deals), force = true, item)
            val now = stored.data?.takeIf { stored.failure == null && it.view != null } ?: return false
            return (listOfNotNull(now.lead) + now.more).none { it.id == item }
        }

        /** What a tap on it is about to open: a booking with a new time stands first among the others there. */
        fun opening(item: AINeedsTodayItemDto) {
            if (item.type == "booking_new_time") NewTimeFirst.bookingId = item.subject?.id
        }

        /** "Not now" on Your week: it leaves this list for the week. The page itself stays. */
        fun notThisWeek(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
        ) {
            val id = action.weekId ?: return
            answer(item, action) { week.notNow(id) }
        }

        /** Yes or no to a time a business suggested for a booking: it counts only for the time that was here to read. */
        fun answerNewTime(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
            accept: Boolean,
        ) {
            val booking = action.bookingId ?: return
            val time = action.startAt ?: return
            answer(item, action, words = { newTimeWords(it, null) ?: NEEDS_NOT_SAVED }, readsAgain = true) {
                bookings.answerNewTime(booking, time, accept)
            }
        }

        /** "Take it" or "Let it go", for a table a café holds. */
        fun moveTable(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
        ) {
            val id = action.requestId ?: return
            var problem: String? = null
            answer(item, action, words = { problem ?: NEEDS_NOT_SAVED }, readsAgain = true) {
                val moved = tables.move(id, action.kind, action.change)
                // When the café was faster its question comes up by itself, over whatever is on show.
                problem = moved.problem
                // Another time was taken and the plan still says the old one: the table's own page offers to change it.
                if (problem == null && moved.request?.actions.orEmpty().any { it.kind == "plan_change" }) {
                    _state.update { it.copy(opens = "pantopus://tables/$id") }
                }
                if (problem == null) NetworkResult.Success(Unit) else NetworkResult.Failure(NetworkError.ClientError(CONFLICT, problem))
            }
        }

        /** "Keep it": the table stays although its plan changed, and the item goes. */
        fun keepTable(
            item: AINeedsTodayItemDto,
            action: AINeedsActionDto,
        ) {
            val id = action.requestId ?: return
            val change = action.change ?: return
            var problem: String? = null
            answer(item, action, words = { problem ?: NEEDS_NOT_SAVED }, readsAgain = true) {
                problem = tables.keep(id, change).problem
                if (problem == null) NetworkResult.Success(Unit) else NetworkResult.Failure(NetworkError.ClientError(CONFLICT, problem))
            }
        }

        /** What was wanted, for the next café that is looked at. */
        fun wantTable(action: AINeedsActionDto) =
            tables.remember(TableActionDto(kind = action.kind, planId = action.planId, at = action.at, people = action.people))

        fun askPickupDays() = _state.update { it.copy(pickupDaysAsked = true) }

        fun pickupDaysShown() = _state.update { it.copy(pickupDaysAsked = false) }

        fun opened() = _state.update { it.copy(opens = null) }

        fun messageShown() = _state.update { it.copy(message = null) }

        companion object {
            private const val CONFLICT = 409

            /** How long the page takes no taps after a change. */
            const val REST_MS = 500L

            /** Which button is working, for its own item only. */
            fun busyKey(
                item: AINeedsTodayItemDto,
                action: AINeedsActionDto,
            ): String = "${item.id}|${action.kind}|${action.coming}"

            private const val ID = "00000000-0000-4000-8000-000000000000"

            /** Each name the server knows, with a link of its kind (contract section 3.4). */
            private val LINKS =
                listOf(
                    "plan" to "pantopus://plans/$ID",
                    "plan_requests" to "pantopus://plans/$ID/requests",
                    "task" to "pantopus://homes/$ID/tasks/$ID",
                    "home_members" to "pantopus://homes/$ID/members?tab=requests",
                    "notifications" to "pantopus://notifications",
                    "connections" to "pantopus://connections?tab=requests",
                    "assistant" to "pantopus://assistant?nudge=$ID",
                    "post" to "pantopus://posts/$ID",
                    "dispatch" to "pantopus://dispatch/$ID",
                    "business_dispatch" to "pantopus://business/$ID/dispatch/$ID",
                    "business_orders" to "pantopus://businesses/$ID/orders",
                    "order" to "pantopus://order/$ID",
                    "invoice" to "pantopus://invoice/$ID",
                    "activity" to "pantopus://activity?tab=active",
                    "mailbox" to "pantopus://mailbox",
                    "week" to "pantopus://week",
                    "away" to "pantopus://away",
                    "table" to "pantopus://tables/$ID",
                    "chat" to "pantopus://chat/$ID",
                    "business_tables" to "pantopus://business/$ID/tables/$ID",
                )

            /** What this build really opens, by its own router: nothing it can't open may lead. */
            private val STANDING_OPENS: String by lazy {
                (
                    LINKS.filter {
                            (_, link) ->
                        DeepLinkRouter.opensInApp(link)
                    }.map { it.first } + "pickup_days" + "plan_tell"
                ).joinToString(",")
            }

            /** What this app opens now: the deal agent's pages only while their switches are on. */
            fun opens(switches: DealSwitches?): String =
                listOfNotNull(
                    STANDING_OPENS,
                    "bids,gig,talk,bid".takeIf { switches?.scopeOn?.value == true },
                    "listing,listing_ask,listing_offers,listing_talk".takeIf { switches?.itemsOn?.value == true },
                    "deal".takeIf { switches?.anyDealOn?.value == true },
                ).joinToString(",")
        }
    }
