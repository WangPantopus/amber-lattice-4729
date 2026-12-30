package app.pantopus.android.ui.screens.crewday.crew

import android.content.Context
import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayKeptStop
import app.pantopus.android.data.crewday.CrewDayReport
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.CrewDaySentReport
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.crewDayFiles
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import javax.inject.Inject

/** What is agreed to be done at a home: its own quote's words, else the day's list; and the extras this home took. */
internal fun CrewDayHomeDto.agreedWork(
    dayIncludes: List<String>,
    addOns: List<CrewDayOptionDto>? = null,
): List<String> {
    val own = scope?.trim().orEmpty()
    val work = if (own.isEmpty() || dayIncludes.all { it.trimEnd('.') in own }) dayIncludes else listOf(own)
    // The server names them in one line ("One story, gutter guards check").
    val taken = addOns.orEmpty().map { it.label }.filter { it.isNotBlank() && details.orEmpty().contains(", $it", ignoreCase = true) }
    // Approved extra work is agreed work; what was let go isn't.
    val approved =
        extras.orEmpty().filter { it.state != "released" && it.label.isNotBlank() }.groupBy { it.label }
            .map { (label, same) -> if (same.size > 1) "$label (${same.size})" else label }
    return (work + taken + approved).distinct()
}

/** A report on this phone, or one that arrived. */
sealed interface CrewDayReportPage {
    data class Kept(
        val report: CrewDayReport,
        val sending: Boolean,
    ) : CrewDayReportPage

    data class Arrived(
        val report: CrewDaySentReport,
    ) : CrewDayReportPage
}

/**
 * The report of one home's finished work. It opens from what is on the phone, so it works without signal; the server is
 * asked only when nothing is there yet.
 */
@HiltViewModel
class CrewDayReportViewModel
    @Inject
    constructor(
        private val reports: CrewDayReports,
        private val repository: CrewDayCrewRepository,
        network: NetworkMonitor,
        kept: SavedStateHandle,
    ) : ViewModel() {
        private val homeId: String = kept.get<String>(CrewDayHomeViewModel.HOME_ID_KEY).orEmpty()
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        val online: StateFlow<Boolean> = network.isOnline

        /** Why there is no report to show. */
        private val missing = MutableStateFlow<CrewDayUiState<CrewDayReportPage>>(CrewDayUiState.Loading)

        /** Reported already, as the server has it: opened again after the app was closed. */
        private val stored = MutableStateFlow<CrewDaySentReport?>(null)

        val state: StateFlow<CrewDayUiState<CrewDayReportPage>> =
            combine(reports.reports, reports.sending, reports.sent, stored, missing) { all, sending, sent, stored, missing ->
                val report = all[homeId]
                val arrived = sent[homeId] ?: stored
                when {
                    report != null -> CrewDayUiState.Loaded(CrewDayReportPage.Kept(report, homeId in sending))
                    arrived != null -> CrewDayUiState.Loaded(CrewDayReportPage.Arrived(arrived))
                    else -> missing
                }
            }.stateIn(viewModelScope, SharingStarted.Eagerly, CrewDayUiState.Loading)

        private val _reading = MutableStateFlow(0)

        /** Photos picked or taken that aren't in the report yet. */
        val reading: StateFlow<Int> = _reading.asStateFlow()

        private val _problem = MutableStateFlow<String?>(null)
        val problem: StateFlow<String?> = _problem.asStateFlow()

        init {
            load()
        }

        fun load() {
            viewModelScope.launch {
                reports.load()
                if (state.value is CrewDayUiState.Loaded) return@launch
                missing.value = CrewDayUiState.Loading
                when (val home = repository.home(homeId)) {
                    is NetworkResult.Success ->
                        if (home.data.state.group == REPORTED) {
                            stored.value = CrewDaySentReport(home.data)
                        } else {
                            reports.begin(home.data, businessId, home.data.agreedWork(home.data.included))
                        }
                    is NetworkResult.Failure -> missing.value = CrewDayUiState.Error(home.error)
                }
            }
        }

        fun write(note: String) = reports.edit(homeId) { it.copy(note = note.take(it.noteRoom.coerceAtLeast(0))) }

        fun tick(line: String) = reports.edit(homeId) { it.copy(ticked = it.agreed.filter { l -> (l in it.ticked) != (l == line) }) }

        fun removePhoto(id: String) = reports.edit(homeId) { it.copy(photos = it.photos.filterNot { p -> p.id == id }) }

        /** Keeps what was picked, or the camera's own [original], which is deleted once it is read. */
        fun addPhotos(
            context: Context,
            uris: List<Uri>,
            original: File? = null,
        ) {
            if (uris.isEmpty()) return
            _reading.update { it + 1 }
            _problem.value = null
            val app = context.applicationContext
            viewModelScope.launch {
                val files = app.crewDayFiles(uris)
                original?.delete()
                val room = MAX_PHOTOS - (kept()?.photos?.size ?: 0)
                val saved =
                    files.take(room.coerceAtLeast(0)).map { file ->
                        reports.addPhoto(homeId, withContext(Dispatchers.IO) { file.readBytes() })
                    }
                files.forEach { it.delete() }
                when {
                    files.size < uris.size -> _problem.value = UNREADABLE
                    saved.any { !it } -> _problem.value = FULL
                    files.size > room -> _problem.value = "A report holds $MAX_PHOTOS photos."
                }
                _reading.update { it - 1 }
            }
        }

        private fun kept(): CrewDayReport? = ((state.value as? CrewDayUiState.Loaded)?.data as? CrewDayReportPage.Kept)?.report

        /** A photo's own bytes, read once by its place in the page. */
        suspend fun photo(id: String): ByteArray? = reports.photo(homeId, id)

        fun send() {
            _problem.value = null
            viewModelScope.launch { if (!reports.send(homeId)) _problem.value = FULL }
        }

        fun tryNow() {
            viewModelScope.launch { reports.deliver(homeId) }
        }

        fun change() = reports.change(homeId)

        fun discard(then: () -> Unit) {
            viewModelScope.launch {
                reports.discard(homeId)
                then()
            }
        }

        override fun onCleared() {
            reports.tidy(homeId)
            super.onCleared()
        }

        companion object {
            const val MAX_PHOTOS = 8
            private const val REPORTED = "reported"
            private const val UNREADABLE = "That photo couldn't be read. Try another."
            private const val FULL = "This phone couldn't save it. Free up some space, then try again."
        }
    }

/** The reports on this phone that haven't arrived, for the crew's other pages. */
@HiltViewModel
class CrewDayUnsentReportsViewModel
    @Inject
    constructor(
        private val reports: CrewDayReports,
    ) : ViewModel() {
        val unsent: Flow<List<CrewDayReport>> =
            reports.reports.map { all -> all.values.filterNot { it.isEmpty }.sortedBy { it.begunAt } }

        /** Stops nobody is known to have heard of, the oldest first. */
        val stops: Flow<List<CrewDayKeptStop>> = reports.stops.map { all -> all.values.sortedBy { it.pressedAt } }
        val sending: StateFlow<Set<String>> = reports.sending

        init {
            viewModelScope.launch { reports.load() }
        }

        fun addToStop(
            homeId: String,
            note: String,
        ) = reports.addToStop(homeId, note)

        fun trySendingStop(homeId: String) = reports.trySendingStop(homeId)

        fun takeBackStop(homeId: String) = reports.takeBackStop(homeId)

        val heard: StateFlow<Map<String, String>> = reports.heardStops

        fun readStop(homeId: String) = reports.readStop(homeId)
    }
