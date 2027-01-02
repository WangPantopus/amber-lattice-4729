package app.pantopus.android.ui.screens.homes.finishedjob

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.homes.FinishedJobHomeDto
import app.pantopus.android.data.api.models.homes.FinishedJobSaveDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.homes.FinishedJob
import app.pantopus.android.data.homes.FinishedJobSaveRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** [preview] is what stands on the sheet for [home]; a yes to the price ([showPrice]) is for that alone. */
internal data class FinishedJobHomeSaveUi(
    /** Where it can go; none: there is nothing to offer. */
    val homes: List<FinishedJobHomeDto> = emptyList(),
    /** What the home it is saved in is called. */
    val savedIn: String? = null,
    val home: FinishedJobHomeDto? = null,
    val preview: FinishedJobSaveDto? = null,
    val showPrice: Boolean = false,
    val reading: Boolean = false,
    val saving: Boolean = false,
    val problem: String? = null,
    /** Their date of birth is missing: the one no they can do something about. */
    val needsAge: Boolean = false,
)

@HiltViewModel
internal class FinishedJobHomeSaveViewModel
    @Inject
    constructor(
        private val repository: FinishedJobSaveRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(FinishedJobHomeSaveUi())
        val ui: StateFlow<FinishedJobHomeSaveUi> = _ui.asStateFlow()

        private var job: FinishedJob? = null
        private var reading: Job? = null

        fun start(job: FinishedJob) {
            this.job = job
            when (job) {
                is FinishedJob.Request -> _ui.update { it.copy(homes = listOf(job.home)) }
                is FinishedJob.Task ->
                    viewModelScope.launch {
                        // An older server has nothing to save to: the card stays away.
                        val now = (repository.homes(job.id) as? NetworkResult.Success)?.data ?: return@launch
                        val savedIn = if (now.saved) now.home?.name ?: YOUR_HOME else null
                        _ui.update { it.copy(homes = now.homes.orEmpty(), savedIn = savedIn) }
                    }
            }
        }

        /** The sheet opened. With one home there is nothing to choose. With more, nothing is chosen for them. */
        fun open() {
            reading?.cancel()
            _ui.update { it.cleared().copy(home = null) }
            ui.value.homes.singleOrNull()?.let(::choose)
        }

        fun choose(home: FinishedJobHomeDto) {
            if (ui.value.saving || ui.value.home?.id == home.id) return
            _ui.update { it.cleared().copy(home = home) }
            read()
        }

        fun again() {
            _ui.update { it.cleared() }
            read()
        }

        fun togglePrice() = _ui.update { it.copy(showPrice = !it.showPrice) }

        private fun read() {
            val job = job ?: return
            val home = ui.value.home ?: return
            reading?.cancel()
            _ui.update { it.copy(reading = true) }
            reading =
                viewModelScope.launch {
                    when (val answer = repository.preview(job, home)) {
                        is NetworkResult.Success -> show(answer.data, home)
                        is NetworkResult.Failure -> refuse(answer.error)
                    }
                    _ui.update { it.copy(reading = false) }
                }
        }

        private fun show(
            now: FinishedJobSaveDto,
            home: FinishedJobHomeDto,
        ) = _ui.update {
            when {
                now.saved -> it.cleared().copy(savedIn = home.name)
                now.review == null || now.service == null || now.otherReaders == null || (now.homeId ?: home.id) != home.id ->
                    it.copy(problem = "This home changed. Close this page and open it again.")
                else -> it.copy(preview = now)
            }
        }

        fun save() {
            val job = job ?: return
            val now = ui.value
            val home = now.home ?: return
            val review = now.preview?.review ?: return
            if (now.saving) return
            _ui.update { it.copy(saving = true, problem = null) }
            viewModelScope.launch {
                when (val answer = repository.save(job, home, review, now.showPrice)) {
                    is NetworkResult.Success ->
                        _ui.update {
                            if (answer.data.saved) {
                                it.cleared().copy(savedIn = home.name)
                            } else {
                                it.copy(problem = "We couldn’t save it. Please try again.")
                            }
                        }
                    is NetworkResult.Failure -> {
                        refuse(answer.error)
                        // Somebody else can read it now, or something in it changed: it stands here anew.
                        if (answer.error.crewDayCode == CHANGED) read()
                    }
                }
                _ui.update { it.copy(saving = false) }
            }
        }

        /** A no takes away what was read. After a lost answer it stays: the same press again saves it once. */
        private fun refuse(error: NetworkError) {
            val code = error.crewDayCode
            val isNo = code?.startsWith("HOME_") == true || error.code in GONE
            _ui.update {
                it.copy(
                    preview = it.preview.takeIf { !isNo },
                    showPrice = it.showPrice && !isNo,
                    problem = error.message,
                    needsAge = code == NO_AGE,
                )
            }
        }

        private companion object {
            const val YOUR_HOME = "your home"
            const val CHANGED = "HOME_REVIEW_CHANGED"
            const val NO_AGE = "HOME_RECORD_AGE"

            /** Signed out, not theirs, or not there. */
            val GONE = setOf(NetworkError.Unauthorized.code, NetworkError.Forbidden.code, NetworkError.NotFound.code)
        }
    }

/** What was read no longer holds: it goes, and so does the yes to it. */
private fun FinishedJobHomeSaveUi.cleared() = copy(preview = null, showPrice = false, problem = null, needsAge = false)
