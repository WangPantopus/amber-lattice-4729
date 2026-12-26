@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.ai.AiNotice
import app.pantopus.android.data.api.models.hub.NotificationPreferences
import app.pantopus.android.data.api.models.hub.NotificationPreferencesPatch
import app.pantopus.android.data.api.models.hub.QuietHoursPatch
import app.pantopus.android.data.api.models.users.ProfileUpdateRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.hub.NotificationPreferencesRepository
import app.pantopus.android.data.moments.MomentsFeature
import app.pantopus.android.data.moments.fieldcard.MomentFieldCardRepository
import app.pantopus.android.data.plans.PlansFeature
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.profile.ProfileRepository
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListGroup
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListRow
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListUiState
import app.pantopus.android.ui.screens.shared.grouped_list.RowControl
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/**
 * A14.5 — Notification & briefing preferences, backed by
 * `GET/PUT /api/hub/preferences` (routes `backend/routes/hub.js:648`
 * and `:716`), and the account-wide Push switch, backed by
 * `GET/PATCH /api/users/profile` (`backend/routes/users.js:2765` and
 * `:2891`), the route the web saves it on.
 *
 * Cards, projected onto the shared GroupedList archetype and
 * mirrored row-for-row in the iOS `NotificationSettingsViewModel`:
 * Account (the Push switch; off, nothing below reaches a phone, and a
 * helper line under the card says so), Briefings (morning + evening enable toggles, each revealing a
 * send-time chip strip when on), Alert preferences (five switches),
 * Quiet hours (one toggle — the server signals on/off by whether a
 * start time is stored — plus From / Until chip strips), and Briefing
 * location (radio over `primary_home | viewing_location |
 * device_location`).
 *
 * Mutations are optimistic and debounce-saved on a 600 ms timer, so a
 * burst of taps collapses into a single PUT carrying the merged patch
 * (RN debounces the same window at `notification-preferences.tsx:62-75`
 * but drops all but the last key — we merge instead). A failed PUT
 * toasts and re-fetches, which rolls the row back to server truth.
 *
 * Times go over the wire as `HH:mm` strings: Joi rejects anything else
 * (`hub.js:699-709`), so never format them for the display locale.
 */
@HiltViewModel
class NotificationSettingsViewModel
    @Inject
    constructor(
        private val repository: NotificationPreferencesRepository,
        /** Nearby Plans' flags, for the quiet-hours note (none in tests). */
        private val plansFeature: PlansFeature? = null,
        private val plans: PlansRepository? = null,
        /** The account-wide Push switch's route (none in tests, which then have no such row). */
        private val profile: ProfileRepository? = null,
        /** Moments' flag: "Moments from your connections" shows only while it is on (none in tests). */
        private val momentsFeature: MomentsFeature? = null,
        /** Who runs Pantopus AI, told before Suggestions start (none in tests). */
        private val aiNotice: AiNotice? = null,
        /** The person's own Pantopus AI switch, where Suggestions wait for it (none in tests). */
        private val fieldCards: MomentFieldCardRepository? = null,
    ) : ViewModel() {
        val title: String = "Notifications"
        private var canChooseTeams = false

        private val _state = MutableStateFlow<GroupedListUiState>(GroupedListUiState.Loading)
        val state: StateFlow<GroupedListUiState> = _state.asStateFlow()
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /**
         * Which zone the server interprets the briefing times in.
         * Pinned under the last card so `07:30` is never ambiguous.
         */
        private val _footerCaption = MutableStateFlow<String?>(null)
        val footerCaption: StateFlow<String?> = _footerCaption.asStateFlow()

        /** Transient save / load feedback, mirroring RN's toasts. */
        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        /** The quiet "Couldn't refresh. Showing 3:42 PM." line when a read fails on a copy past its max shown age. */
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()

        /** Server truth, mutated optimistically ahead of the debounced PUT. */
        private var preferences: NotificationPreferences? = null
        private var pendingPatch = NotificationPreferencesPatch()
        private var saveJob: Job? = null
        private var saveInFlight = false
        private var saveRevision = 0L

        /**
         * The account-wide Push switch (`MailPreferences.push_notifications`), also mutated optimistically. Null until
         * the server's value is known: the row shows then, and never guesses.
         */
        private var accountPush: Boolean? = null

        /** What Suggestions wait for while they are on: the person's OK, or their Pantopus AI switch. Null: nothing known. */
        private var suggestionsStanding: AiNotice.Standing? = null

        /** What the server last confirmed: where a failed save goes back to. */
        private var confirmedAccountPush: Boolean? = null

        /**
         * The switch's value waiting to save, beside the patch. It goes to its own route, whose failure touches only
         * this row, so it counts its own edits.
         */
        private var pendingAccountPush: Boolean? = null
        private var accountPushEdits = 0L

        /** Opening the screen asks the server for the switch (see [load]); later reads go by the store. */
        private var accountPushAsked = false

        /** Overridable in tests so the debounce never races the assertions. */
        internal var saveDebounceMillis: Long = DEFAULT_SAVE_DEBOUNCE_MS

        /** Screen entry and every return: the store answers from a fresh copy (10 minutes) without a request. */
        fun load() {
            if (preferences == null) _state.value = GroupedListUiState.Loading
            // The web can change the switch while this phone hears nothing, so a fresh copy could show the old value:
            // the first read of a visit always asks the server. This runs again on every store change, which needn't.
            val asksServer = !accountPushAsked
            if (asksServer) showStoredAccountPush()
            accountPushAsked = true
            viewModelScope.launch {
                if (plansFeature?.isOn == true) {
                    val reply = plans?.games()
                    if (reply is NetworkResult.Success) canChooseTeams = reply.data.sports?.canChoose == true
                }
                fetch(force = false)
                fetchAccountPush(force = asksServer)
                readSuggestionsStanding()
            }
        }

        /** Retry: read now. */
        fun refresh() {
            if (_refreshing.value) return
            _refreshing.value = _state.value is GroupedListUiState.Loaded
            viewModelScope.launch {
                try {
                    fetch(force = true)
                    fetchAccountPush(force = true)
                    readSuggestionsStanding()
                } finally {
                    _refreshing.value = false
                }
            }
        }

        fun consumeToast() {
            _toast.value = null
        }

        // MARK: - Row callbacks

        @Suppress("CyclomaticComplexMethod")
        fun onToggle(
            rowId: String,
            isOn: Boolean,
        ) {
            val current = preferences ?: return
            when (rowId) {
                RowId.PUSH_NOTIFICATIONS -> setAccountPush(current, isOn)
                RowId.MORNING_BRIEFING ->
                    applyLocally(
                        current.copy(dailyBriefingEnabled = isOn),
                        NotificationPreferencesPatch(dailyBriefingEnabled = isOn),
                    )
                RowId.EVENING_BRIEFING ->
                    applyLocally(
                        current.copy(eveningBriefingEnabled = isOn),
                        NotificationPreferencesPatch(eveningBriefingEnabled = isOn),
                    )
                RowId.WEATHER_ALERTS ->
                    applyLocally(
                        current.copy(weatherAlertsEnabled = isOn),
                        NotificationPreferencesPatch(weatherAlertsEnabled = isOn),
                    )
                RowId.AQI_ALERTS ->
                    applyLocally(
                        current.copy(aqiAlertsEnabled = isOn),
                        NotificationPreferencesPatch(aqiAlertsEnabled = isOn),
                    )
                RowId.HOME_REMINDERS ->
                    applyLocally(
                        current.copy(homeRemindersEnabled = isOn),
                        NotificationPreferencesPatch(homeRemindersEnabled = isOn),
                    )
                RowId.GIG_UPDATES ->
                    applyLocally(
                        current.copy(gigUpdatesEnabled = isOn),
                        NotificationPreferencesPatch(gigUpdatesEnabled = isOn),
                    )
                RowId.BEACON_PUSH ->
                    applyLocally(
                        current.copy(beaconPushEnabled = isOn),
                        NotificationPreferencesPatch(beaconPushEnabled = isOn),
                    )
                RowId.MAIL_SUMMARY ->
                    applyLocally(
                        current.copy(mailSummaryEnabled = isOn),
                        NotificationPreferencesPatch(mailSummaryEnabled = isOn),
                    )
                RowId.MOMENTS ->
                    applyLocally(
                        current.copy(momentsEnabled = isOn),
                        NotificationPreferencesPatch(momentsEnabled = isOn),
                    )
                RowId.REVIEW_REMINDERS ->
                    applyLocally(
                        current.copy(reviewRemindersEnabled = isOn),
                        NotificationPreferencesPatch(reviewRemindersEnabled = isOn),
                    )
                RowId.QUIET_HOURS -> setQuietHours(current, isOn)
                RowId.SUGGESTIONS ->
                    if (isOn && aiNotice != null) {
                        viewModelScope.launch {
                            if (!aiNotice.allows()) return@launch
                            setSuggestions(true)
                            readSuggestionsStanding()
                        }
                    } else {
                        setSuggestions(isOn)
                    }
                else -> Unit
            }
        }

        /** Pantopus AI writes them: turning them on asks who runs it first, and "Not now" leaves them off. */
        private fun setSuggestions(isOn: Boolean) {
            val current = preferences ?: return
            applyLocally(
                current.copy(suggestionsEnabled = isOn),
                NotificationPreferencesPatch(suggestionsEnabled = isOn),
            )
        }

        private suspend fun readSuggestionsStanding() {
            if (preferences?.suggestionsEnabled != true) return
            suggestionsStanding = aiNotice?.standing() ?: return
            preferences?.let(::publish)
        }

        /** The row under the switch while Suggestions wait: the notice, and Pantopus AI on again where it was off. */
        private suspend fun letSuggestionsStart() {
            if (aiNotice?.allows() != true) return
            val turnedOn = suggestionsStanding != AiNotice.Standing.Off || fieldCards?.setPantopusAi(true) is NetworkResult.Success
            if (!turnedOn) {
                _toast.value = ToastMessage("Couldn’t turn on Pantopus AI. Try again.", ToastKind.Error)
                return
            }
            suggestionsStanding = AiNotice.Standing.Ready
            preferences?.let(::publish)
        }

        /** "Reset 'Fewer like this'": every muted kind of suggestion comes back. */
        fun onTapRow(rowId: String) {
            val current = preferences ?: return
            if (rowId == RowId.SUGGESTIONS_WAIT) {
                viewModelScope.launch { letSuggestionsStart() }
                return
            }
            if (rowId != RowId.SUGGESTIONS_RESET) return
            if (current.activeSuggestionMutes() == 0) {
                _toast.value = ToastMessage("Nothing is muted", ToastKind.Neutral)
                return
            }
            applyLocally(
                current.copy(suggestionsMuted = emptyMap()),
                NotificationPreferencesPatch(clearSuggestionMutes = true),
            )
        }

        fun onSelectChip(
            rowId: String,
            value: String,
        ) {
            val current = preferences ?: return
            when (rowId) {
                RowId.MORNING_TIME ->
                    applyLocally(
                        current.copy(dailyBriefingTimeLocal = value),
                        NotificationPreferencesPatch(dailyBriefingTimeLocal = value),
                    )
                RowId.EVENING_TIME ->
                    applyLocally(
                        current.copy(eveningBriefingTimeLocal = value),
                        NotificationPreferencesPatch(eveningBriefingTimeLocal = value),
                    )
                RowId.QUIET_HOURS_START ->
                    applyLocally(
                        current.copy(quietHoursStartLocal = value),
                        NotificationPreferencesPatch(
                            quietHours = QuietHoursPatch(value, current.quietHoursEndLocal),
                        ),
                    )
                RowId.QUIET_HOURS_END ->
                    applyLocally(
                        current.copy(quietHoursEndLocal = value),
                        NotificationPreferencesPatch(
                            quietHours = QuietHoursPatch(current.quietHoursStartLocal, value),
                        ),
                    )
                else -> Unit
            }
        }

        fun onSelectRadio(rowId: String) {
            val current = preferences ?: return
            val option = LOCATION_OPTIONS.firstOrNull { it.rowId == rowId } ?: return
            applyLocally(
                current.copy(locationMode = option.mode),
                NotificationPreferencesPatch(locationMode = option.mode),
            )
        }

        // MARK: - Networking

        private suspend fun fetch(force: Boolean) {
            val stored = repository.preferencesStored(force)
            if (clearRefusedPreferences(stored.failure)) return
            val data = stored.data
            when {
                // A local change still saving wins over a copy read meanwhile; the save publishes the server's row.
                data != null && (saveInFlight || !pendingPatch.isEmpty) -> Unit
                data != null -> publish(data)
                preferences == null -> _state.value = GroupedListUiState.Error(stored.failure?.message ?: "Couldn't load preferences.")
            }
            // Something is on screen: it stays, and only a copy past its max shown age says so (contract §3).
            _refreshNotice.value = RefreshNotice(stored.fetchedAt, ::refresh).takeIf { stored.showsRefreshFailure(StoreKind.YOU) }
        }

        /**
         * A save failed: the screen goes back to the server's row, read now, unless the person changed something
         * since (that change is sent next, and its reply is published).
         */
        private suspend fun rollBackToServer() {
            val stored = repository.preferencesStored(force = true)
            if (clearRefusedPreferences(stored.failure)) return
            val server = stored.data ?: return
            if (pendingPatch.isEmpty) publish(server)
        }

        private fun clearRefusedPreferences(error: NetworkError?): Boolean {
            val refused = error is NetworkError.Forbidden || error == NetworkError.NotFound || error == NetworkError.Unauthorized
            if (!refused) return false
            preferences = null
            pendingPatch = NotificationPreferencesPatch()
            saveRevision++
            pendingAccountPush = null
            accountPushEdits++
            saveJob?.cancel()
            saveJob = null
            _footerCaption.value = null
            _refreshNotice.value = null
            _state.value = GroupedListUiState.Error(error?.message ?: "Couldn't load preferences.")
            return true
        }

        /** Apply locally, re-project, and (re)arm the debounce timer. */
        private fun applyLocally(
            updated: NotificationPreferences,
            patch: NotificationPreferencesPatch,
        ) {
            publish(updated)
            saveRevision += 1
            pendingPatch = pendingPatch.mergedWith(patch)
            saveJob?.cancel()
            saveJob =
                viewModelScope.launch {
                    delay(saveDebounceMillis)
                    // New taps cancel only the timer, never an active request.
                    saveJob = null
                    flushPendingSave()
                }
        }

        /** Test seam — drain the debounce window immediately. */
        internal suspend fun flushPendingSaveNow() {
            saveJob?.cancel()
            saveJob = null
            flushPendingSave()
        }

        private suspend fun flushPendingSave() {
            if (saveInFlight) return
            saveInFlight = true
            try {
                while (pendingAccountPush != null || !pendingPatch.isEmpty) {
                    pendingAccountPush?.let { saveAccountPush(it) }
                    if (!pendingPatch.isEmpty) savePendingPatch()
                }
            } finally {
                saveInFlight = false
            }
        }

        private suspend fun savePendingPatch() {
            val patch = pendingPatch
            val revision = saveRevision
            pendingPatch = NotificationPreferencesPatch()
            val result = repository.updatePreferences(patch)
            if (revision != saveRevision) return
            when (result) {
                is NetworkResult.Success -> {
                    publish(result.data)
                    _toast.value = ToastMessage("Saved", ToastKind.Success)
                }
                is NetworkResult.Failure -> {
                    _toast.value = ToastMessage("Failed to save", ToastKind.Error)
                    rollBackToServer()
                }
            }
        }

        // MARK: - The account-wide Push switch (the profile route, as on the web)

        private fun showStoredAccountPush() {
            val stored = profile?.ownProfileCopy()?.user?.pushNotifications ?: return
            accountPush = stored
            confirmedAccountPush = stored
        }

        /** The switch's value through the store. Not while a change here waits to save or is saving: its reply is newer. */
        private suspend fun fetchAccountPush(force: Boolean) {
            if (pendingAccountPush == null && !saveInFlight) readAccountPush(force)
        }

        private suspend fun readAccountPush(force: Boolean) {
            val edits = accountPushEdits
            val value = profile?.ownProfileStored(force)?.data?.user?.pushNotifications ?: return
            if (edits != accountPushEdits) return
            accountPush = value
            confirmedAccountPush = value
            preferences?.let(::publish)
        }

        /** Saved at once, not after the screen's debounce: turning it off and going straight back must still count. */
        private fun setAccountPush(
            current: NotificationPreferences,
            isOn: Boolean,
        ) {
            accountPushEdits++
            accountPush = isOn
            pendingAccountPush = isOn
            publish(current)
            // NonCancellable: leaving the screen doesn't undo the choice.
            viewModelScope.launch { withContext(NonCancellable) { flushPendingSave() } }
        }

        /** One save of the switch. A failure rolls back to what the server last confirmed, toasts and re-reads, like the rest. */
        private suspend fun saveAccountPush(isOn: Boolean) {
            val edits = accountPushEdits
            pendingAccountPush = null
            val result = profile?.updateProfile(ProfileUpdateRequest(pushNotifications = isOn)) ?: return
            if (result is NetworkResult.Success) confirmedAccountPush = result.data.user.pushNotifications ?: isOn
            if (edits != accountPushEdits) return
            accountPush = confirmedAccountPush
            preferences?.let(::publish)
            when (result) {
                is NetworkResult.Success -> _toast.value = ToastMessage("Saved", ToastKind.Success)
                is NetworkResult.Failure -> {
                    _toast.value = ToastMessage("Failed to save", ToastKind.Error)
                    readAccountPush(force = true)
                }
            }
        }

        private fun setQuietHours(
            current: NotificationPreferences,
            enabled: Boolean,
        ) {
            if (enabled) {
                applyLocally(
                    current.copy(quietHoursStartLocal = DEFAULT_QUIET_START, quietHoursEndLocal = DEFAULT_QUIET_END),
                    NotificationPreferencesPatch(
                        quietHours = QuietHoursPatch(DEFAULT_QUIET_START, DEFAULT_QUIET_END),
                    ),
                )
            } else {
                applyLocally(
                    current.copy(quietHoursStartLocal = null, quietHoursEndLocal = null),
                    NotificationPreferencesPatch(quietHours = QuietHoursPatch(null, null)),
                )
            }
        }

        private fun publish(next: NotificationPreferences) {
            preferences = next
            _footerCaption.value = next.dailyBriefingTimezone?.takeIf { it.isNotBlank() }?.let { "Briefing times use $it" }
            _state.value = GroupedListUiState.Loaded(groups(next))
        }

        // MARK: - Group projection

        private fun groups(prefs: NotificationPreferences): List<GroupedListGroup> =
            listOfNotNull(
                accountPush?.let(::pushGroup),
                briefingsGroup(prefs),
                suggestionsGroup(prefs, suggestionsStanding),
                GroupedListGroup(
                    id = "plans",
                    overline = "Plans",
                    rows =
                        listOf(
                            GroupedListRow(id = "sportsTeams", label = "Games and teams", control = RowControl.Chevron),
                        ),
                ).takeIf { canChooseTeams },
                alertsGroup(prefs),
                quietHoursGroup(prefs),
                locationGroup(prefs),
            )

        /**
         * The same switch as Profile → Settings on the web. It isn't the phone's own notification permission, which is
         * the banner above (mirrors iOS).
         */
        private fun pushGroup(isOn: Boolean): GroupedListGroup =
            GroupedListGroup(
                id = GroupId.PUSH,
                overline = "Account",
                helper = "Push is off, so nothing below will reach your phone.".takeUnless { isOn },
                rows =
                    listOf(
                        GroupedListRow(
                            id = RowId.PUSH_NOTIFICATIONS,
                            label = "Push notifications",
                            subtext = "Alerts on all your devices",
                            control = RowControl.Toggle(isOn),
                        ),
                    ),
            )

        private fun briefingsGroup(prefs: NotificationPreferences): GroupedListGroup =
            GroupedListGroup(
                id = GroupId.BRIEFINGS,
                overline = "Briefings",
                rows =
                    buildList {
                        add(
                            GroupedListRow(
                                id = RowId.MORNING_BRIEFING,
                                label = "Morning Briefing",
                                subtext = "Current weather plus the most relevant thing for today",
                                control = RowControl.Toggle(prefs.dailyBriefingEnabled),
                            ),
                        )
                        if (prefs.dailyBriefingEnabled) {
                            add(
                                GroupedListRow(
                                    id = RowId.MORNING_TIME,
                                    label = "Briefing Time",
                                    subtext = "Choose when this briefing arrives",
                                    control = RowControl.Chips(MORNING_TIME_OPTIONS, prefs.dailyBriefingTimeLocal, clockTimes = true),
                                ),
                            )
                        }
                        add(
                            GroupedListRow(
                                id = RowId.EVENING_BRIEFING,
                                label = "Evening Briefing",
                                subtext = "Tomorrow's forecast plus one useful thing to handle tonight",
                                control = RowControl.Toggle(prefs.eveningBriefingEnabled),
                            ),
                        )
                        if (prefs.eveningBriefingEnabled) {
                            add(
                                GroupedListRow(
                                    id = RowId.EVENING_TIME,
                                    label = "Briefing Time",
                                    subtext = "Choose when this briefing arrives",
                                    control = RowControl.Chips(EVENING_TIME_OPTIONS, prefs.eveningBriefingTimeLocal, clockTimes = true),
                                ),
                            )
                        }
                    },
            )

        private fun alertsGroup(prefs: NotificationPreferences): GroupedListGroup =
            GroupedListGroup(
                id = GroupId.ALERTS,
                overline = "Alert preferences",
                helper = "A payment that fails or needs you, and decisions about your home, are never turned off here.",
                rows =
                    listOfNotNull(
                        GroupedListRow(
                            id = RowId.WEATHER_ALERTS,
                            label = "Weather Alerts",
                            subtext = "Severe weather and storm warnings",
                            control = RowControl.Toggle(prefs.weatherAlertsEnabled),
                        ),
                        GroupedListRow(
                            id = RowId.AQI_ALERTS,
                            label = "Air Quality Alerts",
                            subtext = "Unhealthy AQI notifications",
                            control = RowControl.Toggle(prefs.aqiAlertsEnabled),
                        ),
                        GroupedListRow(
                            id = RowId.HOME_REMINDERS,
                            label = "Home Reminders",
                            // Launch cut #7 (Household extras): bills and the calendar are hidden.
                            subtext =
                                if (LaunchFeatures.householdExtras) {
                                    "Bills, tasks, and calendar events"
                                } else {
                                    "Household tasks and reminders"
                                },
                            control = RowControl.Toggle(prefs.homeRemindersEnabled),
                        ),
                        GroupedListRow(
                            id = RowId.GIG_UPDATES,
                            label = "Gig Updates",
                            subtext = "Offers, questions, progress and payouts on your gigs",
                            control = RowControl.Toggle(prefs.gigUpdatesEnabled),
                        ),
                        // Reviews of a business (Wave C): only once the server has the switch.
                        prefs.reviewRemindersEnabled?.let { on ->
                            GroupedListRow(
                                id = RowId.REVIEW_REMINDERS,
                                label = "Review reminders",
                                subtext = "A day after you pay or visit a business",
                                control = RowControl.Toggle(on),
                                testTag = "settings.notifications.reviewReminders",
                            )
                        },
                        // Launch cut #1 (Beacon): no Beacon updates to alert about.
                        GroupedListRow(
                            id = RowId.BEACON_PUSH,
                            label = "Beacon Push Notifications",
                            subtext = "Device alerts for Beacon updates. Updates stay in the app when off.",
                            control = RowControl.Toggle(prefs.beaconPushEnabled),
                        ).takeIf { LaunchFeatures.beacon },
                        // Launch cut #10 (Mailbox): no mailbox to digest.
                        GroupedListRow(
                            id = RowId.MAIL_SUMMARY,
                            label = "Mail Summary",
                            subtext = "Daily mailbox digest",
                            control = RowControl.Toggle(prefs.mailSummaryEnabled),
                        ).takeIf { LaunchFeatures.mailbox },
                        // Moments (contract v3): only while Moments is on for this person and the server has the switch.
                        prefs.momentsEnabled?.takeIf { momentsFeature?.on?.value == true }?.let { on ->
                            GroupedListRow(
                                id = RowId.MOMENTS,
                                label = "Moments from your connections",
                                subtext = "When a connection adds a Moment",
                                control = RowControl.Toggle(on),
                                testTag = "settings.notifications.moments",
                            )
                        },
                    ),
            )

        private fun quietHoursGroup(prefs: NotificationPreferences): GroupedListGroup =
            GroupedListGroup(
                id = GroupId.QUIET_HOURS,
                overline = "Quiet hours",
                helper = plansQuietHelper(prefs),
                rows =
                    buildList {
                        add(
                            GroupedListRow(
                                id = RowId.QUIET_HOURS,
                                label = "Quiet Hours",
                                subtext = "Silence briefings during set hours",
                                control = RowControl.Toggle(prefs.quietHoursEnabled),
                            ),
                        )
                        if (prefs.quietHoursEnabled) {
                            add(
                                GroupedListRow(
                                    id = RowId.QUIET_HOURS_START,
                                    label = "From",
                                    control =
                                        RowControl.Chips(
                                            QUIET_START_OPTIONS,
                                            prefs.quietHoursStartLocal ?: DEFAULT_QUIET_START,
                                            clockTimes = true,
                                        ),
                                ),
                            )
                            add(
                                GroupedListRow(
                                    id = RowId.QUIET_HOURS_END,
                                    label = "Until",
                                    control =
                                        RowControl.Chips(
                                            QUIET_END_OPTIONS,
                                            prefs.quietHoursEndLocal ?: DEFAULT_QUIET_END,
                                            clockTimes = true,
                                        ),
                                ),
                            )
                        }
                    },
            )

        /** Plans holds its notifications overnight even with Quiet Hours off (backend planNotifications.js), so say so here. */
        private fun plansQuietHelper(prefs: NotificationPreferences): String? =
            when {
                plansFeature?.flags?.value?.plans != true -> null
                prefs.quietHoursEnabled -> "Plans notifications wait until your quiet hours end."
                else -> "Plans notifications at night wait until 8 AM unless you set quiet hours."
            }

        private fun locationGroup(prefs: NotificationPreferences): GroupedListGroup =
            GroupedListGroup(
                id = GroupId.BRIEFING_LOCATION,
                overline = "Briefing location",
                rows =
                    LOCATION_OPTIONS.map { option ->
                        GroupedListRow(
                            id = option.rowId,
                            label = option.label,
                            control = RowControl.Radio(prefs.locationMode == option.mode),
                        )
                    },
            )

        /** One radio row in the Briefing-location card. */
        data class LocationOption(
            val mode: String,
            val rowId: String,
            val label: String,
        )

        /** Stable card ids — parity contract with iOS `GroupID`. */
        object GroupId {
            const val PUSH = "push"
            const val SUGGESTIONS = "suggestions"
            const val BRIEFINGS = "briefings"
            const val ALERTS = "alerts"
            const val QUIET_HOURS = "quietHours"
            const val BRIEFING_LOCATION = "briefingLocation"
        }

        /** Stable row ids — parity contract with iOS `RowID`. */
        object RowId {
            const val PUSH_NOTIFICATIONS = "push.enabled"
            const val SUGGESTIONS = "suggestions.enabled"
            const val SUGGESTIONS_RESET = "suggestions.resetFewer"
            const val SUGGESTIONS_WAIT = "suggestions.wait"
            const val MORNING_BRIEFING = "briefings.morning"
            const val MORNING_TIME = "briefings.morningTime"
            const val EVENING_BRIEFING = "briefings.evening"
            const val EVENING_TIME = "briefings.eveningTime"
            const val WEATHER_ALERTS = "alerts.weather"
            const val AQI_ALERTS = "alerts.aqi"
            const val HOME_REMINDERS = "alerts.homeReminders"
            const val GIG_UPDATES = "alerts.gigUpdates"
            const val REVIEW_REMINDERS = "alerts.reviewReminders"
            const val BEACON_PUSH = "alerts.beaconPush"
            const val MAIL_SUMMARY = "alerts.mailSummary"
            const val MOMENTS = "alerts.moments"
            const val QUIET_HOURS = "quietHours.enabled"
            const val QUIET_HOURS_START = "quietHours.start"
            const val QUIET_HOURS_END = "quietHours.end"
            const val LOCATION_PRIMARY_HOME = "briefingLocation.primaryHome"
            const val LOCATION_VIEWING = "briefingLocation.viewingLocation"
            const val LOCATION_DEVICE = "briefingLocation.deviceLocation"
        }

        companion object {
            private const val DEFAULT_SAVE_DEBOUNCE_MS = 600L

            /** RN `TIME_OPTIONS` (`notification-preferences.tsx:16-18`). */
            val MORNING_TIME_OPTIONS =
                listOf("06:00", "06:30", "07:00", "07:30", "08:00", "08:30", "09:00", "09:30", "10:00")

            /** RN `EVENING_TIME_OPTIONS` (`notification-preferences.tsx:20-22`). */
            val EVENING_TIME_OPTIONS =
                listOf("17:00", "17:30", "18:00", "18:30", "19:00", "19:30", "20:00", "20:30", "21:00")

            val QUIET_START_OPTIONS = listOf("20:00", "21:00", "22:00", "23:00", "00:00")
            val QUIET_END_OPTIONS = listOf("05:00", "06:00", "07:00", "08:00", "09:00")

            /** RN seeds these when quiet hours are switched on (`…tsx:208`). */
            const val DEFAULT_QUIET_START = "22:00"
            const val DEFAULT_QUIET_END = "07:00"

            /**
             * RN `LOCATION_MODES` (`notification-preferences.tsx:24-28`).
             * The backend also accepts `custom`, which needs lat/lng and
             * has no RN or native editor — a stored `custom` simply
             * leaves all three radios unselected rather than being
             * silently rewritten.
             */
            val LOCATION_OPTIONS =
                listOf(
                    LocationOption(
                        NotificationPreferences.MODE_PRIMARY_HOME,
                        RowId.LOCATION_PRIMARY_HOME,
                        "Primary Home",
                    ),
                    LocationOption(
                        NotificationPreferences.MODE_VIEWING_LOCATION,
                        RowId.LOCATION_VIEWING,
                        "Current Viewing Location",
                    ),
                    LocationOption(
                        NotificationPreferences.MODE_DEVICE_LOCATION,
                        RowId.LOCATION_DEVICE,
                        "Device Location",
                    ),
                )
        }
    }
