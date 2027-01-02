package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayStatementDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.crewday.takesAway
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.loaded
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
        private val reports: CrewDayReports,
        private val loss: CrewDayMoneyLoss,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayStatementDto>() {
        private val dayId: String = kept.get<String>(CrewDayBoardViewModel.DAY_ID_KEY).orEmpty()
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        private val reader = reports.beforeReading()

        /** Somebody who may not see money any more: what was open before goes too. */
        override val leavesWhenClosed: Boolean get() = true

        override fun hasLeft() = loss.tell(businessId)

        init {
            viewModelScope.launch {
                loss.refused.collect { refused ->
                    if (refused != businessId || state.value.loaded == null) return@collect
                    hide()
                    refresh(quiet = false)
                }
            }
        }

        override suspend fun read(): NetworkResult<CrewDayStatementDto> =
            repository.statement(dayId).also { if (it is NetworkResult.Failure) tell(it.error) }

        /** Off the route the day's other pages go too. A no about money alone is only this page's. */
        private suspend fun tell(error: NetworkError) {
            if (error.takesAway) reports.dayRefused(dayId, businessId, error, reader)
        }

        private val _csv = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** The spreadsheet's text, once it is here. */
        val csv: SharedFlow<String> = _csv.asSharedFlow()

        fun share() {
            if (busy.value != null) return
            working(CSV)
            clearProblem()
            viewModelScope.launch {
                when (val result = repository.statementCsv(dayId)) {
                    // Hidden meanwhile, it isn't shared either.
                    is NetworkResult.Success -> if (state.value.loaded != null) _csv.tryEmit(result.data)
                    is NetworkResult.Failure -> {
                        tell(result.error)
                        val closes = result.error.takesAway || result.error.code == NetworkError.Forbidden.code
                        if (closes && closeIfDenied(result.error)) hasLeft() else say(result.error.crewDayMessage)
                    }
                }
                working(null)
            }
        }

        companion object {
            const val CSV = "csv"
        }
    }
