package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayLateHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayPastCustomersDto
import app.pantopus.android.data.api.models.crewday.CrewDayReachDto
import app.pantopus.android.data.api.models.crewday.CrewDayServiceDto
import app.pantopus.android.data.api.models.crewday.CrewDayTripControlsDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.data.api.models.crewday.tripControls
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayReadTicket
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.CrewDayStep
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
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

private const val CHANGED_DAY = 409

private data class OpeningAssignment(
    val service: CrewDayServiceDto,
    val controls: CrewDayTripControlsDto?,
    val roster: CrewTeamsDto,
) {
    fun covers(day: CrewDayDetailDto): Boolean {
        val assigned = day.team ?: return !roster.on || roster.teams.size < 2
        val current = roster.teams.singleOrNull { it.id == assigned.id } ?: return false
        return roster.on && assigned.equipment.all { it.id in current.equipmentIds }
    }
}

internal val CrewDayDetailDto.mayOpenDay get() = canEdit && can.open && paidRoutes?.open != false

private fun CrewDayDetailDto.sameOpening(now: CrewDayDetailDto): Boolean {
    val taxes = notTaxed == now.notTaxed && taxIncluded == now.taxIncluded && taxText == now.taxText
    val assignment = assignedUserIds == now.assignedUserIds && rainCheck == now.rainCheck
    val controls = paidRoutes == now.paidRoutes && pilot == now.pilot && now.mayOpenDay
    return taxes && assignment && controls && sameTrip(now)
}

/** A day can identify a draft even if this home has no morning left to keep. */
internal fun CrewDayDetailDto.reportDays(): Map<String, String> =
    (routes.flatMap { it.stops + it.offRoute } + groups.flatMap { it.homes }).associate { it.id to id }

internal fun CrewDayDetailDto.matchesReportDay(
    dayId: String,
    businessId: String,
): Boolean {
    val legacy = businessUserId == null && !hasTripConditions
    return id == dayId && (businessUserId == businessId || legacy)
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
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayDetailDto>() {
        internal val calendarReview = CrewCalendarReview()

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
        }

        private val reader by lazy { reports.beforeReading() }

        private fun stillReading(): Boolean {
            if (accessLost) return false
            val now = reports.beforeReading()
            if (now.account != null && reader.account == now.account && reader.session == now.session) return true
            closeBoard(NetworkError.Forbidden)
            return false
        }

        private fun closeBoard(error: NetworkError) {
            if (!closeIfDenied(error)) return
            clearRoute()
        }

        override fun mayStep(): Boolean = stillReading()

        val routeAvailable: Boolean get() = !accessLost

        /** A former worker may see the date and title, but this entry can never regain its private children. */
        private suspend fun observeDay(
            day: CrewDayDetailDto,
            asked: CrewDayReadTicket,
        ) {
            if (accessLost || !belongsHere(day)) return
            if (day.canEdit || day.onRoute) return reports.rememberDays(businessId, day.reportDays(), asked)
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
        }

        private fun clearRoute() {
            calendarReview.leave()
            _needsCount.value = false
            _team.value = null
            _past.value = null
            _outOfReach.value = null
            reach = CrewDayReachDto()
        }

        override suspend fun read(): NetworkResult<CrewDayDetailDto> {
            if (!stillReading()) return NetworkResult.Failure(NetworkError.Forbidden)
            val asked = reports.beforeReading()
            val result = repository.day(dayId)
            val mismatch = result is NetworkResult.Success && !belongsHere(result.data)
            if (!stillReading() || mismatch) return boardFailure(NetworkError.Forbidden)
            when (result) {
                is NetworkResult.Success -> {
                    observeDay(result.data, asked)
                    if (!accessLost && result.data.id == dayId) reports.keepDay(dayId, result.data.mornings(businessId), asked)
                }
                is NetworkResult.Failure -> {
                    closeBoard(result.error)
                    reports.dayRefused(dayId, businessId, result.error, asked)
                }
            }
            if (result is NetworkResult.Success && !stillReading()) return NetworkResult.Failure(NetworkError.Forbidden)
            return result
        }

        private fun belongsHere(day: CrewDayDetailDto): Boolean = day.matchesReportDay(dayId, businessId)

        private fun boardFailure(error: NetworkError): NetworkResult.Failure {
            closeBoard(error)
            return NetworkResult.Failure(error)
        }

        private fun changedDay() =
            NetworkResult.Failure(NetworkError.ClientError(CHANGED_DAY, "The day or team changed. Review it again before opening."))

        private suspend fun openingAssignment(day: CrewDayDetailDto): NetworkResult<OpeningAssignment> {
            val crew = repository.list(businessId)
            if (crew is NetworkResult.Failure) return boardFailure(crew.error)
            val list = (crew as NetworkResult.Success).data
            if (!stillReading() || !list.canEdit) return boardFailure(NetworkError.Forbidden)
            val service = list.services.singleOrNull { it.key == day.service } ?: return changedDay()
            val teams = crews.teams(businessId)
            return when {
                teams is NetworkResult.Success -> NetworkResult.Success(OpeningAssignment(service, list.tripControls, teams.data))
                teams is NetworkResult.Failure && teams.error == NetworkError.NotFound && day.team == null ->
                    NetworkResult.Success(OpeningAssignment(service, list.tripControls, CrewTeamsDto()))
                else -> boardFailure((teams as NetworkResult.Failure).error)
            }
        }

        /** Re-read the private detail after the roster, even when retrying a one-use calendar answer. */
        private suspend fun opening(day: CrewDayDetailDto): NetworkResult<OpeningAssignment> {
            val assignment = openingAssignment(day)
            if (assignment is NetworkResult.Failure) return assignment
            val fresh = read()
            if (fresh is NetworkResult.Failure) return fresh
            val now = (fresh as NetworkResult.Success).data
            val checked = (assignment as NetworkResult.Success).data
            return when {
                !now.canEdit || now.businessUserId != businessId -> boardFailure(NetworkError.Forbidden)
                !day.sameOpening(now) || !checked.covers(now) -> {
                    show(now)
                    changedDay()
                }
                else -> assignment
            }
        }

        fun openDay(
            shown: CrewDayDetailDto,
            notTaxed: Boolean,
        ) {
            if (!stillReading() || !shown.mayOpenDay || busy.value != null) return
            val asks = shown.notTaxed == false && shown.taxRateBp == 0
            val here = calendarReview.thisVisit()
            val current = { here() && stillReading() && state.value.loaded?.let(shown::sameOpening) == true }
            if (!current() || asks != notTaxed) return say("Check this day again before opening.")
            var first: OpeningAssignment? = null
            act(OPEN, { "Your Crew Day is open. Share the link." }) {
                calendarReview.submit(stillCurrent = current) { checked ->
                    val live = opening(shown)
                    if (live is NetworkResult.Failure) return@submit live
                    val assignment = (live as NetworkResult.Success).data
                    if (!current() || (checked == true && first != assignment)) return@submit changedDay()
                    first = assignment
                    openReviewed(notTaxed, checked)
                }
            }
        }

        private suspend fun openReviewed(
            notTaxed: Boolean,
            checked: Boolean?,
        ): NetworkResult<CrewDayStep> {
            val result = repository.open(dayId, notTaxed, checked)
            return when {
                !stillReading() -> NetworkResult.Failure(NetworkError.Forbidden)
                result is NetworkResult.Failure -> boardFailure(result.error)
                result is NetworkResult.Success && !belongsHere(result.data.day) -> boardFailure(NetworkError.Forbidden)
                else -> result
            }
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
                if (!stillReading()) return@launch
                val day = (answer as? NetworkResult.Success)?.data?.day?.takeIf { it.id == dayId && it.confirmed }
                if (day != null) observeDay(day, asked)
                if (day != null && !accessLost) return@launch confirmed(day)
                if (accessLost) return@launch
                // A lost reply and a refusal both require a new read. Keep the step busy until that read finishes.
                checkConfirmation((answer as? NetworkResult.Failure)?.error?.crewDayMessage)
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

        fun messageAll(text: String) = act(MESSAGE, { "Sent to ${homes(it.sent)}." }) { repository.messageAll(dayId, text.trim()) }

        fun runningLate(
            minutes: Int,
            date: String,
        ) = act("$LATE$minutes", { late ->
            val missed = late.homes.outOfReach()
            _outOfReach.value = missed.takeIf { it.isNotEmpty() }?.let { CrewDayOutOfReach(late.text, it) }
            // With homes out of reach the page says it, and there it stays.
            if (missed.isEmpty()) late.text ?: "${homes(late.moved)} told." else null
        }) { repository.runningLate(dayId, minutes, date) }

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

        /** Read anew each time the sheet opens: a colleague may have invited some, or a home taken its yes back. */
        fun loadPast() {
            if (!stillReading()) return
            _past.value = null
            clearProblem()
            viewModelScope.launch {
                when (val result = repository.pastCustomers(dayId)) {
                    is NetworkResult.Success -> if (stillReading()) _past.value = result.data
                    is NetworkResult.Failure -> say(NOT_YET.takeIf { result.error.code == MISSING } ?: result.error.crewDayMessage)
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
                            ).takeIf { stillReading() }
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
                val refused = (repository.arriving(homeId, minutes) as? NetworkResult.Failure)?.error
                if (accessLost) return@stepSaying NetworkResult.Failure(NetworkError.Forbidden)
                val outside = refused?.offersAnotherDay == true
                _outOfReach.value = if (outside) CrewDayOutOfReach(null, listOf(CrewDayLateHomeDto(homeId))) else null
                // Asked whether that is fine: that is done, and nothing to try again.
                if (refused?.crewDayCode == HOME_ASKED) said = refused.crewDayMessage
                if (refused == null || refused.crewDayCode == HOME_ASKED) read() else NetworkResult.Failure(refused)
            }
        }

        fun startWork(homeId: String) = atHome(START, null) { repository.startWork(homeId) }

        fun simple(
            homeId: String,
            key: String,
        ) = atHome(key, SIMPLE_STEPS[key]) { repository.homeStep(homeId, key.replace('_', '-')) }

        /** The report opens on this phone, whether or not there is signal by then. */
        suspend fun beginReport(
            home: CrewDayHomeDto,
            day: CrewDayDetailDto,
        ) {
            if (accessLost || !belongsHere(day)) return
            if (day.canEdit || day.onRoute) {
                reports.begin(home, businessId, home.agreedWork(day.included, day.addOns), dayId = dayId)
            }
        }

        /** A step at one home, then the day as it is after it. */
        private fun atHome(
            key: String,
            notice: String?,
            call: suspend () -> NetworkResult<CrewDayHomeDto>,
        ) = step(key, notice) {
            when (val result = call()) {
                is NetworkResult.Success -> read()
                is NetworkResult.Failure -> result
            }
        }

        private fun act(
            key: String,
            notice: (CrewDayReachDto) -> String?,
            call: suspend () -> NetworkResult<CrewDayStep>,
        ) = stepSaying(key, { notice(reach) }) {
            val asked = reports.beforeReading()
            when (val result = call()) {
                is NetworkResult.Success -> {
                    observeDay(result.data.day, asked)
                    if (!accessLost) reach = result.data.reach
                    NetworkResult.Success(result.data.day)
                }
                is NetworkResult.Failure -> result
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
            const val START = "start"
        }
    }

internal fun homes(count: Int): String = "$count ${if (count == 1) "home" else "homes"}"
