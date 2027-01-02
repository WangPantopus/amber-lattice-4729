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
import app.pantopus.android.data.api.models.crewday.CrewDayHomeProblemDto
import app.pantopus.android.data.api.models.crewday.CrewDayPhotoOutDto
import app.pantopus.android.data.api.models.crewday.CrewDayProblemAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayProblemDoneBody
import app.pantopus.android.data.api.models.crewday.CrewDayScopeDto
import app.pantopus.android.data.api.models.crewday.CrewDayStopReportBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayReadTicket
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.crewday.takesAway
import app.pantopus.android.ui.screens.crewday.CrewDayOnce
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoTray
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayWritingState
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.timesAppealed
import app.pantopus.android.ui.screens.crewday.timesSaid
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.runningFold
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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
        internal val calendarReview = CrewCalendarReview(::mayStep)

        val id: String = kept.get<String>(HOME_ID_KEY).orEmpty()
        val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        private val _found = MutableStateFlow<CrewDayScopeDto?>(null)

        /** What the last check of the home's answers gave; null before one, and once an answer is changed. */
        val found: StateFlow<CrewDayScopeDto?> = _found.asStateFlow()

        /** The check whose answer is still wanted. */
        private var checking: Any? = null

        /** Also gives up a check that is under way: its answer belongs to answers that aren't shown any more. */
        fun clearFound() {
            _found.value = null
            if (checking == null) return
            checking = null
            working(null)
        }

        /** Asks what the answers give. Nothing is written, so nothing is read again. */
        fun checkScope(answers: Map<String, Any?>) {
            if (!stillReading() || busy.value != null) return
            val check = Any()
            checking = check
            working(SCOPE)
            say(null)
            viewModelScope.launch {
                val result = repository.checkScope(id, answers)
                if (result is NetworkResult.Failure) heardNo(result.error)
                if (!stillReading() || checking !== check) return@launch
                checking = null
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

        private val reader = reports.beforeReading()

        override fun mayStep(): Boolean = stillReading()

        fun mayOpenReport(): Boolean = stillReading()

        init {
            // An open question can name a teammate, and the page isn't read while it waits: a loss found elsewhere closes both.
            viewModelScope.launch {
                reports.routeAccess.changes.collect { if (calendarReview.question.value != null) stillReading() }
            }
        }

        private fun canUpload(): Boolean = state.value.loaded != null && stillReading()

        private fun stillReading(): Boolean {
            if (accessLost) return false
            if (reports.routeAccess.current(reader, reports.beforeReading(), businessId, id)) return true
            closeHome(NetworkError.Forbidden)
            return false
        }

        private fun closeHome(error: NetworkError) {
            if (!closeIfDenied(error)) return
            photoReader = null
            clearFound()
            _mixed.value = false
            cancelPhotoCheck()
            replacements.clear()
            _writing.value = CrewDayWritingState()
            _outOfReach.value = false
            calendarReview.leave()
        }

        override suspend fun read(): NetworkResult<CrewDayHomeDto> {
            if (!stillReading()) return NetworkResult.Failure(NetworkError.Forbidden)
            val asked = reports.beforeReading()
            val result = repository.home(id)
            if (!stillReading() || (result is NetworkResult.Success && !accepts(result.data))) {
                closeHome(NetworkError.Forbidden)
                return NetworkResult.Failure(NetworkError.Forbidden)
            }
            if (result is NetworkResult.Failure) closeHome(result.error)
            keptAhead(result, asked)
            if (result is NetworkResult.Success && !stillReading()) return NetworkResult.Failure(NetworkError.Forbidden)
            photoReader = if (result is NetworkResult.Success && asked == reports.beforeReading()) asked else null
            return result
        }

        /** Asked when the price is about to be written: only that form needs the whole day. */
        fun lookForLengths() {
            if (!stillReading()) return
            val day = state.value.loaded?.takeIf { it.has("quote") }?.day?.id ?: return
            viewModelScope.launch {
                val asked = reports.beforeReading()
                val read = repository.day(day)
                if (!stillReading()) return@launch
                if (read is NetworkResult.Failure) {
                    // Any other no is about the minutes alone: the price can be sent without them.
                    if (!read.error.takesAway) return@launch
                    closeHome(read.error)
                    return@launch reports.dayRefused(day, businessId, read.error, asked)
                }
                if (read !is NetworkResult.Success || read.data.id != day) return@launch
                if (!read.data.canEdit && !read.data.onRoute) {
                    closeHome(NetworkError.Forbidden)
                    reports.dayRefused(day, businessId, NetworkError.Forbidden, asked)
                    return@launch
                }
                reports.rememberDays(businessId, read.data.reportDays(), asked)
                if (stillReading()) _mixed.value = read.data.priceOptions.orEmpty().any { it.minutes != null }
            }
        }

        private fun accepts(home: CrewDayHomeDto): Boolean {
            if (home.id != id || reports.routeAccess.latest(businessId, id, home.day?.id) > reader.losses) return false
            reports.routeAccess.remember(home.day?.id, id, businessId)
            return true
        }

        /** For when the signal goes: as the server has it now, also right after a tap. */
        private suspend fun keptAhead(
            answer: NetworkResult<CrewDayHomeDto>,
            asked: CrewDayReadTicket,
        ) {
            val now = reports.beforeReading()
            if (asked.account != now.account || asked.session != now.session) return
            if (answer is NetworkResult.Failure) reports.homeRefused(id, answer.error)
            val home = (answer as? NetworkResult.Success)?.data ?: return
            if (home.id != id) return
            val morning = home.morning(businessId, home.day?.id.orEmpty(), home.agreedWork(home.included))
            reports.keepHome(id, morning, asked, businessId, home.day?.id)
        }

        /** The one place where a step, a message or a photo that was refused can take this home away, also when no read follows. */
        override suspend fun heardNo(error: NetworkError) {
            if (!error.takesAway) return
            closeHome(error)
            keptAhead(NetworkResult.Failure(error), reader)
        }

        private suspend fun upload(
            jpeg: ByteArray,
            purpose: String,
        ): NetworkResult<String> =
            repository.uploadWorkPhoto(id, jpeg, purpose = purpose).also { if (it is NetworkResult.Failure) heardNo(it.error) }

        fun send(text: String) {
            if (!stillReading() || _writing.value.sending || text.isBlank()) return
            _writing.update { it.copy(sending = true, problem = null) }
            viewModelScope.launch {
                val result = repository.messageHome(id, text)
                if (result is NetworkResult.Failure) heardNo(result.error)
                if (!stillReading()) return@launch
                when (result) {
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
            ) {
                if (canUpload()) upload(it, "extra") else NetworkResult.Failure(NetworkError.Forbidden)
            }

        fun proposeExtra(
            what: String,
            cents: Int,
            minutes: Int,
            /** False for what a check of the home found: a colleague's photos show something else. */
            withNote: Boolean,
        ) = step("extra", "Sent. The original agreement stands until they approve.") {
            val sent = extraPhotos.paths
            // What a colleague photographed goes with it, unless there are newer ones.
            val noted = state.value.loaded?.extraNote?.takeIf { withNote }?.photos.orEmpty()
            val photos = sent.ifEmpty { noted.map { it.path } }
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
            ) {
                if (canUpload()) upload(it, "answer") else NetworkResult.Failure(NetworkError.Forbidden)
            }

        /** [again]: another one may follow the first, so the words and photos that weren't sent stay in their sheet. */
        private fun stepOnce(
            step: CrewDayOnce<CrewDayHomeDto>,
            again: Boolean = false,
            call: suspend () -> NetworkResult<CrewDayHomeDto>,
        ) {
            var said = step.notice
            var unsent = false
            stepSaying(step.key, { said(it) }, stays = { unsent && again }) {
                val answer =
                    unheard.send(step, call) {
                        unsent = true
                        said = { if (again) FIRST_ARRIVED else ONLY_ARRIVED }
                    }
                answer.also { if (!unsent || !again) answered(it) }
            }
        }

        fun answerProblem(
            key: String,
            body: CrewDayProblemAnswerBody,
        ) {
            val whole = body.copy(photoPaths = answerPhotos.paths)
            val before = state.value.loaded?.problem
            val said: (CrewDayHomeDto) -> String = {
                val checking = it.problem?.offer?.isChecking == true
                "Sent. " + if (checking) "Pantopus checks that somebody is on duty then." else "The household and Pantopus support have it."
            }
            stepOnce(CrewDayOnce(key, whole, said) { it.problem?.has(whole, before) == true }, again = true) {
                repository.answerProblem(id, whole)
            }
        }

        fun finishProblem(note: String) {
            val body = CrewDayProblemDoneBody(note.trim(), answerPhotos.paths)
            // That it can't be reported any more may have another reason: only the return itself says that it is.
            val arrived: (CrewDayHomeDto) -> Boolean = { it.problem?.comingBack?.status == "reported" }
            stepOnce(CrewDayOnce("problem_done", body, { "Sent. The household can look at it now." }, arrived)) {
                repository.finishProblem(id, body)
            }
        }

        fun appeal(note: String) {
            val words = note.trim()
            val before = state.value.loaded?.problem?.history.orEmpty().timesAppealed(words)
            // That it can't be appealed any more may have another reason too, such as its time.
            val arrived: (CrewDayHomeDto) -> Boolean = {
                it.problem?.let { case -> case.myAppeal || case.history.timesAppealed(words) > before } == true
            }
            stepOnce(CrewDayOnce("problem_appeal", words, { "Pantopus support looks again." }, arrived)) {
                repository.appealProblem(id, words)
            }
        }

        private fun answered(result: NetworkResult<*>) {
            if (result is NetworkResult.Success) answerPhotos.clear()
        }

        private var photoReader by mutableStateOf<CrewDayReadTicket?>(null)
        private val replacements = mutableSetOf<Pair<CrewDayPhotoReport, String>>()
        internal var taking by mutableStateOf<CrewDayPhotoReview?>(null)
            private set

        internal fun photoReport(
            home: CrewDayHomeDto,
            returning: Boolean,
        ): CrewDayPhotoReport? {
            val reader = photoReader?.takeIf { it == reports.beforeReading() } ?: return null
            if (home.id != id || id.isBlank() || reader.account.isNullOrBlank()) return null
            return home.reportForRemoval(reader, returning)
        }

        private fun current(review: CrewDayPhotoReview): Boolean =
            taking === review && state.value.loaded?.let { photoReport(it, review.report.returning) } == review.report

        /** Each sheet has its own tray. A pending upload can't follow a new choice, session or restored page. */
        internal fun reviewPhoto(
            report: CrewDayPhotoReport,
            path: String,
        ) {
            val home = state.value.loaded ?: return
            if (busy.value != null || report != photoReport(home, report.returning) || path !in report.shown) return
            cancelPhotoCheck()
            val only = path in report.rules.only.orEmpty() || (report to path) in replacements
            taking =
                CrewDayPhotoReview(report, path, only, viewModelScope) { review, bytes ->
                    if (current(review)) {
                        upload(bytes, if (report.returning) "answer" else "done")
                    } else {
                        NetworkResult.Failure(NetworkError.Forbidden)
                    }
                }
        }

        internal fun cancelPhotoCheck(review: CrewDayPhotoReview? = taking) {
            if (review !== taking) return
            taking = null
            review?.tray?.clear()
        }

        internal fun takePhotoOut(review: CrewDayPhotoReview) {
            if (busy.value != null || !current(review)) return
            val instead = review.replacement()
            if (review.needsPhoto && instead == null) return say("Add another photo before taking this one out.")
            clearProblem()
            working(PHOTO_OUT)
            viewModelScope.launch {
                if (!checkReport(review)) return@launch
                if (instead != review.replacement()) {
                    working(null)
                    return@launch say("Check the replacement photo again.")
                }
                val guard =
                    AuthenticatedDispatchGuard { credentials ->
                        check(credentials != null && credentials.userId == review.report.reader.account)
                        withContext(Dispatchers.Main.immediate) {
                            check(busy.value == PHOTO_OUT && current(review) && review.replacement() == instead)
                        }
                    }
                val answer = repository.takePhotoOut(id, review.path, listOfNotNull(instead), guard)
                // A denied home closes even after dismissal. A missing photo alone says nothing about home access.
                if (answer is NetworkResult.Failure && answer.error.takesAway) {
                    closeHome(answer.error)
                    keptAhead(answer, review.report.reader)
                    return@launch
                }
                if (!stillReading()) return@launch
                if (!current(review)) {
                    working(null)
                    if (review.report.reader == reports.beforeReading()) refresh()
                    return@launch
                }
                when (answer) {
                    is NetworkResult.Failure -> rejectedPhoto(answer, review)
                    is NetworkResult.Success -> {
                        cancelPhotoCheck()
                        show(answer.data)
                        working(null)
                        finish(PHOTO_OUT, "Photo taken out.")
                    }
                }
            }
        }

        private suspend fun checkReport(review: CrewDayPhotoReview): Boolean {
            // The read closes a denied home even if its sheet went away while the request was pending.
            val fresh = read()
            if (fresh !is NetworkResult.Success || !current(review)) {
                if (!accessLost && fresh is NetworkResult.Failure && taking === review) {
                    rejectedPhoto(fresh)
                } else {
                    working(null)
                }
                return false
            }
            val home = fresh.data
            if (home.id == id) show(home) else photoReader = null
            if (current(review)) return true
            cancelPhotoCheck()
            working(null)
            say("The report changed. Check the photos again.")
            return false
        }

        private suspend fun rejectedPhoto(
            answer: NetworkResult.Failure,
            review: CrewDayPhotoReview? = null,
        ) {
            // Another path in the list may have lost its file. Only a new tap with a replacement can try again.
            if (review != null && answer.error.crewDayCode == "LAST_PHOTO") {
                if (checkReport(review)) {
                    replacements.add(review.report to review.path)
                    review.needsPhoto = true
                    review.tray.clear()
                    working(null)
                    clearProblem()
                }
                return
            }
            photoReader = null
            cancelPhotoCheck()
            working(null)
            refused(answer.error)
        }

        override fun onCleared() {
            cancelPhotoCheck()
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

        init {
            viewModelScope.launch { reports.routeAccess.changes.collect { stillReading() } }
        }

        fun onTheWay(minutes: Int) {
            var said = TOLD
            stepSaying("on_the_way", { said }) {
                val sent = repository.arriving(id, minutes)
                val refused = (sent as? NetworkResult.Failure)?.error
                _outOfReach.value = refused?.offersAnotherDay == true
                if (refused?.crewDayCode == HOME_ASKED) {
                    said = refused.crewDayMessage
                    read()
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
                repository.homeStep(id, key.replace('_', '-')).also { if (it is NetworkResult.Success) keptAhead(it, asked) }
            }

        /** Kept on the phone first, so it holds without signal; the page says that nobody was told until the server has it. */
        fun stopWork(
            reason: String,
            title: String,
            note: String,
        ) {
            if (!stillReading()) return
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
        suspend fun beginReport(home: CrewDayHomeDto): Boolean {
            if (!stillReading() || home != state.value.loaded) return false
            reports.begin(home, businessId, home.agreedWork(home.included))
            return stillReading()
        }

        companion object {
            private const val PHOTO_OUT = "photo_out"
            private const val FIRST_ARRIVED =
                "Your first one got through, so this one wasn't sent. Look at the first on the page before you send another."
            private const val ONLY_ARRIVED = "Your first one got through, so these words weren't sent."
            const val HOME_ID_KEY = "homeId"

            /** Opened on a step: [DONE] from a notice, which goes on to the report. */
            const val STEP_KEY = "step"
            const val SCOPE = "scope"
            const val DONE = "done"
            const val MESSAGE = "message"
            const val TOLD = "They know when to expect you."
        }
    }

/** Whether the case has this very answer and hadn't in [before]: an offer of its kind, sum and words with another id, or its words. */
private fun CrewDayHomeProblemDto.has(
    sent: CrewDayProblemAnswerBody,
    before: CrewDayHomeProblemDto?,
): Boolean {
    if (sent.kind == "explain") return history.timesSaid(sent.note) > before?.history.orEmpty().timesSaid(sent.note)
    val now = offer ?: return false
    val isNew = now.id != before?.offer?.id && now.kind == sent.kind
    return isNew && (sent.totalCents == null || now.totalCents == sent.totalCents) && now.note.orEmpty().trim() == sent.note.trim()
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

/** Signed URLs can rotate. The reader, report, shown paths and all permission paths must still match. */
internal data class CrewDayPhotoReport(
    val reader: CrewDayReadTicket,
    val homeId: String,
    val dayId: String,
    val returning: Boolean,
    val rules: CrewDayPhotoOutDto,
    val shown: List<String>,
)

internal class CrewDayPhotoReview(
    val report: CrewDayPhotoReport,
    val path: String,
    only: Boolean,
    scope: CoroutineScope,
    upload: suspend (CrewDayPhotoReview, ByteArray) -> NetworkResult<String>,
) {
    var needsPhoto by mutableStateOf(only)
    val tray = CrewDayPhotoTray(scope, SavedStateHandle(), "crewDay.photoOut.photos", max = 1) { upload(this, it) }

    fun replacement(): String? = tray.paths.singleOrNull()?.takeIf { needsPhoto && it.validPhotoPath() && it !in report.rules.paths }
}

private fun String.validPhotoPath() = isNotBlank() && this == trim()

private fun List<String>.validPhotoPaths() = all { it.validPhotoPath() } && distinct().size == size

private fun CrewDayPhotoOutDto.complete(): Boolean {
    val required = only ?: return false
    return paths.validPhotoPaths() && required.validPhotoPaths() &&
        paths.containsAll(required) && (paths.size > 1 || paths == required)
}

private fun CrewDayHomeDto.returnedPhotos() =
    problem?.takeIf { case ->
        case.offer?.let { it.status != "replaced" } == true
    }?.comingBack?.takeIf { it.status == "reported" }?.photos.orEmpty()

private fun CrewDayHomeDto.reportForRemoval(
    reader: CrewDayReadTicket,
    returning: Boolean,
): CrewDayPhotoReport? {
    val dayId = day?.id?.takeIf(String::isNotBlank) ?: return null
    val rules = photoOut?.takeIf { it.complete() } ?: return null
    val visible = if (returning) returnedPhotos() else photos
    val shown = visible.filter { it.url.isNotBlank() }.map { it.path }
    if (shown.isEmpty() || !shown.validPhotoPaths() || !rules.paths.containsAll(shown)) return null
    return CrewDayPhotoReport(reader, id, dayId, returning, rules, shown)
}
