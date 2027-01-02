package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewCalendarDto
import app.pantopus.android.data.api.models.crewday.CrewCalendarLinkDto
import app.pantopus.android.data.api.models.crewday.CrewCalendarsDto
import app.pantopus.android.data.api.models.crewday.CrewScheduleDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDayDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import javax.inject.Inject

/** A crew's teams, vehicles, equipment and barriers. Every write answers the whole page, which is shown as it comes. */
@HiltViewModel
class CrewTeamsViewModel
    @Inject
    constructor(
        private val repository: CrewTeamsRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewTeamsDto>() {
        val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        private val _inUse = MutableStateFlow<List<CrewTeamDayDto>>(emptyList())

        /** The open days that stopped the last delete. */
        val inUse: StateFlow<List<CrewTeamDayDto>> = _inUse.asStateFlow()

        override val leavesWhenClosed: Boolean get() = true

        override suspend fun read(): NetworkResult<CrewTeamsDto> = repository.teams(businessId)

        /** A sheet opens or closes: what stopped the last one is gone. */
        fun startOver() {
            clearProblem()
            _inUse.value = emptyList()
        }

        /** A new one (no [id]) or a change; [what]: [TEAMS], [EQUIPMENT] or [BARRIERS]. */
        fun save(
            what: String,
            id: String?,
            body: JSONObject,
        ) = step(SAVE, "Saved.") { repository.save(businessId, what, id, body) }

        fun remove(
            what: String,
            id: String,
        ) = step(DELETE, "Deleted.") {
            _inUse.value = emptyList()
            repository.remove(businessId, what, id).also { _inUse.value = daysInUse(it) }
        }

        private fun daysInUse(result: NetworkResult<CrewTeamsDto>): List<CrewTeamDayDto> {
            val body = ((result as? NetworkResult.Failure)?.error as? NetworkError.ClientError)?.body ?: return emptyList()
            val days = runCatching { JSONObject(body).optJSONArray("days") }.getOrNull() ?: return emptyList()
            return List(days.length(), days::getJSONObject).map {
                CrewTeamDayDto(it.optString("id"), it.optString("title"), it.optString("date_text"))
            }
        }

        companion object {
            const val TEAMS = "teams"
            const val EQUIPMENT = "equipment"
            const val BARRIERS = "barriers"
            const val SAVE = "save"
            const val DELETE = "delete"
        }
    }

/** Each team's time, a week at a go. */
@HiltViewModel
class CrewScheduleViewModel
    @Inject
    constructor(
        private val repository: CrewTeamsRepository,
        private val kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewScheduleDto>() {
        val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        private var from: LocalDate = kept.get<String>(FROM_KEY)?.let(LocalDate::parse) ?: LocalDate.now()

        override val leavesWhenClosed: Boolean get() = true

        override suspend fun read(): NetworkResult<CrewScheduleDto> = repository.schedule(businessId, from.toString(), WEEK)

        fun week(forward: Boolean) {
            if (busy.value != null) return
            from = from.plusDays(if (forward) WEEK.toLong() else -WEEK.toLong())
            kept[FROM_KEY] = from.toString()
            step(MOVE) { read() }
        }

        companion object {
            private const val FROM_KEY = "crewDay.schedule.from"
            private const val WEEK = 7
            const val MOVE = "week"
        }
    }

@HiltViewModel
class CrewCalendarsViewModel
    @Inject
    constructor(
        private val teams: CrewTeamsRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewCalendarsDto>() {
        private val businessId = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        private val _browser = MutableSharedFlow<String>()
        val browser = _browser.asSharedFlow()

        override val leavesWhenClosed: Boolean get() = true

        override suspend fun read(): NetworkResult<CrewCalendarsDto> = teams.calendars(businessId)

        fun connect(
            provider: String,
            team: String?,
        ) {
            val page = state.value.loaded ?: return
            val allowed = if (team == null) page.mayConnect.myself else page.canEdit && page.mayConnect.teams.any { it.id == team }
            if (allowed && page.mayStart(provider)) begin { teams.connectCalendar(businessId, provider, team) }
        }

        fun reconnect(one: CrewCalendarDto) {
            val page = state.value.loaded ?: return
            if (one in page.calendars && page.mayReconnect(one)) begin { teams.reconnectCalendar(businessId, one.id) }
        }

        private fun begin(call: suspend () -> NetworkResult<CrewCalendarLinkDto>) {
            if (busy.value != null) return
            clearProblem()
            working("connect")
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        working(null)
                        _browser.emit(result.data.authorizeUrl)
                    }
                    is NetworkResult.Failure -> {
                        working(null)
                        refused(result.error)
                    }
                }
            }
        }

        fun browserUnavailable() = say("The browser couldn't open. Nothing was connected.")

        fun retry(one: CrewCalendarDto) {
            if (one.can.refresh && one.state == "stale" && current(one)) {
                step("retry") { teams.refreshCalendar(businessId, one.id) }
            }
        }

        fun disconnect(one: CrewCalendarDto) {
            if (one.can.disconnect && current(one)) {
                step("disconnect", "Calendar disconnected.") { teams.disconnectCalendar(businessId, one.id) }
            }
        }

        private fun current(one: CrewCalendarDto): Boolean {
            val page = state.value.loaded ?: return false
            return page.on && (one.mine || page.canEdit) && one in page.calendars
        }
    }

internal fun CrewCalendarsDto.mayStart(provider: String): Boolean =
    on && privacyText.isNotBlank() && providers.any { it.key == provider && it.open }

internal fun CrewCalendarsDto.mayReconnect(one: CrewCalendarDto): Boolean =
    one.mine && one.state == "expired" && one.can.connectAgain && mayStart(one.provider)
