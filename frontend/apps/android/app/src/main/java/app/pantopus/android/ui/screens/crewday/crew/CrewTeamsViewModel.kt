package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.crewday.CrewScheduleDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDayDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
