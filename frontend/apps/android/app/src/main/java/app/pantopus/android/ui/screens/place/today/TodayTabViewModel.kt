package app.pantopus.android.ui.screens.place.today

import android.app.KeyguardManager
import android.content.Context
import android.net.Uri
import androidx.compose.runtime.MutableState
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.data.ai.PickupFlyerReader
import app.pantopus.android.data.ai.PickupFlyerReading
import app.pantopus.android.data.ai.RadonReportReader
import app.pantopus.android.data.ai.RadonReportReading
import app.pantopus.android.data.analytics.PilotEvents
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.homes.HomeTaskDto
import app.pantopus.android.data.api.models.homes.MyHomesResponse
import app.pantopus.android.data.api.models.homes.OwnershipClaimDto
import app.pantopus.android.data.api.models.homes.showsCopyBeforeRecheck
import app.pantopus.android.data.api.models.hub.BriefInterests
import app.pantopus.android.data.api.models.hub.MorningBriefDto
import app.pantopus.android.data.api.models.hub.NotificationPreferencesPatch
import app.pantopus.android.data.api.models.place.PickupCollection
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.saved_places.AroundYouDto
import app.pantopus.android.data.api.models.saved_places.SavedPlaceDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.hub.HubRepository
import app.pantopus.android.data.hub.NotificationPreferencesRepository
import app.pantopus.android.data.place.PlaceRepository
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.saved_places.AroundYouPlace
import app.pantopus.android.data.saved_places.AroundYouRepository
import app.pantopus.android.data.saved_places.SavedPlacesRepository
import app.pantopus.android.data.saved_places.TodayArea
import app.pantopus.android.data.saved_places.TodayAreaStore
import app.pantopus.android.data.store.Stored
import app.pantopus.android.data.widget.TodayWidgetStore
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScopeFactory
import app.pantopus.android.ui.screens.homes.tasks.HomeTaskAccess
import app.pantopus.android.ui.screens.homes.tasks.HomeTaskAccessFactory
import app.pantopus.android.ui.screens.homes.tasks.HomeTaskCreationFactory
import app.pantopus.android.ui.screens.place.detail.AddressCalendarActions
import app.pantopus.android.ui.screens.place.detail.KeptDraft
import app.pantopus.android.ui.screens.place.detail.RadonTodayMemory
import app.pantopus.android.ui.screens.profile.ProfilePostCards
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.net.HttpURLConnection.HTTP_CONFLICT
import java.time.Instant
import java.time.ZoneId
import javax.inject.Inject
import kotlin.math.abs

private const val SAVED_ANCHOR_TOLERANCE = 0.000001

/** Today's long brief is read again on a visit once its last answer is this old (as Today's own copy). */
private const val DAY_BRIEF_FRESH_MS = 10 * 60 * 1000L

/** What Today's long brief is about: the home ([homeId]) or saved place ([savedPlaceId]) Today shows. */
data class BriefPlace(
    val homeId: String? = null,
    val savedPlaceId: String? = null,
)

/** A brief read for [place], with the stories it lists, at [readAt]. */
private data class DayBriefCopy(
    val place: BriefPlace,
    val brief: MorningBriefDto?,
    val storyIds: Set<String>,
    val readAt: Long,
)

/** The place Today's brief is about: none for a city kept on the phone or a claim in review. */
private fun briefPlaceOf(state: TodayTabUiState): BriefPlace? {
    val shown = (state as? TodayTabUiState.Loaded)?.takeIf { it.claim == null && it.area == null } ?: return null
    return shown.calendarHomeId?.let { BriefPlace(homeId = it) } ?: shown.savedPlace?.let { BriefPlace(savedPlaceId = it.id) }
}

/** The brief's question on screen: [reopened] from the card, [saving] its answer, or the last save [failed]. */
data class BriefQuestionUi(
    val reopened: Boolean = false,
    val saving: Boolean = false,
    val failed: Boolean = false,
)

/** The agenda reads its tasks once more when a token refresh mid-read left the first read unanswered. */
private const val TASK_READ_ATTEMPTS = 2

/** Contract §4, Today: a copy older than this gets the quiet "Couldn't refresh" line when a refresh fails. */
internal const val TODAY_MAX_SHOWN_AGE_MS = 2 * 60 * 60 * 1000L

/** Contract §4, Today alerts: an alert check older than this is never shown as "no alerts". */
internal const val TODAY_ALERTS_MAX_SHOWN_AGE_MS = 30 * 60 * 1000L

/**
 * The Today tab (Wedge v2 D2): the primary home's Today group — weather,
 * air, alerts, sun, and the address calendar — as a tab root instead of
 * a detail page. Resolves the primary home the same way the Place tab
 * does (`/api/homes/my-homes`, `is_primary_owner` first). Mirrors the
 * iOS `TodayTabRoot`.
 */
// Today owns the existing calendar/preferences actions as well as its copy lifecycle.
@Suppress("TooManyFunctions", "LargeClass")
@HiltViewModel
class TodayTabViewModel
    @Inject
    constructor(
        private val homesRepository: HomesRepository,
        private val repo: PlaceRepository,
        private val savedPlacesRepository: SavedPlacesRepository,
        private val hubRepository: HubRepository,
        private val preferencesRepository: NotificationPreferencesRepository,
        sessionScopes: HomeClaimSessionScopeFactory,
        private val appLock: AppLockManager,
        @ApplicationContext context: Context,
        val radonFactory: HomeTaskCreationFactory,
    ) : ViewModel(),
        AddressCalendarActions {
        @Inject lateinit var pilotEvents: PilotEvents

        /** The home-screen widget shows what Today last showed (unit tests build this without Hilt). */
        @Inject lateinit var todayWidget: TodayWidgetStore

        /** The city kept before an address (TABCARD §4a; unit tests build this without Hilt, and Today starts at the card). */
        @Inject lateinit var areas: TodayAreaStore

        /** Around you's reads (unit tests build this without Hilt, and Today then shows no switch). */
        @Inject lateinit var aroundYou: AroundYouRepository

        /** Around you's posts' taps (reactions, saves, reports, shares). */
        @Inject lateinit var postsRepository: PostsRepository

        /** Who Around you's cards are for. */
        @Inject lateinit var authRepository: AuthRepository

        private val _aroundToast = MutableStateFlow<String?>(null)

        /** Feedback from a tap on an Around you post ("Saved.", "Reposted. Your connections see it, …"). */
        val aroundToast: StateFlow<String?> = _aroundToast.asStateFlow()

        fun dismissAroundToast() {
            _aroundToast.value = null
        }

        /** A note from the magazine itself ("No calendar app on this phone."). */
        fun showAroundToast(message: String) {
            _aroundToast.value = message
        }

        /**
         * Around you's headlines as Pulse cards (each is a post by the Pantopus curator account), with what the viewer's
         * taps did to them: the profile's card controller, so the same taps, endpoints and menus. Null without Hilt.
         */
        val aroundCards: ProfilePostCards? by lazy {
            if (!::postsRepository.isInitialized || !::authRepository.isInitialized) return@lazy null
            aroundYouCards(viewModelScope, postsRepository, authRepository) { _aroundToast.value = it }
        }

        /**
         * Around you's lists behind the first page (2026-11-24): the chosen chip and its list, read as it is scrolled.
         * Its posts are cards of [aroundCards] too, after the first page's. Null without Hilt.
         */
        internal val aroundLists: AroundYouLists? by lazy {
            if (!::aroundYou.isInitialized || !::postsRepository.isInitialized) return@lazy null
            AroundYouLists(
                scope = viewModelScope,
                aroundYou = aroundYou,
                postsRepository = postsRepository,
                cards = { aroundCards },
                earlierFrom = { _around.value?.magazine?.let { AroundYouLists.EarlierStart(it.next) } },
            ) { _around.value?.cardPosts.orEmpty() }
        }

        private val _locating = MutableStateFlow(false)

        /** "Use my location" is reading a fix, or loading the city's day it found. */
        val locating: StateFlow<Boolean> = _locating.asStateFlow()

        private val _locationRefused = MutableStateFlow(false)

        /** Location was refused or is off (or no fix came) on the last "Use my location". */
        val locationRefused: StateFlow<Boolean> = _locationRefused.asStateFlow()

        private val _state = MutableStateFlow<TodayTabUiState>(TodayTabUiState.Loading)
        val state: StateFlow<TodayTabUiState> = _state.asStateFlow()

        /** What the radon and first-use cards last knew per home, so coming back shows them at once. */
        val radonMemory = RadonTodayMemory()

        /** A read is running while content stays on screen; the pull indicator shows it only for a pull. */
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /**
         * The last read was a pull or Retry and it failed while the copy stayed: the screen says so whatever the
         * copy's age. A read the person didn't ask for stays quiet until the copy is past its max shown age (§3).
         */
        private val _pullFailed = MutableStateFlow(false)
        val pullFailed: StateFlow<Boolean> = _pullFailed.asStateFlow()

        /**
         * Around you, Today's second half (2026-11-14): local headlines for the place shown. The last answer for a place
         * stays when a read fails; another place starts from the answer the store kept for it, or blank without one.
         */
        private val _around = MutableStateFlow<AroundYouDto?>(null)
        val around: StateFlow<AroundYouDto?> = _around.asStateFlow()
        private var aroundPlace: AroundYouPlace? = null

        /** The Around you answer the store kept for [place], without a request (null: none, or an area's). */
        fun keptAround(place: AroundYouPlace?): AroundYouDto? =
            if (place != null && ::aroundYou.isInitialized) aroundYou.copy(place) else null

        /** Reads Around you for [place] (null: nothing is shown, so nothing is kept). */
        fun readAround(place: AroundYouPlace?) {
            if (place != aroundPlace) {
                aroundPlace = place
                // Another place's edition: the split starts at its own lead, never at the last place's story.
                _selectedStory.value = null
                // The answer kept for this place (on the phone, after a relaunch) shows at once, so Today opens with the
                // switch it had last time instead of growing it a moment later.
                val kept = keptAround(place)
                _around.value = kept
                // Another place starts at All, with no list read.
                aroundLists?.show(place)
                // A copy never undoes a tap (-1 is no read's revision).
                kept?.let { aroundLists?.showCards(-1) ?: aroundCards?.show(it.cardPosts, readRevision = -1) }
            }
            if (place == null || !::aroundYou.isInitialized) return
            // Back from a post's page: its card in the open list takes what was done there.
            aroundLists?.backFromPost()
            // A tap made while this read is out keeps its value over the read's (ProfilePostCards.show).
            val revision = aroundCards?.actionRevision ?: 0
            viewModelScope.launch {
                val result = aroundYou.read(place)
                if (result is NetworkResult.Success && aroundPlace == place) {
                    _around.value = result.data
                    aroundLists?.showCards(revision) ?: aroundCards?.show(result.data.cardPosts, readRevision = revision)
                }
            }
        }

        /** An Around you card was tapped: its post page opens at once from the card's copy (as from Pulse). */
        fun seedAroundPost(postId: String) {
            if (!::postsRepository.isInitialized) return
            (aroundLists?.opened(postId) ?: _around.value?.cardPosts?.firstOrNull { it.id == postId })?.let(postsRepository::seedDetail)
        }

        private val _selectedStory = MutableStateFlow<String?>(null)

        /**
         * The story the 2-pane split shows on the right (tablets, unfolded foldables): the row tapped last, kept across
         * rotation and fold; null shows the lead story.
         */
        val selectedStory: StateFlow<String?> = _selectedStory.asStateFlow()

        /**
         * A magazine story was opened ([story] is its card, when the tap had one): [order] (the list it was opened from)
         * becomes the order the Story Reader moves through, and in the 2-pane split the story shows on the right.
         */
        fun openStory(
            storyId: String,
            story: StoryCardDto?,
            order: List<StoryCardDto>,
        ) {
            if (::aroundYou.isInitialized) aroundYou.rememberEdition(order.ifEmpty { listOfNotNull(story) })
            _selectedStory.value = storyId
            story?.post?.let { post -> if (::postsRepository.isInitialized) postsRepository.seedDetail(post) }
        }

        /** The order the Story Reader moves through, without opening a story (the 2-pane reader's first story). */
        fun useEdition(order: List<StoryCardDto>) {
            if (::aroundYou.isInitialized) aroundYou.rememberEdition(order)
        }

        /** The 2-pane reader moved on (Prev / Next): the row it shows is highlighted. */
        fun selectStory(storyId: String) {
            _selectedStory.value = storyId
        }

        private val noAroundRequest: StateFlow<Boolean> = MutableStateFlow(false)

        /**
         * Today should show its Around you half (a story link opened the reader over Today, or a reader handed its story
         * to the 2-pane split); the screen clears it with [aroundShown].
         */
        val showAround: StateFlow<Boolean>
            get() = if (::aroundYou.isInitialized) aroundYou.openAround else noAroundRequest

        /**
         * A pushed Story Reader became wide (a foldable unfolded, a window widened): [storyId] moves to the right of
         * Today's split, with Around you showing.
         */
        fun handOverStory(storyId: String) {
            _selectedStory.value = storyId
            if (::aroundYou.isInitialized) aroundYou.requestAroundHalf()
        }

        fun aroundShown() {
            if (::aroundYou.isInitialized) aroundYou.aroundHalfShown()
        }

        private val _pendingMutedTopics = MutableStateFlow<Set<String>?>(null)

        /**
         * The topics just muted or unmuted in Topics, shown at once while the server saves them and Around you is read
         * again; null once a read carries them.
         */
        val pendingMutedTopics: StateFlow<Set<String>?> = _pendingMutedTopics.asStateFlow()

        /** Topics' On / Muted: mutes exactly [topics] (Around you and the Morning and Evening Briefings), then reads again. */
        fun setMutedTopics(topics: Set<String>) {
            if (!::aroundYou.isInitialized) return
            _pendingMutedTopics.value = topics
            viewModelScope.launch {
                when (aroundYou.setMutedTopics(topics.toList())) {
                    is NetworkResult.Success -> {
                        val place = aroundPlace
                        if (place != null) {
                            val result = aroundYou.read(place)
                            if (result is NetworkResult.Success && aroundPlace == place) {
                                _around.value = result.data
                                aroundLists?.refresh()
                                aroundLists?.showCards(aroundCards?.actionRevision ?: 0)
                            }
                        }
                        if (_pendingMutedTopics.value == topics) _pendingMutedTopics.value = null
                    }
                    is NetworkResult.Failure -> {
                        if (_pendingMutedTopics.value == topics) _pendingMutedTopics.value = null
                        _aroundToast.value = "Couldn’t change your topics. Try again."
                    }
                }
            }
        }

        /** The last brief read, for the place it is about; it shows only while Today shows that place. */
        private val briefCopy = MutableStateFlow<DayBriefCopy?>(null)
        private val shownBrief: StateFlow<DayBriefCopy?> =
            combine(briefCopy, _state) { copy, shown -> copy?.takeIf { it.place == briefPlaceOf(shown) } }
                .stateIn(viewModelScope, SharingStarted.Eagerly, null)

        /**
         * Today's long brief (founder, 2026-12-04): `GET /api/hub/today/brief`'s `morning_brief` for the home or saved
         * place Today shows, on At home in place of the summary. Null (an older server, a city kept on the phone, a claim
         * in review, a failed first read) leaves At home as it was.
         */
        val dayBrief: StateFlow<MorningBriefDto?> =
            shownBrief.map { it?.brief }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

        /** The Around you stories the brief lists: "Top local briefs around you" under it leaves them out. */
        val briefStoryIds: StateFlow<Set<String>> =
            shownBrief.map { it?.storyIds.orEmpty() }.stateIn(viewModelScope, SharingStarted.Eagerly, emptySet())

        private val _briefQuestion = MutableStateFlow(BriefQuestionUi())

        /** The brief's question: reopened from the card, saving, or the last save failed. */
        val briefQuestion: StateFlow<BriefQuestionUi> = _briefQuestion.asStateFlow()
        private var dayBriefJob: Job? = null

        /**
         * Reads the brief about [place], the home or saved place Today has just read and shows (never a kept id from
         * before); without [force] only once the last answer for it is older than Today's own window.
         */
        private fun readDayBrief(
            place: BriefPlace,
            force: Boolean,
        ) {
            val kept = briefCopy.value?.takeIf { it.place == place }
            val fresh = kept != null && System.currentTimeMillis() - kept.readAt < DAY_BRIEF_FRESH_MS
            if (!force && fresh) return
            dayBriefJob?.cancel()
            dayBriefJob =
                viewModelScope.launch {
                    if (!sessionScope.confirmCurrent()) return@launch
                    val result = hubRepository.todayBrief(place.homeId, place.savedPlaceId)
                    if (result !is NetworkResult.Success || !sessionScope.confirmCurrent()) return@launch
                    briefCopy.value =
                        DayBriefCopy(place, result.data.morningBrief, result.data.listedStoryIds.toSet(), System.currentTimeMillis())
                }
        }

        /** "Choose what your brief watches for": the question opens again with what was saved. */
        fun reopenBriefQuestion() {
            _briefQuestion.value = BriefQuestionUi(reopened = true)
        }

        /**
         * Save ([chosen]: the chips on) or "Not now" (null): `PUT /api/hub/preferences` with `brief_interests`. The
         * question closes once saved and the brief is read again; a failure keeps it open and says so.
         */
        fun answerBriefQuestion(chosen: Set<String>?) {
            val asked = _briefQuestion.value
            if (asked.saving) return
            _briefQuestion.value = asked.copy(saving = true, failed = false)
            viewModelScope.launch {
                val answer = chosen?.let { BriefInterests.of(it) } ?: BriefInterests()
                val result = preferencesRepository.updatePreferences(NotificationPreferencesPatch(briefInterests = answer))
                if (result is NetworkResult.Success) {
                    val copy = briefCopy.value
                    briefCopy.value = copy?.copy(brief = copy.brief?.answered(chosen))
                    _briefQuestion.value = BriefQuestionUi()
                    // Read again about the place Today shows now.
                    briefPlaceOf(_state.value)?.let { readDayBrief(it, force = true) }
                } else {
                    _briefQuestion.value = asked.copy(saving = false, failed = true)
                }
            }
        }

        /** The home this tab shows, once resolved. */
        var homeId: String? = null
            private set
        override val calendarHomeId: String? get() = homeId

        /** The Home on screen: the person's, or the claimed one (the assistant and the ballot card open its public view). */
        val shownHomeId: String? get() = homeId ?: (_state.value as? TodayTabUiState.Loaded)?.claim?.homeId

        /**
         * The radon card's guard: Today still shows this home to this session, with the app and phone unlocked. It
         * binds to the home, not to one read of it: Today keeps its content while it reads again (pull to refresh,
         * coming back after its window), and a card built before that read stays usable for the same home.
         */
        val radonContext: suspend () -> Unit
            get() {
                val id = homeId
                return { check(id != null && pickupCurrent(id, loadVersion)) }
            }
        private var loadJob: Job? = null
        private var loadVersion = 0L
        private var active = true
        private val sessionScope = sessionScopes.create(viewModelScope)
        private val keyguard = context.getSystemService(KeyguardManager::class.java)
        private val _pickupPrimerHomeId = MutableStateFlow<String?>(null)
        override val pickupPrimerHomeId = _pickupPrimerHomeId.asStateFlow()
        private val _pickupSaved = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        override val pickupSaved: Flow<Unit> = _pickupSaved.asSharedFlow()

        override fun dismissPickupPrimer() {
            _pickupPrimerHomeId.value = null
        }

        /** "Read a flyer" in the pickup editor (unit tests build this without Hilt). */
        @Inject lateinit var flyerReader: PickupFlyerReader

        override val readsPickupFlyers: Boolean get() = ::flyerReader.isInitialized

        override suspend fun readPickupFlyer(photo: Uri): PickupFlyerReading? {
            val id = homeId ?: return null
            val version = loadVersion
            if (!pickupCurrent(id, version)) return null
            val reading = flyerReader.read(photo)
            return reading.takeIf { pickupCurrent(id, version) }
        }

        /** The household's tasks for "Coming up at home" (unit tests build this without Hilt). */
        @Inject lateinit var taskAccess: HomeTaskAccessFactory

        private val _agendaTasks = MutableStateFlow<List<HomeTaskDto>>(emptyList())

        /** The tasks this viewer may read at the home Today shows (TPR contract §6); none for guests, claims and saved places. */
        val agendaTasks: StateFlow<List<HomeTaskDto>> = _agendaTasks.asStateFlow()
        private var agendaAccess: Pair<String, HomeTaskAccess>? = null
        private var tasksJob: Job? = null

        /**
         * Reads the tasks through the screens' store, so a visit inside their fresh window costs no request. A refusal
         * (a guest, 403) shows no rows and no error; a failed read keeps what shows.
         */
        private fun readAgendaTasks(
            id: String,
            force: Boolean,
        ) {
            if (!::taskAccess.isInitialized) return
            // A read for this home is on its way: let it finish rather than start a second one.
            if (!force && tasksJob?.isActive == true && agendaAccess?.first == id) return
            tasksJob?.cancel()
            tasksJob =
                viewModelScope.launch {
                    // A token refresh mid-read (a cold start) retires the task access it was made under, or makes the
                    // store set the answer aside and hand back nothing. Read once more, through a new access if needed.
                    repeat(TASK_READ_ATTEMPTS) {
                        val access =
                            agendaAccess?.takeIf { it.first == id && it.second.isCurrent }?.second
                                ?: taskAccess.create(id, viewModelScope).also { agendaAccess = id to it }
                        val stored =
                            try {
                                access.listStored(force)
                            } catch (cancelled: CancellationException) {
                                throw cancelled
                            } catch (_: IllegalStateException) {
                                agendaAccess = null
                                return@repeat
                            }
                        if (homeId != id) return@launch
                        if (stored.data == null && stored.failure == null) return@repeat
                        val tasks = stored.data?.tasks
                        when {
                            tasks != null -> _agendaTasks.value = tasks
                            stored.failure.refusesStoredCopy -> _agendaTasks.value = emptyList()
                        }
                        return@launch
                    }
                }
        }

        /** "Read a lab report" in the radon sheet (unit tests build this without Hilt). */
        @Inject lateinit var radonReader: RadonReportReader

        override val readsRadonReports: Boolean get() = ::radonReader.isInitialized

        override suspend fun readRadonReport(report: Uri): RadonReportReading? {
            val id = homeId ?: return null
            val version = loadVersion
            if (!pickupCurrent(id, version)) return null
            val reading = radonReader.read(report)
            return reading.takeIf { pickupCurrent(id, version) }
        }

        override suspend fun enablePickupReminders(
            homeId: String,
            timezone: String,
        ): String? {
            val version = loadVersion
            if (!pickupCurrent(homeId, version)) return "Your session changed. Reopen Today to continue."
            val calendar = loadAddressCalendar()
            if (calendar == null || calendar.needsPickupDay) return "Confirm your pickup schedule before turning on reminders."
            val result =
                preferencesRepository.updatePreferences(
                    NotificationPreferencesPatch(eveningBriefingEnabled = true, dailyBriefingTimezone = timezone),
                    dispatchGuard = todayDispatchGuard(homeId, version),
                )
            if (!pickupCurrent(homeId, version)) return "Your session changed. Reopen Today to continue."
            return when (result) {
                is NetworkResult.Success -> if (result.data.eveningBriefingEnabled) null else "Couldn't enable pickup reminders. Try again."
                is NetworkResult.Failure -> result.error.displayMessage("Couldn't enable pickup reminders.")
            }
        }

        private suspend fun pickupCurrent(
            id: String,
            version: Long,
        ): Boolean = current(version) && homeId == id && !appLock.isLocked.value && keyguard?.isDeviceLocked == false

        private fun todayDispatchGuard(
            id: String?,
            version: Long,
        ): AuthenticatedDispatchGuard =
            AuthenticatedDispatchGuard { credentials ->
                viewModelScope.coroutineContext.ensureActive()
                sessionScope.requireCurrent()
                sessionScope.requireDispatchCredentials(credentials)
                viewModelScope.coroutineContext.ensureActive()
                check(loadVersion == version && homeId == id)
                check(!appLock.isLocked.value && keyguard?.isDeviceLocked == false)
            }

        private val _calendarBusy = MutableStateFlow(false)
        override val calendarBusy: StateFlow<Boolean> = _calendarBusy.asStateFlow()
        private val _calendarError = MutableStateFlow<String?>(null)
        override val calendarError: StateFlow<String?> = _calendarError.asStateFlow()
        override val pickupEdits = KeptDraft<MutableState<List<PickupCollection>>>()

        /**
         * Tab entry, including coming back after rotation or a dark-mode switch (contract §3): what's on screen
         * stays. A home's Today is read again only once the store says it is out of date (10 minutes, or a topic
         * marked it) or the day turned over at the home; without a home it is checked again quietly, so an address
         * saved since the last visit takes over.
         */
        fun load() {
            active = true
            homeId?.takeUnless(::mayKeepHome)?.let(::clearHomeCopy)
            when (val shown = _state.value) {
                is TodayTabUiState.Loaded ->
                    when {
                        // The shared bookmark and Today copies decide whether this visit needs a request.
                        shown.savedPlace != null -> refresh(force = !shown.isSameDay())
                        // Midnight in the home's time zone (contract §4) ends the copy even inside its window.
                        !shown.isSameDay() -> refresh(force = true)
                        // Today's copy is current; the agenda's tasks keep their own (shorter) window, as does the brief.
                        shown.calendarHomeId?.let(repo::todayIsCurrent) == true -> readCurrentHome(shown)
                        else -> refresh(force = false)
                    }
                TodayTabUiState.Loading -> {
                    showStoredToday()
                    if (loadJob?.isActive != true) refresh(force = false)
                }
                TodayTabUiState.NoPlace, is TodayTabUiState.ClaimInReview, is TodayTabUiState.Error -> refresh(force = false)
            }
        }

        /** Today's copy of the home is current: only what keeps its own window is read again. */
        private fun readCurrentHome(shown: TodayTabUiState.Loaded) {
            shown.calendarHomeId?.let { readAgendaTasks(it, force = false) }
            briefPlaceOf(shown)?.let { readDayBrief(it, force = false) }
        }

        private fun mayKeepHome(id: String): Boolean =
            homesRepository.myHomesCopy()?.homes?.firstOrNull { it.id == id }?.showsCopyBeforeRecheck == true

        /** Only open-ended household access may keep a home-linked Today between visits. */
        fun suspendContent() {
            if (!active) return
            active = false
            loadVersion++
            loadJob?.cancel()
            _refreshing.value = false
            homeId?.takeUnless(::mayKeepHome)?.let(::clearHomeCopy)
            // A claim's public view is read again on return, like any Home Today this account can't keep.
            (_state.value as? TodayTabUiState.Loaded)?.claim?.let { clearHomeCopy(it.homeId) }
        }

        private fun clearHomeCopy(id: String) {
            repo.forgetToday(id)
            _agendaTasks.value = emptyList()
            _state.value = TodayTabUiState.Loading
            _pickupPrimerHomeId.value = null
            if (::todayWidget.isInitialized) todayWidget.clear()
        }

        /** A first entry (a cold start too) shows the stored Today of the primary home at once; the read revalidates it. */
        private fun showStoredToday() {
            val homes = homesRepository.myHomesCopy() ?: return
            val id = primaryHomeId(homes)
            if (id == null) {
                val saved = savedPlacesRepository.listCopy()?.savedPlaces?.firstOrNull() ?: return
                val copy = savedPlacesRepository.todayCopy(saved.id)
                copy.data?.let {
                    _state.value =
                        TodayTabUiState.Loaded(
                            it, savedPlace = saved, fetchedAt = copy.fetchedAt, refreshFailed = copy.failure != null,
                        )
                }
                return
            }
            if (homes.homes.firstOrNull { it.id == id }?.showsCopyBeforeRecheck != true) {
                clearHomeCopy(id)
                return
            }
            val copy = repo.todayCopy(id)
            copy.data?.let { data ->
                homeId = id
                _state.value =
                    TodayTabUiState.Loaded(
                        data, calendarHomeId = id, fetchedAt = copy.fetchedAt, refreshFailed = copy.failure != null,
                    )
            }
        }

        /**
         * Reads Today through the screens' store: [force] reads now (pull to refresh, Retry, after a pickup edit);
         * otherwise a fresh stored copy answers without a request and an older one is revalidated with its ETag.
         * Content on screen stays while it is read again; only a first visit or an error waits on the network. A
         * failed read keeps the content and marks it, so the screen can say how old it is.
         */
        fun refresh(
            force: Boolean = true,
            asked: Boolean = false,
        ) {
            if (!active) return
            loadJob?.cancel()
            val version = ++loadVersion
            val shown = _state.value
            if (shown !is TodayTabUiState.Loaded && shown != TodayTabUiState.NoPlace && shown !is TodayTabUiState.ClaimInReview) {
                homeId = null
                _state.value = TodayTabUiState.Loading
            }
            _refreshing.value = true
            if (force) radonMemory.readAgain()
            loadJob =
                viewModelScope.launch {
                    try {
                        if (!current(version)) return@launch
                        val homes = homesRepository.myHomesStored(force || homeId?.let { !mayKeepHome(it) } == true)
                        if (!current(version)) return@launch
                        val homesList = homes.data
                        if (homesList == null) {
                            // A failed lookup isn't "no place": offer a retry instead of
                            // sending a resident off to claim an address they already have.
                            if (homes.failure.refusesStoredCopy) {
                                homeId?.let(::clearHomeCopy)
                            }
                            _state.value = _state.value.afterFailedRead(homes.failure.sentence("Couldn't load your place."))
                            return@launch
                        }
                        val id = primaryHomeId(homesList)
                        if (id == null) {
                            loadSavedPlace(version, force)
                            return@launch
                        }
                        loadHomeToday(homes, id, version, force)
                    } finally {
                        if (version == loadVersion) {
                            _refreshing.value = false
                            _pullFailed.value = asked && (_state.value as? TodayTabUiState.Loaded)?.refreshFailed == true
                        }
                    }
                }
        }

        /** Pull to refresh and Retry: [refresh] now, saying so if it fails (the iPhone shows a toast). */
        fun pull() = refresh(force = true, asked = true)

        private suspend fun loadHomeToday(
            homes: Stored<MyHomesResponse>,
            id: String,
            version: Long,
            force: Boolean,
        ) {
            val keep = homes.data?.homes?.firstOrNull { it.id == id }?.showsCopyBeforeRecheck == true
            homeId?.takeIf { it != id }?.let(::clearHomeCopy)
            homeId = id
            if (!keep) clearHomeCopy(id)
            if (!keep && homes.failure != null) {
                _state.value = TodayTabUiState.Error(homes.failure.sentence("Couldn't check your access."))
                return
            }
            val today = repo.todayStored(id, force || !keep, persist = keep)
            if (!current(version)) return
            val data = today.data
            val failure = today.failure
            when {
                data != null -> {
                    _state.value =
                        TodayTabUiState.Loaded(
                            data,
                            calendarHomeId = id,
                            fetchedAt = today.fetchedAt,
                            refreshFailed = failure != null,
                        )
                    if (keep && failure == null && ::todayWidget.isInitialized) todayWidget.write(data.todayWidgetSnapshot())
                    readAgendaTasks(id, force)
                    readDayBrief(BriefPlace(homeId = id), force)
                }
                // Access ended (contract §3): the store dropped the copy, and the server's answer shows.
                failure.refusesStoredCopy ->
                    _state.value = TodayTabUiState.Error(failure.sentence("Couldn't load today."))
                else -> {
                    val sameHome = _state.value.takeIf { (it as? TodayTabUiState.Loaded)?.calendarHomeId == id }
                    _state.value = sameHome.afterFailedRead(failure.sentence("Couldn't load today."))
                }
            }
        }

        override suspend fun loadAddressCalendar(): app.pantopus.android.data.api.models.place.PlaceAddressCalendarData? {
            val id = homeId ?: return null
            val version = loadVersion
            if (!current(version)) return null
            val result = repo.addressCalendar(id)
            if (!current(version) || homeId != id) return null
            val calendar = (result as? NetworkResult.Success)?.data?.calendar
            // The calendar section was down: the widget gets the dates Today now shows.
            val loaded = _state.value as? TodayTabUiState.Loaded
            if (calendar != null && loaded != null) {
                if (mayKeepHome(id) && ::todayWidget.isInitialized) {
                    todayWidget.write(loaded.intelligence.todayWidgetSnapshot(calendar))
                }
            }
            return calendar
        }

        /**
         * No place yet: a claim in review shows the claimed address's public Today under the claim's status (a claim
         * makes its Home theirs only once it's approved); without one, the claim prompt.
         */
        private suspend fun loadClaims(
            version: Long,
            force: Boolean,
        ) {
            val claims = homesRepository.myClaimsStored(force)
            if (!current(version)) return
            val claimsData = claims.data
            val claim = claimsData?.claims?.firstOrNull { it.isInReview }
            when {
                claimsData == null -> _state.value = _state.value.afterFailedRead(claims.failure.sentence("Couldn't load your place."))
                claim == null -> showArea(version, force)
                else -> loadClaimToday(claim, version)
            }
        }

        /**
         * No Home, saved address or claim in review (TABCARD §4a): the city kept on this phone for this account, its day
         * read like a saved address's Today; without one, the start card ([TodayTabUiState.NoPlace]). Over an hour old
         * while location stays allowed, the fix is read again quietly and a new point shows its own city.
         */
        private suspend fun showArea(
            version: Long,
            force: Boolean,
        ) {
            val area = if (::areas.isInitialized) areas.area() else null
            if (area == null) {
                _state.value = TodayTabUiState.NoPlace
                _locating.value = false
                return
            }
            loadAreaToday(area, version, force)
            val moved = areas.refreshIfOld() ?: return
            if (current(version)) loadAreaToday(moved, version, force = false)
        }

        /** The area's day from `POST /api/saved-places/area/today`; a failure keeps the same city's day, marked, or shows the error. */
        private suspend fun loadAreaToday(
            area: TodayArea,
            version: Long,
            force: Boolean,
        ) {
            val result = areas.today(area, force)
            if (!current(version)) return
            _state.value =
                when (result) {
                    is NetworkResult.Success ->
                        TodayTabUiState.Loaded(result.data.today, area = result.data.area, fetchedAt = result.data.fetchedAt)
                    is NetworkResult.Failure ->
                        _state.value
                            .takeIf { (it as? TodayTabUiState.Loaded)?.area?.samePoint(area) == true }
                            .afterFailedRead(result.error.sentence("Couldn't load today."))
                }
            _locating.value = false
        }

        /**
         * "Use my location" once the system allows it: one fix, rounded and kept for this account, then the city's day.
         * Location off or no fix: the line under the buttons.
         */
        fun useMyLocation() {
            if (_locating.value || !::areas.isInitialized) return
            _locating.value = true
            _locationRefused.value = false
            viewModelScope.launch {
                if (areas.locate()) {
                    refresh(force = false)
                } else {
                    _locating.value = false
                    _locationRefused.value = true
                }
            }
        }

        /** The system's location question was refused (or was refused for good before). */
        fun locationRefused() {
            _locating.value = false
            _locationRefused.value = true
        }

        /**
         * The claimed address's public Today (the server's view for an open claim), never kept on the phone. Its
         * household calendar and radon stay out (no [homeId]). A refusal (an older server, a closed Home) shows the
         * claim's card instead.
         */
        private suspend fun loadClaimToday(
            claim: OwnershipClaimDto,
            version: Long,
        ) {
            val today = repo.todayStored(claim.homeId, force = true, persist = false)
            if (!current(version)) return
            val data = today.data
            _state.value =
                when {
                    data != null ->
                        TodayTabUiState.Loaded(data, claim = claim, fetchedAt = today.fetchedAt, refreshFailed = today.failure != null)
                    today.failure.refusesStoredCopy -> TodayTabUiState.ClaimInReview(claim)
                    else ->
                        _state.value
                            .takeIf { (it as? TodayTabUiState.Loaded)?.claim?.homeId == claim.homeId }
                            .afterFailedRead(today.failure.sentence("Couldn't load today."))
                }
        }

        private suspend fun current(version: Long): Boolean {
            currentCoroutineContext().ensureActive()
            val allowed = sessionScope.confirmCurrent()
            if (!allowed && version == loadVersion) {
                _state.value = TodayTabUiState.Error("Your session changed. Reopen Today to continue.")
            }
            return active && allowed && version == loadVersion
        }

        private suspend fun loadSavedPlace(
            version: Long,
            force: Boolean,
        ) {
            homeId = null
            val saved = savedPlacesRepository.listStored(force)
            if (!current(version)) return
            val places = saved.data
            if (places == null) {
                val samePlace =
                    _state.value.takeIf {
                        it == TodayTabUiState.NoPlace ||
                            it is TodayTabUiState.ClaimInReview ||
                            (it as? TodayTabUiState.Loaded)?.savedPlace != null ||
                            (it as? TodayTabUiState.Loaded)?.area != null
                    }
                _state.value =
                    if (saved.failure.refusesStoredCopy) {
                        TodayTabUiState.Error(saved.failure.sentence("Couldn't load your place."))
                    } else {
                        samePlace.afterFailedRead(saved.failure.sentence("Couldn't load your place."))
                    }
                return
            }
            val place = places.savedPlaces.firstOrNull()
            if (place == null) {
                loadClaims(version, force)
                return
            }
            val copy = savedPlacesRepository.todayCopy(place.id)
            copy.data?.let {
                _state.value =
                    TodayTabUiState.Loaded(
                        it,
                        savedPlace = place,
                        savedAnchorMatches = shownAnchor(place),
                        fetchedAt = copy.fetchedAt,
                        refreshFailed = copy.failure != null,
                    )
            }
            val result = savedPlacesRepository.todayStored(place.id, force)
            if (!current(version)) return
            val intelligence = result.data
            if (intelligence == null) {
                val samePlace = _state.value.takeIf { (it as? TodayTabUiState.Loaded)?.savedPlace?.id == place.id }
                _state.value =
                    if (result.failure.refusesStoredCopy) {
                        TodayTabUiState.Error(result.failure.sentence("Couldn't load today."))
                    } else {
                        samePlace.afterFailedRead(result.failure.sentence("Couldn't load today."))
                    }
            } else {
                readDayBrief(BriefPlace(savedPlaceId = place.id), force)
                loadSavedToday(version, place, result)
            }
        }

        private suspend fun loadSavedToday(
            version: Long,
            place: SavedPlaceDto,
            copy: Stored<PlaceIntelligence>,
        ) {
            val intelligence = copy.data ?: return
            // The copy is visible before checking the saved-place anchor.
            val shown =
                TodayTabUiState.Loaded(
                    intelligence,
                    savedPlace = place,
                    savedAnchorMatches = shownAnchor(place),
                    fetchedAt = copy.fetchedAt,
                    refreshFailed = copy.failure != null,
                )
            _state.value = shown
            val matches = checkSavedAnchor(place)
            if (!current(version)) return
            _state.value = shown.copy(savedAnchorMatches = matches)
            if (copy.failure == null && ::todayWidget.isInitialized) todayWidget.write(intelligence.todayWidgetSnapshot())
        }

        /** A match already on screen for [place] keeps its chip while the anchor is checked again. */
        private fun shownAnchor(place: SavedPlaceDto): Boolean =
            (_state.value as? TodayTabUiState.Loaded)?.takeIf { it.savedPlace?.id == place.id }?.savedAnchorMatches == true

        private suspend fun checkSavedAnchor(place: SavedPlaceDto): Boolean {
            if (!sessionScope.confirmCurrent()) return false
            val today = hubRepository.todayDetail()
            if (!sessionScope.confirmCurrent()) return false
            val payload = (today as? NetworkResult.Success)?.data ?: return false
            val location = payload.location
            val latitude = location?.latitude
            val longitude = location?.longitude
            return payload.isRenderable && location?.source == "saved_place" && latitude != null && longitude != null &&
                abs(latitude - place.latitude) < SAVED_ANCHOR_TOLERANCE && abs(longitude - place.longitude) < SAVED_ANCHOR_TOLERANCE
        }

        override fun setPickupDay(
            request: app.pantopus.android.data.api.models.place.SetPickupDayRequest,
            offerPrimer: Boolean,
        ) {
            val id = homeId ?: return
            if (_calendarBusy.value) return
            val version = loadVersion
            _calendarBusy.value = true
            viewModelScope.launch {
                if (!pickupCurrent(id, version)) {
                    _calendarBusy.value = false
                    return@launch
                }
                _calendarError.value = null
                val r = repo.setPickupDay(id, request, dispatchGuard = todayDispatchGuard(id, version))
                if (!pickupCurrent(id, version)) {
                    _calendarBusy.value = false
                    return@launch
                }
                when (r) {
                    is NetworkResult.Success -> pickupSaved(r.data.calendar, id, version, offerPrimer)
                    is NetworkResult.Failure -> pickupFailed(r.error, "Couldn't save your pickup day.")
                }
                _calendarBusy.value = false
            }
        }

        private suspend fun pickupSaved(
            calendar: app.pantopus.android.data.api.models.place.PlaceAddressCalendarData,
            id: String,
            version: Long,
            offerPrimer: Boolean,
        ) {
            if (!pickupCurrent(id, version)) return
            if (offerPrimer && !calendar.needsPickupDay) _pickupPrimerHomeId.value = id
            if (!calendar.needsPickupDay) _pickupSaved.tryEmit(Unit)
            refresh()
        }

        override fun clearPickupDay(expectedVersion: String?) {
            val id = homeId ?: return
            if (_calendarBusy.value) return
            val version = loadVersion
            _calendarBusy.value = true
            viewModelScope.launch {
                if (!pickupCurrent(id, version)) {
                    _calendarBusy.value = false
                    return@launch
                }
                _calendarError.value = null
                val r = repo.clearPickupDay(id, expectedVersion, dispatchGuard = todayDispatchGuard(id, version))
                if (!pickupCurrent(id, version)) {
                    _calendarBusy.value = false
                    return@launch
                }
                when (r) {
                    is NetworkResult.Success -> refresh()
                    is NetworkResult.Failure -> pickupFailed(r.error, "Couldn't reset your pickup day.")
                }
                _calendarBusy.value = false
            }
        }

        /**
         * Changed meanwhile (409): nothing was saved. Reload so the card shows the current schedule, with the
         * reason kept on the card. Any other failure keeps the editor as it was.
         */
        private fun pickupFailed(
            error: NetworkError,
            fallback: String,
        ) {
            if ((error as? NetworkError.ClientError)?.code == HTTP_CONFLICT) {
                _calendarError.value = "The pickup schedule changed since you opened it. Review the current schedule and try again."
                refresh()
            } else {
                _calendarError.value = error.displayMessage(fallback)
            }
        }
    }

/** The home Today shows: the person's default Home, as Place lands on it ([MyHomesResponse.defaultHomeId]). */
internal fun primaryHomeId(response: MyHomesResponse): String? = response.defaultHomeId

/** The failure's sentence, or [fallback] when a read failed without one. */
private fun NetworkError?.sentence(fallback: String): String = this?.displayMessage(fallback) ?: fallback

/** After a failed read: content already shown for the same place stays, marked; otherwise the error shows. */
private fun TodayTabUiState?.afterFailedRead(message: String): TodayTabUiState =
    when (this) {
        is TodayTabUiState.Loaded -> copy(refreshFailed = true)
        TodayTabUiState.NoPlace, is TodayTabUiState.ClaimInReview -> this
        else -> TodayTabUiState.Error(message)
    }

sealed interface TodayTabUiState {
    data object Loading : TodayTabUiState

    /** No primary home yet — the tab is a claim prompt. */
    data object NoPlace : TodayTabUiState

    /** No place yet and [claim]'s address can't be read: the tab says it's in review and when Today fills in. */
    data class ClaimInReview(val claim: OwnershipClaimDto) : TodayTabUiState

    /**
     * @property claim a claim in review: [intelligence] is the claimed address's public view, its status on top.
     * @property fetchedAt when this copy arrived (wall clock), for Today's freshness windows.
     * @property refreshFailed the last read failed while this copy stayed on screen.
     * @property area the city kept before an address (TABCARD §4a): [intelligence] is that city's day, never kept as a
     *   saved place's or a Home's copy.
     */
    data class Loaded(
        val intelligence: PlaceIntelligence,
        val calendarHomeId: String? = null,
        val savedPlace: SavedPlaceDto? = null,
        val savedAnchorMatches: Boolean = false,
        val fetchedAt: Long = 0L,
        val refreshFailed: Boolean = false,
        val claim: OwnershipClaimDto? = null,
        val area: TodayArea? = null,
    ) : TodayTabUiState {
        /** Still the day this copy was read on, at the home: Today turns over at the home's midnight. */
        fun isSameDay(now: Long = System.currentTimeMillis()): Boolean {
            // Midnight in the home's time zone (contract §4); the phone's when the reply has none.
            val zone = intelligence.homeZone ?: ZoneId.systemDefault()
            return Instant.ofEpochMilli(fetchedAt).atZone(zone).toLocalDate() == Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        }
    }

    data class Error(val message: String) : TodayTabUiState
}

/** The place this Today shows, as Around you asks about it; null when it shows none. */
val TodayTabUiState.aroundPlace: AroundYouPlace?
    get() {
        val loaded = this as? TodayTabUiState.Loaded ?: return null
        val area = loaded.area
        return when {
            area != null -> AroundYouPlace.Area(area.latitude, area.longitude)
            loaded.savedPlace != null -> AroundYouPlace.Saved(loaded.savedPlace.id)
            loaded.claim != null -> AroundYouPlace.Home(loaded.claim.homeId)
            loaded.calendarHomeId != null -> AroundYouPlace.Home(loaded.calendarHomeId)
            else -> null
        }
    }
