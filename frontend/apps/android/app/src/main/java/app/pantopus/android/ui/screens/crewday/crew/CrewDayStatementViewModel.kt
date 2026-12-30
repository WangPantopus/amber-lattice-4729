package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayStatementDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Every dollar of one day, by home. */
@HiltViewModel
class CrewDayStatementViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayStatementDto>() {
        private val dayId: String = kept.get<String>(CrewDayBoardViewModel.DAY_ID_KEY).orEmpty()

        /** Somebody who may not see money any more: what was open before goes too. */
        override val leavesWhenClosed: Boolean get() = true

        override suspend fun read(): NetworkResult<CrewDayStatementDto> = repository.statement(dayId)

        private val _csv = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** The spreadsheet's text, once it is here. */
        val csv: SharedFlow<String> = _csv.asSharedFlow()

        fun share() {
            if (busy.value != null) return
            working(CSV)
            clearProblem()
            viewModelScope.launch {
                when (val result = repository.statementCsv(dayId)) {
                    is NetworkResult.Success -> _csv.tryEmit(result.data)
                    is NetworkResult.Failure -> say(result.error.crewDayMessage)
                }
                working(null)
            }
        }

        companion object {
            const val CSV = "csv"
        }
    }
