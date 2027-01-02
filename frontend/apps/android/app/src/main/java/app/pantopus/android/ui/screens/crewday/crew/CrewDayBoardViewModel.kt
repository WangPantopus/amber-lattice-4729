package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayCanDto
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayLateHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayPastCustomersDto
import app.pantopus.android.data.api.models.crewday.CrewDayReachDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayLateUnheard
import app.pantopus.android.data.crewday.CrewDayReadTicket
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.CrewDayStep
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.data.crewday.NOT_ON_ROUTE_TEAM
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.crewday.isSilent
import app.pantopus.android.data.crewday.takesAway
import app.pantopus.android.data.crewday.waitingOn
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Someone on the business's team, to put on a route. */
data class CrewDayTeammate(
    val id: String,
    val name: String,
)

/** A day can identify a draft even if this home has no morning left to keep. */
internal fun CrewDayDetailDto.reportDays(): Map<String, String> =
    (routes.flatMap { it.stops + it.offRoute } + groups.flatMap { it.homes }).associate { it.id to id }

/** On the team and allowed to see the money, but neither planning the day nor working its route: no home opens for them. */
internal val CrewDayDetailDto.onlyMoney: Boolean get() = money != null && !canEdit && !onRoute

/** The day for [onlyMoney]: no home, nothing to run, and of what it can do only sharing. */
private fun CrewDayDetailDto.withoutRoute(): CrewDayDetailDto =
    copy(
        canEdit = false,
        onRoute = false,
        editableFields = emptyList(),
        groups = emptyList(),
        routes = emptyList(),
        managerPhone = null,
        addressNoteText = null,
        rainCheck = null,
        walkUps = null,
        runningLate = null,
        cancelText = null,
        pastCustomers = 0,
        can = CrewDayCanDto(share = can.share),
    )

/** Another page heard that the day or its crew isn't this person's any more: no answer of the day's own says it in words. */
private val NOT_THEIRS =
    NetworkError.Forbidden("""{"code":"$NOT_ON_ROUTE_TEAM","error":"This day isn't open to you any more. Ask an owner if you need it."}""")

/** The same day without [homes] this person may not open any more; itself where none of them is on it. */
private fun CrewDayDetailDto.without(homes: Set<String>): CrewDayDetailDto {
    if (reportDays().keys.none { it in homes }) return this

    fun List<CrewDayHomeDto>.left() = filterNot { it.id in homes }
    return copy(
        routes = routes.map { it.copy(stops = it.stops.left(), offRoute = it.offRoute.left()) },
        groups = groups.map { it.copy(homes = it.homes.left()) },
    )
}

/** One Crew Day for its crew: what needs an answer first, the route, the money, and what it can do about the day. */
@HiltViewModel
@Suppress("TooManyFunctions")
class CrewDayBoardViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val teams: BusinessTeamRepository,
        private val reports: CrewDayReports,
        private val crews: CrewTeamsRepository,
        private val loss: CrewDayMoneyLoss,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayDetailDto>() {
        /** It names teammates: never asked of whoever is here for the money alone, also where the refusal comes late. */
        internal val calendarReview = CrewCalendarReview { mayStep() && !moneyAlone }

        val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        val dayId: String = kept.get<String>(DAY_ID_KEY).orEmpty()

        private val _team = MutableStateFlow<List<CrewDayTeammate>?>(null)

        /** Null until asked for and read. */
        val team: StateFlow<List<CrewDayTeammate>?> = _team.asStateFlow()

        private var reach = CrewDayReachDto()

        /** Homes whose stop is still on this phone. Once one arrives, the page is read again. */
        val held: StateFlow<Set<String>> = reports.stops.map { it.keys }.stateIn(viewModelScope, SharingStarted.Eagerly, emptySet())

        init {
            viewModelScope.launch {
                held.runningFold(emptySet<String>() to false) { (before, _), now -> now to (before - now).isNotEmpty() }
                    .collect { (_, arrived) -> if (arrived) refresh() }
            }
            viewModelScope.launch {
                loss.refused.collect { refused ->
                    val day = state.value.loaded?.takeIf { refused == businessId } ?: return@collect
                    // Shown as newer than any read still on its way: the sums don't come back with it.
                    show(day.withoutMoney())
                    refresh()
                }
            }
        }

        private val reader by lazy { reports.beforeReading() }

        /** This page stays for its money, without the route and its homes. */
        private var moneyAlone = false

        /** Who had only the money plans or works the day again: the loss from before then is over. */
        private var workedSince: CrewDayReadTicket? = null

        private fun stillReading(): Boolean {
            if (accessLost) return false
            // Whoever is here for the money alone has lost the route already: the same person, still with the crew, is enough.
            val lostWith = if (moneyAlone) "" else dayId
            val since = workedSince ?: reader
            if (reports.routeAccess.current(since, reports.beforeReading(), businessId, "", lostWith)) return true
            closeBoard(NOT_THEIRS)
            return false
        }

        private fun closeBoard(error: NetworkError) {
            if (!closeIfDenied(error)) return
            clearRoute()
        }

        val routeAvailable: Boolean get() = !accessLost

        override fun mayStep(): Boolean = stillReading()

        private var heard = reports.routeAccess.changes.value

        /**
         * A loss any page found, with or without signal. Of the day or its crew: this page closes. Of one home: that home
         * goes, and the day is read again, since its planners may still have it. For somebody who only works the route it can
         * be the first word of a larger loss (off the team reads like a visit that isn't there), so every home waits for that read.
         */
        private fun hear(lost: Map<String, Int>) {
            val new = lost.filter { (id, at) -> at > (heard[id] ?: 0) }.keys
            heard = lost
            if (new.isEmpty() || !stillReading()) return
            val day = state.value.loaded ?: return
            val left = day.without(new)
            if (left === day) return
            if (day.canEdit) show(left) else hide()
            viewModelScope.launch { refresh(quiet = day.canEdit) }
        }

        /** An answer asked for before a home was lost doesn't bring that home back, and counts for nothing to who only works the route. */
        private suspend fun CrewDayDetailDto.asOf(asked: CrewDayReadTicket): NetworkResult<CrewDayDetailDto> {
            val left = without(reports.routeAccess.changes.value.filterValues { it > asked.losses }.keys)
            return if (canEdit || left === this) NetworkResult.Success(left) else read()
        }

        /** A step can be the first to hear that this person is off the route, or that the day or the home at [homeId] isn't there for them. */
        private suspend fun refusedStep(
            error: NetworkError,
            asked: CrewDayReadTicket,
            homeId: String? = null,
        ) {
            if (!error.takesAway) return
            val wholeDay = homeId == null || error.crewDayCode == NOT_ON_ROUTE_TEAM
            if (wholeDay) return reports.dayRefused(dayId, businessId, error, asked)
            if (stillReading()) reports.homeRefused(homeId.orEmpty(), error)
        }

        /**
         * The day as this person may have it. A former worker may see the date and title, but this entry can never regain its
         * private children. Whoever may see the money keeps the page with it, without the route and the homes.
         */
        private suspend fun observeDay(
            day: CrewDayDetailDto,
            asked: CrewDayReadTicket,
        ): CrewDayDetailDto {
            if (accessLost || day.id != dayId) return day
            if ((day.canEdit || day.onRoute) && worksAgain(asked)) {
                reports.rememberDays(businessId, day.reportDays(), asked)
                lookForLate(day)
                return day
            }
            if (day.money != null) return keepMoney(day, asked)
            val summary =
                CrewDayDetailDto(
                    id = day.id,
                    title = day.title,
                    dateText = day.dateText,
                    windowText = day.windowText,
                    status = day.status,
                    onRoute = false,
                )
            retire(CrewDayUiState.Loaded(summary))
            clearRoute()
            reports.dayRefused(dayId, businessId, NetworkError.Forbidden, asked)
            return day
        }

        /** An answer from before the route was lost doesn't give it back. */
        private fun worksAgain(asked: CrewDayReadTicket): Boolean {
            if (!moneyAlone) return true
            if (!reports.routeAccess.current(asked, reports.beforeReading(), businessId, "", dayId)) return false
            workedSince = asked
            moneyAlone = false
            return true
        }

        /** The homes leave the page at once; what this phone had of them closes as for anybody off the route, and only once. */
        private suspend fun keepMoney(
            day: CrewDayDetailDto,
            asked: CrewDayReadTicket,
        ): CrewDayDetailDto {
            val left = day.withoutRoute()
            if (moneyAlone) return left
            moneyAlone = true
            clearRoute()
            show(left)
            reports.dayRefused(dayId, businessId, NetworkError.Forbidden, asked)
            return left
        }

        private fun clearRoute() {
            _needsCount.value = false
            _team.value = null
            _past.value = null
            _outOfReach.value = null
            _lateUnheard.value = null
            reach = CrewDayReachDto()
            calendarReview.drop()
        }

        override suspend fun read(): NetworkResult<CrewDayDetailDto> {
            if (!stillReading()) return NetworkResult.Failure(NetworkError.Forbidden)
            val asked = reports.beforeReading()
            val result = repository.day(dayId)
            if (!stillReading()) return NetworkResult.Failure(NetworkError.Forbidden)
            if (result is NetworkResult.Failure) {
                closeBoard(result.error)
                reports.dayRefused(dayId, businessId, result.error, asked)
            }
            if (result !is NetworkResult.Success) return result
            val day = observeDay(result.data, asked)
            if (!accessLost && day.id == dayId) reports.keepDay(dayId, day.mornings(businessId), asked)
            return if (stillReading()) day.asOf(asked) else NetworkResult.Failure(NetworkError.Forbidden)
        }

        fun openDay(notTaxed: Boolean = false) =
            act(OPEN, { "Your Crew Day is open. Share the link." }) {
                calendarReview.submit { repository.open(dayId, notTaxed, it) }
            }

        // Clearing or closing the sheet must never restore a count that may already have been used.
        private val _needsCount = MutableStateFlow(false)
        internal val needsCount: StateFlow<Boolean> = _needsCount.asStateFlow()

        /** Check the displayed count once more in case a read arrived between composition and the tap. */
        fun confirm(shown: CrewDayDetailDto) {
            if (!stillReading() || busy.value != null || _needsCount.value) return
            val now = state.value.loaded ?: return
            val count = shown.confirmHomes
            val sameDay = shown.id == dayId && now.id == dayId
            val changed = !sameDay || count != now.confirmHomes || shown.confirmWith != now.confirmWith
            if (count == null || changed || shown.money?.projectedNetCents != now.money?.projectedNetCents) {
                return say("The day changed. Check it again before confirming.")
            }
            clearProblem()
            working(CONFIRM)
            viewModelScope.launch {
                val asked = reports.beforeReading()
                val answer = repository.confirm(dayId, count)
                val refusal = (answer as? NetworkResult.Failure)?.error
                refusal?.let { refusedStep(it, asked) }
                if (!stillReading()) return@launch
                val day = (answer as? NetworkResult.Success)?.data?.day?.takeIf { it.id == dayId && it.confirmed }
                val seen = day?.let { observeDay(it, asked) }
                // A home lost while this was on its way doesn't come back with the answer.
                val left = seen?.takeUnless { accessLost }?.asOf(asked) as? NetworkResult.Success
                if (accessLost) return@launch
                if (left?.data?.confirmed == true) return@launch confirmed(left.data)
                // A lost reply and a refusal both require a new read. Keep the step busy until that read finishes.
                checkConfirmation(refusal?.crewDayMessage)
            }
        }

        fun readCount() {
            if (!stillReading() || !_needsCount.value || busy.value != null) return
            working(COUNT)
            viewModelScope.launch { checkConfirmation() }
        }

        private suspend fun checkConfirmation(refusal: String? = null) {
            val answer = read()
            if (accessLost) return
            val day = (answer as? NetworkResult.Success)?.data?.takeIf { it.id == dayId }
            if (day == null) {
                _needsCount.value = true
                say(refusal ?: (answer as? NetworkResult.Failure)?.error?.crewDayMessage)
                working(null)
                return
            }
            if (day.confirmed) return confirmed(day)
            show(day)
            _needsCount.value = false
            working(null)
            say(refusal)
            // A read alone closes the old review. A new confirmation always starts from the current day.
            if (refusal == null) finish(COUNT)
        }

        private fun confirmed(day: CrewDayDetailDto) {
            show(day)
            _needsCount.value = false
            working(null)
            clearProblem()
            finish(CONFIRM, "Day confirmed.")
        }

        fun move(dates: CrewDayDatesBody) =
            act(MOVE, { "Sent. Each home answers for itself." }) {
                calendarReview.submit { repository.move(dayId, dates.copy(calendarChecked = it)) }
            }

        /** What the refusal about to be said says instead, where a step that writes to every home got no answer. */
        private var unheardWords: String? = null

        override suspend fun refused(error: NetworkError) {
            val words = unheardWords
            unheardWords = null
            super.refused(error)
            // The page may have been read by now. Once the homes' new times came with it, that was said, and the same press would move them again.
            val heard = words in LATE_WORDS && _lateUnheard.value == null
            when {
                !heard -> words?.let(::say)
                !moneyAlone -> clearProblem()
            }
        }

        fun messageAll(text: String) =
            act(MESSAGE, { "Sent to ${homes(it.sent)}." }, MESSAGE_ONCE to MESSAGE_UNSURE) { repository.messageAll(dayId, text.trim()) }

        /** The press that got no answer, once more. Too late for that, it would be a new delay, and nobody is moved by it. */
        fun lateAgain() {
            val late = _lateUnheard.value ?: return
            val same = late.isSamePress() && state.value.loaded?.onceNumbers == true
            if (same) runningLate(late.minutes, late.date) else say(LATE_UNSURE)
        }

        fun runningLate(
            minutes: Int,
            date: String,
        ) {
            val isOver = problem.value in LATE_WORDS && _lateUnheard.value?.isSamePress() == false
            if (isOver) readTimesFirst("$LATE$minutes") else sendLate(minutes, date)
        }

        private fun sendLate(
            minutes: Int,
            date: String,
        ) = act("$LATE$minutes", { late ->
            val missed = late.homes.outOfReach()
            _outOfReach.value = missed.takeIf { it.isNotEmpty() }?.let { CrewDayOutOfReach(late.text, it) }
            // With homes out of reach the page says it, and there it stays.
            if (missed.isEmpty()) late.text ?: "${homes(late.moved)} told." else null
        }, LATE_ONCE to LATE_UNSURE) {
            val waiting = state.value.loaded?.waitingOn(date).orEmpty()
            repository.runningLate(dayId, minutes, date, waiting).also { _lateUnheard.value = repository.lateUnheard(dayId) }
        }

        /**
         * The sheet stood open until the unheard press was over, and its words still say that no home is moved twice. The next press would be
         * a new delay, so this one only reads the homes' times and says so.
         */
        private fun readTimesFirst(key: String) {
            if (!stillReading() || busy.value != null) return
            working(key)
            viewModelScope.launch {
                val day = (read() as? NetworkResult.Success)?.data?.takeIf { it.id == dayId }
                if (accessLost) return@launch
                day?.let(::show)
                working(null)
                // Where that read showed the new times, it was said already.
                if (problem.value in LATE_WORDS) say(LATE_OVER)
            }
        }

        /** A read shows that the homes were told: the card goes, and so do the words that the same may be said again. */
        private fun lookForLate(day: CrewDayDetailDto) {
            if (!repository.lateSeen(day)) return
            _lateUnheard.value = null
            if (problem.value in LATE_WORDS) clearProblem()
            finish(LATE, LATE_SEEN, late = true)
        }

        private val _lateUnheard = MutableStateFlow(repository.lateUnheard(dayId))

        /** A "Running late" that got no answer: for a while the same press can go out again, where the server knows it. */
        val lateUnheard: StateFlow<CrewDayLateUnheard?> = _lateUnheard.asStateFlow()

        private val _outOfReach = MutableStateFlow<CrewDayOutOfReach?>(null)

        /** After "Running late" or "On our way": homes that need another day, until the next one of these. */
        val outOfReach: StateFlow<CrewDayOutOfReach?> = _outOfReach.asStateFlow()

        fun setWalkUps(
            on: Boolean,
            spareMinutes: Int,
        ) = act(WALK_UPS, { null }) { repository.setWalkUps(dayId, on, spareMinutes) }

        private val _past = MutableStateFlow<CrewDayPastCustomersDto?>(null)

        /** Null until asked for and read. */
        val past: StateFlow<CrewDayPastCustomersDto?> = _past.asStateFlow()

        init {
            viewModelScope.launch { reports.routeAccess.changes.collect { hear(it) } }
        }

        /** Read anew each time the sheet opens: a colleague may have invited some, or a home taken its yes back. */
        fun loadPast() {
            if (!stillReading()) return
            _past.value = null
            clearProblem()
            val asked = reports.beforeReading()
            viewModelScope.launch {
                when (val result = repository.pastCustomers(dayId)) {
                    is NetworkResult.Success -> if (stillReading() && !moneyAlone) _past.value = result.data
                    is NetworkResult.Failure -> {
                        refusedStep(result.error, asked)
                        if (stillReading()) say(NOT_YET.takeIf { result.error.code == MISSING } ?: result.error.crewDayMessage)
                    }
                }
            }
        }

        fun inviteChosen(homeIds: List<String>) =
            act(PAST, { "${it.text?.trimEnd('.') ?: "${homes(it.invited)} invited"}." }) { repository.inviteChosen(dayId, homeIds) }

        fun cancel(reason: String) = act(CANCEL, { null }) { repository.cancel(dayId, reason.trim()) }

        fun setOrder(homeIds: List<String>) = act(ORDER, { null }) { repository.setOrder(dayId, homeIds) }

        fun setTeam(userIds: List<String>) =
            act(TEAM, { "Saved." }) {
                calendarReview.submit { repository.setTeam(dayId, userIds, it) }
            }

        /** [asked]: the sheet asked for the people; the page reads them quietly, only to say who works the route. */
        fun loadTeam(asked: Boolean = true) {
            if (_team.value != null || !stillReading()) return
            if (asked) clearProblem()
            viewModelScope.launch {
                when (val result = teams.members(businessId)) {
                    is NetworkResult.Success ->
                        _team.value =
                            ofDaysTeam(
                                result.data.members.mapNotNull { member ->
                                    member.user?.let { user ->
                                        CrewDayTeammate(user.id, user.name?.takeIf(String::isNotBlank) ?: user.username ?: "Team member")
                                    }
                                },
                            ).takeIf { stillReading() && !moneyAlone }
                    // Still unread, not empty: the sheet offers to try again, and nothing can be saved from it.
                    is NetworkResult.Failure -> if (asked) say(result.error.crewDayMessage)
                }
            }
        }

        /** A day with a team picks from that team's people, and whoever is on the day already. */
        private suspend fun ofDaysTeam(everybody: List<CrewDayTeammate>): List<CrewDayTeammate> {
            val day = state.value.loaded ?: return everybody
            val its = day.team ?: return everybody
            val page = (crews.teams(businessId) as? NetworkResult.Success)?.data
            val members = page?.teams?.firstOrNull { it.id == its.id }?.people ?: return everybody
            val may = members.map { it.id }.toSet() + day.assignedUserIds.orEmpty()
            return everybody.filter { it.id in may }
        }

        // ── The next stop ──

        fun onTheWay(
            homeId: String,
            minutes: Int,
        ) {
            var said = CrewDayHomeViewModel.TOLD
            stepSaying(ARRIVING, { said }) {
                val asked = reports.beforeReading()
                val refused = (repository.arriving(homeId, minutes) as? NetworkResult.Failure)?.error
                refused?.let { refusedStep(it, asked, homeId) }
                if (!stillReading()) return@stepSaying NetworkResult.Failure(NetworkError.Forbidden)
                val outside = refused?.offersAnotherDay == true && !moneyAlone
                _outOfReach.value = if (outside) CrewDayOutOfReach(null, listOf(CrewDayLateHomeDto(homeId))) else null
                // Asked whether that is fine: that is done, and nothing to try again.
                if (refused?.crewDayCode == HOME_ASKED) said = refused.crewDayMessage
                if (refused == null || refused.crewDayCode == HOME_ASKED) read() else NetworkResult.Failure(refused)
            }
        }

        fun startWork(homeId: String) = atHome(homeId, START, null) { repository.startWork(homeId) }

        fun simple(
            homeId: String,
            key: String,
        ) = atHome(homeId, key, SIMPLE_STEPS[key]) { repository.homeStep(homeId, key.replace('_', '-')) }

        /** The report opens on this phone, whether or not there is signal by then. */
        suspend fun beginReport(
            home: CrewDayHomeDto,
            day: CrewDayDetailDto,
        ) {
            if (!stillReading() || day.id != dayId) return
            if (day.canEdit || day.onRoute) {
                reports.begin(home, businessId, home.agreedWork(day.included, day.addOns), dayId = dayId)
            }
        }

        /** A step at one home, then the day as it is after it. */
        private fun atHome(
            homeId: String,
            key: String,
            notice: String?,
            call: suspend () -> NetworkResult<CrewDayHomeDto>,
        ) = step(key, notice) {
            val asked = reports.beforeReading()
            when (val result = call()) {
                is NetworkResult.Success -> read()
                is NetworkResult.Failure -> result.also { refusedStep(it.error, asked, homeId) }
            }
        }

        private fun act(
            key: String,
            notice: (CrewDayReachDto) -> String?,
            /** Said without an answer, for a step every home hears of: where the server does one press once, and where it doesn't. */
            unheard: Pair<String, String>? = null,
            call: suspend () -> NetworkResult<CrewDayStep>,
        ) = stepSaying(key, { notice(reach) }) {
            val asked = reports.beforeReading()
            when (val result = call()) {
                is NetworkResult.Success -> {
                    val day = observeDay(result.data.day, asked)
                    // How many heard of it may still be said; which homes, not to whoever is here for the money alone.
                    if (!accessLost) reach = result.data.reach.let { if (moneyAlone) it.copy(homes = emptyList()) else it }
                    day.asOf(asked)
                }
                is NetworkResult.Failure -> {
                    refusedStep(result.error, asked)
                    val silent = result.error.isSilent && result.error.code != TOO_MANY
                    val once = state.value.loaded?.onceNumbers == true
                    unheardWords = unheard?.takeIf { silent }?.let { (sure, unsure) -> if (once) sure else unsure }
                    result
                }
            }
        }

        companion object {
            const val DAY_ID_KEY = "dayId"
            const val OPEN = "open"
            const val CONFIRM = "confirm"
            internal const val COUNT = "read_count"
            const val MOVE = "move"
            const val MESSAGE = "message"
            const val LATE = "late"
            const val PAST = "past"
            const val WALK_UPS = "walk_ups"

            // A server from before the homes' yes would write to every past customer, so nobody is offered there.
            private const val MISSING = 404
            private const val NOT_YET = "Choosing who hears isn't ready yet. Please try again in a little while."
            const val CANCEL = "cancel"
            const val ORDER = "order"
            const val TEAM = "team"
            const val ARRIVING = "on_the_way"

            /** Refused before it came to any home. */
            private const val TOO_MANY = 429
            private const val LATE_ONCE = "We didn't hear back. You can say the same again now: no home is moved twice."
            private const val LATE_SEEN = "The homes were told. Look at their times before you say it again."
            private const val LATE_OVER = "That was a while ago, and the homes may know. Look at their times before you say it again."
            private const val LATE_UNSURE =
                "We didn't hear back, so some homes may know already. Look at the homes' times before you say it again."
            private val LATE_WORDS = setOf(LATE_ONCE, LATE_UNSURE)
            private const val MESSAGE_ONCE = "We didn't hear back. You can send the same words again now: no home gets them twice."
            private const val MESSAGE_UNSURE =
                "We didn't hear back, so some homes may have your message already. Look at their messages before you send it again."
            const val START = "start"
        }
    }

internal fun homes(count: Int): String = "$count ${if (count == 1) "home" else "homes"}"
