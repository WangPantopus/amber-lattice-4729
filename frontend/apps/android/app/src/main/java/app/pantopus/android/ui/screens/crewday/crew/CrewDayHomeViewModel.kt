package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayAskDto
import app.pantopus.android.data.api.models.crewday.CrewDayAskedDateAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayDamageBody
import app.pantopus.android.data.api.models.crewday.CrewDayDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraBody
import app.pantopus.android.data.api.models.crewday.CrewDayExtraNoteBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayPhotoOutDto
import app.pantopus.android.data.api.models.crewday.CrewDayProblemAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayProblemDoneBody
import app.pantopus.android.data.api.models.crewday.CrewDayScopeDto
import app.pantopus.android.data.api.models.crewday.CrewDayStopReportBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayReadTicket
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoTray
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayWritingState
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/** One home for its crew: what it needs, its private conversation, and every step of its visit. */
@HiltViewModel
@Suppress("TooManyFunctions")
class CrewDayHomeViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val reports: CrewDayReports,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayHomeDto>() {
        internal val calendarReview = CrewCalendarReview()

        val id: String = kept.get<String>(HOME_ID_KEY).orEmpty()
        val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        private val _found = MutableStateFlow<CrewDayScopeDto?>(null)

        /** What the last check of the home's answers gave; null before one, and once an answer is changed. */
        val found: StateFlow<CrewDayScopeDto?> = _found.asStateFlow()

        fun clearFound() {
            _found.value = null
        }

        /** Asks what the answers give. Nothing is written, so nothing is read again. */
        fun checkScope(answers: Map<String, Any?>) {
            if (busy.value != null) return
            working(SCOPE)
            say(null)
            viewModelScope.launch {
                val result = repository.checkScope(id, answers)
                working(null)
                when (result) {
                    is NetworkResult.Success -> _found.value = result.data
                    is NetworkResult.Failure -> refused(result.error)
                }
            }
        }

        private val _writing = MutableStateFlow(CrewDayWritingState())
        val writing: StateFlow<CrewDayWritingState> = _writing.asStateFlow()

        /** Homes whose stop is still on this phone. Once one arrives, the page is read again. */
        val held: StateFlow<Set<String>> = reports.stops.map { it.keys }.stateIn(viewModelScope, SharingStarted.Eagerly, emptySet())

        init {
            viewModelScope.launch {
                held.runningFold(emptySet<String>() to false) { (before, _), now -> now to (before - now).isNotEmpty() }
                    .collect { (_, arrived) -> if (arrived) refresh() }
            }
        }

        private val _mixed = MutableStateFlow(false)

        /** The day's kinds of home take different times, so a price of the crew's own may say its minutes. */
        val mixed: StateFlow<Boolean> = _mixed.asStateFlow()

        override suspend fun read(): NetworkResult<CrewDayHomeDto> {
            val asked = reports.beforeReading()
            return repository.home(id).also {
                photosReadable = it is NetworkResult.Success
                keptAhead(it, asked)
                lookForLengths((it as? NetworkResult.Success)?.data)
            }
        }

        private fun lookForLengths(home: CrewDayHomeDto?) {
            val day = home?.day?.id?.takeIf { home.has("quote") } ?: return
            viewModelScope.launch {
                val read = repository.day(day) as? NetworkResult.Success ?: return@launch
                _mixed.value = read.data.priceOptions.orEmpty().any { it.minutes != null }
            }
        }

        /** For when the signal goes: as the server has it now, also right after a tap. */
        private suspend fun keptAhead(
            answer: NetworkResult<CrewDayHomeDto>,
            asked: CrewDayReadTicket,
        ) {
            if (answer is NetworkResult.Failure) reports.homeRefused(id, answer.error)
            val home = (answer as? NetworkResult.Success)?.data ?: return
            reports.keepHome(id, home.morning(businessId, home.day?.id.orEmpty(), home.agreedWork(home.included)), asked)
        }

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
            minutes: Int?,
        ) = step("quote", "Private quote sent.") { repository.quoteHome(id, totalCents, scope.trim(), minutes) }

        fun decline(note: String) = step("decline") { repository.declineHome(id, note.trim()) }

        fun release(note: String) = step("release") { repository.releaseHome(id, note.trim()) }

        /** Photos of something found on the way, up as they are taken: an answer is only minutes away. */
        val extraPhotos =
            CrewDayPhotoTray(
                viewModelScope,
                kept,
                "crewDay.extra.photos",
                max = 4,
            ) { repository.uploadWorkPhoto(id, it, purpose = "extra") }

        fun proposeExtra(
            what: String,
            cents: Int,
            minutes: Int,
        ) = step("extra", "Sent. The original agreement stands until they approve.") {
            val sent = extraPhotos.paths
            // What a colleague photographed goes with it, unless there are newer ones.
            val photos = sent.ifEmpty { state.value.loaded?.extraNote?.photos.orEmpty().map { it.path } }
            repository.proposeExtra(id, CrewDayExtraBody(what.trim(), cents, minutes, photos.ifEmpty { null })).also(::cleared)
        }

        /** For someone who can't set a price: the business hears, the household doesn't. */
        fun noteExtra(
            what: String,
            minutes: Int,
        ) = step("extra_note", "Your manager has it. Don't start it until the household says yes.") {
            repository.noteExtra(id, CrewDayExtraNoteBody(what.trim(), minutes, extraPhotos.paths)).also(::cleared)
        }

        private fun cleared(result: NetworkResult<*>) {
            if (result is NetworkResult.Success) extraPhotos.clear()
        }

        /** Photos for an answer to a problem, or of the return visit. */
        val answerPhotos =
            CrewDayPhotoTray(
                viewModelScope,
                kept,
                "crewDay.answer.photos",
                max = 4,
            ) { repository.uploadWorkPhoto(id, it, purpose = "answer") }

        fun answerProblem(
            key: String,
            body: CrewDayProblemAnswerBody,
        ) = stepSaying(key, {
            val checking = it.problem?.offer?.isChecking == true
            if (checking) "Sent. Pantopus checks that somebody is on duty then." else "Sent. The household and Pantopus support have it."
        }) {
            repository.answerProblem(id, body.copy(photoPaths = answerPhotos.paths)).also(::answered)
        }

        fun finishProblem(note: String) =
            step("problem_done", "Sent. The household can look at it now.") {
                repository.finishProblem(id, CrewDayProblemDoneBody(note.trim(), answerPhotos.paths)).also(::answered)
            }

        fun appeal(note: String) = step("problem_appeal", "Pantopus support looks again.") { repository.appealProblem(id, note.trim()) }

        private fun answered(result: NetworkResult<*>) {
            if (result is NetworkResult.Success) answerPhotos.clear()
        }

        /** The photo that takes the place of a report's only one. */
        val insteadPhotos =
            CrewDayPhotoTray(
                viewModelScope,
                kept,
                "crewDay.photoOut.photos",
                max = 1,
            ) { repository.uploadWorkPhoto(id, it, purpose = "done") }

        private var photosReadable by mutableStateOf(false)
        private var checkingPhoto: String? = null

        /** No action on a missing or inconsistent list. A report with just one path always needs a replacement. */
        internal fun permittedPhotos(home: CrewDayHomeDto): CrewDayPhotoOutDto? {
            if (!photosReadable || home.id != id) return null
            val out = home.photoOut ?: return null
            val only = out.only ?: return null
            val complete = out.paths.isNotEmpty() && out.paths.none(String::isBlank) && only.all { it in out.paths }
            return out.takeIf { complete && (out.paths.distinct().size > 1 || only == out.paths) }
        }

        fun cancelPhotoCheck() {
            checkingPhoto = null
        }

        fun takePhotoOut(path: String) {
            if (busy.value != null) return
            val out = state.value.loaded?.let(::permittedPhotos)?.takeIf { path in it.paths } ?: return
            val instead = insteadPhotos.paths.singleOrNull()?.takeIf { it.isNotBlank() && it !in out.paths }
            val only = path in out.only.orEmpty()
            if (only && instead == null) return say("Add another photo before taking this one out.")
            clearProblem()
            working(PHOTO_OUT)
            checkingPhoto = path
            viewModelScope.launch {
                val fresh = repository.home(id)
                if (checkingPhoto != path) return@launch working(null)
                checkingPhoto = null
                if (fresh is NetworkResult.Failure) return@launch rejectedPhoto(fresh)
                val home = (fresh as NetworkResult.Success).data
                val stillChosen = !only || insteadPhotos.paths.singleOrNull() == instead
                if (permittedPhotos(home) != out || !stillChosen) {
                    insteadPhotos.clear()
                    working(null)
                    if (home.id == id) show(home) else photosReadable = false
                    return@launch say("The report changed. Check the photos again.")
                }
                val replacement = if (only) listOfNotNull(instead) else emptyList()
                when (val answer = repository.takePhotoOut(id, path, replacement)) {
                    is NetworkResult.Failure -> rejectedPhoto(answer)
                    is NetworkResult.Success -> {
                        insteadPhotos.clear()
                        show(answer.data)
                        working(null)
                        finish(PHOTO_OUT, "Photo taken out.")
                    }
                }
            }
        }

        private suspend fun rejectedPhoto(answer: NetworkResult.Failure) {
            photosReadable = false
            insteadPhotos.clear()
            working(null)
            refused(answer.error)
        }

        override fun onCleared() {
            insteadPhotos.clear()
            extraPhotos.clear()
            answerPhotos.clear()
            super.onCleared()
        }

        fun withdrawExtra() = step("withdraw_extra") { repository.withdrawExtra(id) }

        fun offerTime(dates: CrewDayDatesBody) =
            step("new_time", "Sent. They pick one or cancel free.") {
                calendarReview.submit { repository.offerTime(id, dates.copy(calendarChecked = it)) }
            }

        /** One more photo, with what it should show, or the address: the home decides, and a price can go out without it. */
        fun askHome(
            step: String,
            note: String = "",
        ) = step(step, "Asked. You can still quote without it.") {
            repository.askHome(id, step.removePrefix("ask_"), note.trim().ifEmpty { null })
        }

        fun endAsk(ask: CrewDayAskDto) = step("ask_end") { repository.endAsk(id, ask.id) }

        /** At a time the home named its visit moves at once; at another one the home says yes first. The page says which it was. */
        fun agreeDate(
            ask: CrewDayAskDto,
            day: CrewDayDateBody,
            note: String,
        ) = step(AGREE_DATE) {
            val words = note.trim().ifEmpty { null }
            val body = CrewDayAskedDateAnswerBody(ask.id, day.date, day.windowStart, day.windowEnd, note = words)
            calendarReview.submit { repository.answerAskedDate(id, body.copy(calendarChecked = it)) }
        }

        fun refuseDate(
            ask: CrewDayAskDto,
            note: String,
        ) = step(REFUSE_DATE, "The visit stays as it is.") {
            repository.answerAskedDate(id, CrewDayAskedDateAnswerBody(ask.id, no = true, note = note.trim().ifEmpty { null }))
        }

        private val _outOfReach = MutableStateFlow(false)

        /** The last "On our way" was refused, and the server leaves offering another day open. */
        val outOfReach: StateFlow<Boolean> = _outOfReach.asStateFlow()

        fun onTheWay(minutes: Int) {
            var said = TOLD
            stepSaying("on_the_way", { said }) {
                val sent = repository.arriving(id, minutes)
                val refused = (sent as? NetworkResult.Failure)?.error
                _outOfReach.value = refused?.offersAnotherDay == true
                if (refused?.crewDayCode == HOME_ASKED) {
                    said = refused.crewDayMessage
                    repository.home(id)
                } else {
                    sent
                }
            }
        }

        fun startWork() = step("start") { repository.startWork(id) }

        /** `here`, `skip`, `access-restored` or `resume`: a tap and nothing to write. */
        fun simple(key: String) =
            step(key, SIMPLE_STEPS[key]) {
                val asked = reports.beforeReading()
                repository.homeStep(id, key.replace('_', '-')).also { keptAhead(it, asked) }
            }

        /** Kept on the phone first, so it holds without signal; the page says that nobody was told until the server has it. */
        fun stopWork(
            reason: String,
            title: String,
            note: String,
        ) {
            val home = state.value.loaded ?: return
            viewModelScope.launch {
                reports.stopWork(home, businessId, reason, title, note)
                finish(STOP)
            }
        }

        fun reportStopped(body: CrewDayStopReportBody) =
            step(STOP_REPORT, "Sent to your manager.") { repository.reportStopped(id, body).also(::answered) }

        fun noteDamage(note: String) =
            step(DAMAGE, "Noted. Go on if it's safe.") {
                repository.noteDamage(id, CrewDayDamageBody(note.trim(), answerPhotos.paths)).also(::answered)
            }

        fun cantGetIn(note: String) = step("cant_get_in", "We asked the household.") { repository.cantGetIn(id, note.trim()) }

        /** The report opens on this phone, whether or not there is signal by then. */
        suspend fun beginReport(home: CrewDayHomeDto) = reports.begin(home, businessId, home.agreedWork(home.included))

        companion object {
            private const val PHOTO_OUT = "photo_out"
            const val HOME_ID_KEY = "homeId"

            /** Opened on a step: [DONE] from a notice, which goes on to the report. */
            const val STEP_KEY = "step"
            const val SCOPE = "scope"
            const val DONE = "done"
            const val MESSAGE = "message"
            const val TOLD = "They know when to expect you."
        }
    }

/** Steps of a stop that are done with the tap, and what is said after them. */
internal val SIMPLE_STEPS =
    mapOf(
        "here" to "They know you're here.",
        "skip" to "Skipped for now. It's last on today's route.",
        "access_restored" to "You can go back in.",
        "resume" to "Work goes on.",
    )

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
