package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoTray
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayWritingState
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/** One home for its crew: what it needs, its private conversation, and every step of its visit. */
@HiltViewModel
class CrewDayHomeViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayHomeDto>() {
        private val id: String = kept.get<String>(HOME_ID_KEY).orEmpty()

        /** The report of the work while it is written: its photos and words outlive the app being closed behind the camera. */
        val photos = CrewDayPhotoTray(viewModelScope, kept, "crewDay.work.photos", max = 8) { repository.uploadWorkPhoto(id, it) }
        val summary: StateFlow<String> = kept.getStateFlow(SUMMARY, "")

        fun writeSummary(words: String) {
            kept[SUMMARY] = words
        }

        override fun onCleared() {
            photos.clear()
            super.onCleared()
        }

        private val _writing = MutableStateFlow(CrewDayWritingState())
        val writing: StateFlow<CrewDayWritingState> = _writing.asStateFlow()

        override suspend fun read(): NetworkResult<CrewDayHomeDto> = repository.home(id)

        fun send(text: String) {
            if (_writing.value.sending || text.isBlank()) return
            _writing.update { it.copy(sending = true, problem = null) }
            viewModelScope.launch {
                when (val result = repository.messageHome(id, text)) {
                    is NetworkResult.Success -> {
                        show(result.data)
                        _writing.update { it.copy(sending = false, sent = it.sent + 1) }
                    }
                    is NetworkResult.Failure -> _writing.update { it.copy(sending = false, problem = result.error.crewDayMessage) }
                }
            }
        }

        fun quote(
            totalCents: Int,
            scope: String,
        ) = step("quote", "Private quote sent.") { repository.quoteHome(id, totalCents, scope.trim()) }

        fun decline(note: String) = step("decline") { repository.declineHome(id, note.trim()) }

        fun release(note: String) = step("release") { repository.releaseHome(id, note.trim()) }

        fun proposeExtra(
            what: String,
            cents: Int,
        ) = step("extra", "Sent. The original agreement stands until they approve.") { repository.proposeExtra(id, what.trim(), cents) }

        fun withdrawExtra() = step("withdraw_extra") { repository.withdrawExtra(id) }

        fun offerTime(dates: CrewDayDatesBody) = step("new_time", "Sent. They pick one or cancel free.") { repository.offerTime(id, dates) }

        fun onTheWay(minutes: Int) = step("on_the_way", TOLD) { repository.arriving(id, minutes) }

        fun startWork() = step("start") { repository.startWork(id) }

        fun cantGetIn(note: String) = step("cant_get_in", "We asked the household.") { repository.cantGetIn(id, note.trim()) }

        fun reportDone() =
            step(DONE, "Reported. The household has 24 hours to look.") { repository.reportDone(id, photos.paths, summary.value.trim()) }

        companion object {
            const val HOME_ID_KEY = "homeId"

            /** Opened on a step: [DONE] from "Next stop". */
            const val STEP_KEY = "step"
            const val DONE = "done"
            const val TOLD = "They know when to expect you."
            private const val SUMMARY = "crewDay.work.summary"
        }
    }

/** How long the household is asked to look out for the crew, from the time it gave. */
private const val WINDOW_MINUTES = 30L

/** Tells a home the crew arrives in about [minutes]. */
internal suspend fun CrewDayCrewRepository.arriving(
    homeId: String,
    minutes: Int,
): NetworkResult<CrewDayHomeDto> {
    val from = Instant.now().truncatedTo(ChronoUnit.SECONDS).plus(minutes.toLong(), ChronoUnit.MINUTES)
    return onTheWay(homeId, from.toString(), from.plus(WINDOW_MINUTES, ChronoUnit.MINUTES).toString())
}
