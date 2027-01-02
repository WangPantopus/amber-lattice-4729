package app.pantopus.android.ui.screens.crewday.crew

import android.content.Context
import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayKeptStop
import app.pantopus.android.data.crewday.CrewDayReport
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.CrewDaySentReport
import app.pantopus.android.data.crewday.takesAway
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoCheck
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.mine.crewDayMore
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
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

/** A saved draft from an earlier app may predate the denial marker. This read does not mark messages as read. Null: not denied. */
private suspend fun CrewDayCrewRepository.deniesDraft(id: String): NetworkError? =
    when (val reply = myStop(id)) {
        is NetworkResult.Success -> NetworkError.Forbidden.takeIf { reply.data.id == id && !reply.data.mine && reply.data.report == "no" }
        is NetworkResult.Failure -> reply.error.takeIf { it.takesAway }
    }

/**
 * The report of one home's finished work. It opens from what is on the phone, so it works without signal; the server is
 * checked for an explicit loss of access when there is signal. A closed draft needs a fresh authorized home read.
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
        private val saved = kept
        private val homeId: String = kept.get<String>(CrewDayHomeViewModel.HOME_ID_KEY).orEmpty()
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        val online: StateFlow<Boolean> = network.isOnline

        /** Why there is no report to show. */
        private val missing = MutableStateFlow<CrewDayUiState<CrewDayReportPage>>(CrewDayUiState.Loading)

        /** Reported already, as the server has it: opened again after the app was closed. */
        private val stored = MutableStateFlow<CrewDaySentReport?>(null)

        private val reader = reports.beforeReading()
        private val verified = MutableStateFlow(false)

        private val current: Boolean get() = reports.routeAccess.current(reader, reports.beforeReading(), businessId, homeId)

        private fun available(): Boolean = verified.value && current

        val state: StateFlow<CrewDayUiState<CrewDayReportPage>> =
            combine(reports.reports, reports.sending, reports.sent, stored, missing) { all, sending, sent, stored, missing ->
                val report = all[homeId]
                val arrived = sent[homeId] ?: stored
                when {
                    report != null && !report.closed -> CrewDayUiState.Loaded(CrewDayReportPage.Kept(report, homeId in sending))
                    arrived != null -> CrewDayUiState.Loaded(CrewDayReportPage.Arrived(arrived))
                    report != null -> CrewDayUiState.Error(NetworkError.Forbidden)
                    else -> missing
                }
            }.combine(reports.routeAccess.changes) { page, _ ->
                if (current) page else CrewDayUiState.Error(NetworkError.Forbidden)
            }.combine(verified) { page, ready ->
                when {
                    !current -> CrewDayUiState.Error(NetworkError.Forbidden)
                    ready -> page
                    else -> missing.value
                }
            }.stateIn(viewModelScope, SharingStarted.Eagerly, CrewDayUiState.Loading)

        /** The crew skipped this home, and nobody has said yet that there is a way in. */
        val skipped: StateFlow<Boolean> =
            combine(reports.mornings, everyHalfMinute()) { homes, now -> homes.any { it.homeId == homeId && it.needsWayIn(now) } }
                .stateIn(viewModelScope, SharingStarted.Eagerly, false)

        private val _words = MutableStateFlow<List<String>>(emptyList())

        /**
         * The agreement's own words for the lines, from this page's read: on the screen only. A report whose day is over holds them as
         * "Agreed work 1" in the phone's file.
         */
        val words: StateFlow<List<String>> = _words.asStateFlow()

        /** Beside the box for the kind of work, where the phone knows this home's work only by its codes. */
        val more: StateFlow<List<String>> =
            combine(reports.mornings, everyHalfMinute()) { homes, now ->
                crewDayMore(homes.firstOrNull { it.homeId == homeId && it.isByCodes(now) }?.more.orEmpty())
            }.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

        /** Photos wait here to be looked at before one joins the report. */
        val check = CrewDayPhotoCheck(viewModelScope, kept, "crewDay.report.check")

        /** Photos picked or taken that aren't in the report yet. */
        val reading: StateFlow<Int> = check.waiting

        private val _problem = MutableStateFlow<String?>(null)
        val problem: StateFlow<String?> = _problem.asStateFlow()

        init {
            load()
            viewModelScope.launch { everyHalfMinute().collect { reports.dayEnded() } }
        }

        /**
         * A report begun before the phone knew which photos this work wants gets their places. Only for one the server turned
         * down for a missing photo: reading the home's page also counts the household's messages as read, for the whole crew.
         */
        private suspend fun learnNamedPhotos(begunAt: Long) {
            when (val reply = repository.home(homeId)) {
                is NetworkResult.Failure -> if (current) reports.homeRefused(homeId, reply.error)
                is NetworkResult.Success -> {
                    val home = reply.data
                    if (!current || home.id != homeId || home.proofNeeded.isEmpty()) return
                    if (reports.routeAccess.latest(businessId, homeId, home.day?.id) > reader.losses) return
                    edit { draft ->
                        if (draft.begunAt == begunAt && draft.proofNeeded.isEmpty()) draft.copy(proofNeeded = home.proofNeeded) else draft
                    }
                }
            }
        }

        fun load() {
            viewModelScope.launch {
                reports.load()
                val draft = reports.reports.first()[homeId]
                if (!current) return@launch
                if (draft != null && draft.businessId != businessId) {
                    missing.value = CrewDayUiState.Error(NetworkError.Forbidden)
                    return@launch
                }
                val local = draft != null || homeId in reports.sent.value
                if (local && draft?.closed != true && reports.routeAccess.latest(businessId, homeId) == 0) {
                    // An older draft names no day, so a refused day may have passed it by: asked about also while it is empty.
                    val recheck = draft != null && (!draft.isEmpty || draft.dayId == null) && online.value
                    val denied = if (recheck) repository.deniesDraft(homeId) else null
                    if (denied != null) {
                        if (current) reports.homeRefused(homeId, denied)
                        missing.value = CrewDayUiState.Error(NetworkError.Forbidden)
                    } else {
                        verified.value = current
                    }
                    return@launch
                }
                missing.value = CrewDayUiState.Loading
                when (val home = repository.home(homeId)) {
                    is NetworkResult.Success -> authorize(home.data)
                    is NetworkResult.Failure -> {
                        if (current) reports.homeRefused(homeId, home.error)
                        missing.value = CrewDayUiState.Error(home.error)
                    }
                }
            }
        }

        private suspend fun authorize(home: CrewDayHomeDto) {
            val route = reports.routeAccess
            if (!current || home.id != homeId || route.latest(businessId, homeId, home.day?.id) > reader.losses) {
                missing.value = CrewDayUiState.Error(NetworkError.Forbidden)
                return
            }
            route.remember(home.day?.id, homeId, businessId)
            if (home.state.group == REPORTED) {
                stored.value = CrewDaySentReport(home)
            } else {
                _words.value = home.agreedWork(home.included)
                val morning = home.morning(businessId, home.day?.id.orEmpty(), _words.value)
                reports.keepHome(homeId, morning, reader, businessId, home.day?.id)
                if (current) reports.begin(home, businessId, _words.value)
                // No report could be begun, as after another loss: said, with the way back, instead of loading for ever. Opened again, it asks anew.
                if (reports.reports.first()[homeId] == null) {
                    missing.value = CrewDayUiState.Error(NetworkError.Forbidden)
                    return
                }
            }
            verified.value = current
        }

        private fun edit(update: (CrewDayReport) -> CrewDayReport) {
            if (available()) reports.edit(homeId, update)
        }

        fun write(note: String) = edit { it.copy(note = note.take(it.noteRoom.coerceAtLeast(0))) }

        fun tick(line: String) = edit { it.copy(ticked = it.agreed.filter { l -> (l in it.ticked) != (l == line) }) }

        fun removePhoto(id: String) = edit { it.copy(photos = it.photos.filterNot { p -> p.id == id }) }

        fun writeProofNote(note: String) = edit { it.copy(proofNote = note.take(PROOF_NOTE_MAX)) }

        /** What the photos being taken or picked show; kept while the camera is in front, then each photo carries it. */
        fun showing(key: String?) {
            if (available()) saved[SHOWING_KEY] = key
        }

        /** Keeps what was picked, or the camera's own [original], which is deleted once it is read. */
        fun addPhotos(
            context: Context,
            uris: List<Uri>,
            original: File? = null,
        ) {
            if (!available()) return
            _problem.value = null
            val room = { MAX_PHOTOS - (kept()?.photos?.size ?: 0) }
            check.take(context, uris, original, room, shows = saved.get<String>(SHOWING_KEY)) {
                _problem.value = "A report holds $MAX_PHOTOS photos."
            }
        }

        /** They were looked at: now they join the report, and go up with it. */
        fun useChecked() =
            check.use { file, shows ->
                val bytes = withContext(Dispatchers.IO) { file.readBytes() }
                if (!available()) return@use
                if (!reports.addPhoto(homeId, bytes, shows)) _problem.value = FULL
                file.delete()
            }

        private fun kept(): CrewDayReport? = ((state.value as? CrewDayUiState.Loaded)?.data as? CrewDayReportPage.Kept)?.report

        /** A photo's own bytes, read once by its place in the page. */
        suspend fun photo(id: String): ByteArray? = if (available()) reports.photo(homeId, id)?.takeIf { available() } else null

        fun send() {
            _problem.value = null
            if (!available()) return
            val reviewed = kept() ?: return
            viewModelScope.launch {
                if (!available()) return@launch
                _problem.value =
                    when (reports.send(reviewed)) {
                        null -> "Check the stop and review this report before sending it again."
                        false -> FULL
                        true -> null
                    }
            }
        }

        fun tryNow() {
            viewModelScope.launch { if (available()) reports.deliver(homeId) }
        }

        fun change() {
            if (!available()) return
            val draft = kept() ?: return
            if (draft.homeId != homeId || draft.businessId != businessId || draft.accountId != reader.account) return
            val lacksNames = draft.stage == CrewDayReport.REFUSED && draft.refusedFor == PROOF_MISSING && draft.proofNeeded.isEmpty()
            val back = reports.change(homeId)
            if (lacksNames) {
                viewModelScope.launch {
                    back.join()
                    if (available()) learnNamedPhotos(draft.begunAt)
                }
            }
        }

        fun discard(then: () -> Unit) {
            if (!available()) return
            check.clear()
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
            private const val PROOF_NOTE_MAX = 300
            private const val PROOF_MISSING = "PROOF_MISSING"
            private const val SHOWING_KEY = "crewDay.report.showing"
            private const val REPORTED = "reported"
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
            reports.reports.map { all -> all.values.filterNot { it.closed || it.isEmpty }.sortedBy { it.begunAt } }

        /** Stops nobody is known to have heard of, the oldest first. */
        val stops: Flow<List<CrewDayKeptStop>> = reports.stops.map { all -> all.values.sortedBy { it.pressedAt } }
        val sending: StateFlow<Set<String>> = reports.sending

        init {
            viewModelScope.launch { reports.load() }
            viewModelScope.launch { everyHalfMinute().collect { reports.dayEnded() } }
        }

        fun addToStop(
            homeId: String,
            note: String,
        ) = reports.addToStop(homeId, note)

        fun trySendingStop(homeId: String) = reports.trySendingStop(homeId)

        fun takeBackStop(stop: CrewDayKeptStop) {
            if (stop.problem == null) reports.dismissStop(stop)
        }

        fun acknowledgeStop(stop: CrewDayKeptStop) {
            if (stop.problem != null) reports.dismissStop(stop)
        }

        val saving = reports.stopSaving

        fun retrySaving(stop: CrewDayKeptStop) = reports.retrySaving(stop)

        val heard: StateFlow<Map<String, String>> = reports.heardStops

        fun readStop(homeId: String) = reports.readStop(homeId)
    }
