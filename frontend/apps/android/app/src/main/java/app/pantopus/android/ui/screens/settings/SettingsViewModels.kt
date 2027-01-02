@file:Suppress("MagicNumber", "PackageNaming", "TooManyFunctions", "LongMethod")

package app.pantopus.android.ui.screens.settings

import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.BuildConfig
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.core.security.StepUpCoordinator
import app.pantopus.android.data.account.AccountDeletionRepository
import app.pantopus.android.data.account.AccountRepository
import app.pantopus.android.data.analytics.UsageSharing
import app.pantopus.android.data.api.models.settings.PrivacySettingsUpdate
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.SessionEndReason
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.guidance.GuidanceRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.privacy.PrivacyRepository
import app.pantopus.android.data.profile.ProfileRepository
import app.pantopus.android.data.storage.StorageUsage
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.data.support_trains.SupportTrainsRepository
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListBanner
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListGroup
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListRow
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListUiState
import app.pantopus.android.ui.screens.shared.grouped_list.RowControl
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** Sentinel routes the Settings index can ask its host to push. */
enum class SettingsRoute {
    EditProfile,
    Password,
    Verification,

    /** Persistent login — Settings → Security → Devices (trusted devices, sessions, security events). */
    Devices,
    Blocks,
    Notifications,
    Privacy,
    IdentityCenter,
    DataExport,

    /** Privacy → Delete account: the Privacy screen, opened at its Delete part. */
    DeleteAccount,

    /** Privacy → What Pantopus remembers (AI assistant phase 3 contract §5.7). */
    Memory,

    /** Privacy → What Pantopus does for you: standing rules (AI assistant phase 3 contract §18.5). */
    Rules,

    /** "Ways I can help" (Track A 2B): free favors, lending and paid help, all off until the person turns them on. */
    WaysICanHelp,
    PaymentsPayouts,
    Help,
    Legal,
    About,
    DidSignOut,

    /**
     * P1.1 — admin-only Review-claims queue. Only surfaced on the
     * Settings index when `auth.state.value.user.isAdmin == true`.
     */
    ReviewClaims,

    /** This phone → Storage & data (Instant Screens contract §7). */
    StorageData,
}

// MARK: - Index

@HiltViewModel
class SettingsIndexViewModel
    @Inject
    constructor(
        private val auth: AuthRepository,
        private val privacy: PrivacyRepository,
        private val profile: ProfileRepository,
        private val storage: StorageUsage,
        // "Pulse, reinvented" (CONTRACT 7d): the person's own Pantopus AI row, only while the switch is on for them.
        private val pantopusAi: SettingsPantopusAi? = null,
        // "What do you need?" (Track A 2B): the "Ways I can help" row, only while the server has dispatch on for them.
        private val guidance: GuidanceRepository? = null,
    ) : ViewModel() {
        val title: String = "Settings"

        private val _state = MutableStateFlow<GroupedListUiState>(GroupedListUiState.Loading)
        val state: StateFlow<GroupedListUiState> = _state.asStateFlow()
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()
        private var reading = false

        private val _footerCaption = MutableStateFlow<String?>(null)
        val footerCaption: StateFlow<String?> = _footerCaption.asStateFlow()

        private val _navigation = MutableStateFlow<SettingsRoute?>(null)
        val navigation: StateFlow<SettingsRoute?> = _navigation.asStateFlow()

        private var blockCount: Int = 0

        /**
         * Tri-state on purpose. `null` = we could not read the account's
         * real verification state, and an unknown state must never render
         * the success chip — an unverified account seeing "Verified" on
         * its own Settings row is a trust bug, so `null` falls back to a
         * plain chevron.
         */
        private var verified: Boolean? = null

        /**
         * Raw `User.profile_visibility` (`public | registered | private`).
         * `null` when unread — the row then ships without a subtext rather
         * than asserting a preference the user may not hold.
         */
        private var profileVisibility: String? = null
        private var stripeConnected: Boolean? = null
        private var isAdmin: Boolean = false

        /** What Pantopus keeps on this phone (Storage & data); null until measured. */
        private var storageBytes: Long? = null

        /** "Pulse, reinvented": the person's Pantopus AI choice, read only while the switch is on (null: no row). */
        private var pantopusAiOn: Boolean? = null

        /**
         * Entry and every Back from a sub-screen (Instant Screens): the index stays on screen, and a first entry shows
         * the stored profile at once. The block count is read again quietly (an unblock shows on return); the
         * profile only once the store says it is out of date.
         */
        fun load() = read(force = false)

        fun refresh() = read(force = true)

        private fun read(force: Boolean) {
            if (reading) return
            reading = true
            _refreshing.value = force && _state.value is GroupedListUiState.Loaded
            val state = auth.state.value
            if (state is AuthRepository.State.SignedIn) {
                // The session `UserDto` carries no verification flag, so the
                // chip is fetched below rather than guessed from the email.
                _footerCaption.value = "${state.user.email} · ID ${state.user.id.take(8)}"
                isAdmin = state.user.isAdmin
            }
            val shown = _state.value is GroupedListUiState.Loaded
            if (!shown) showStoredProfile()
            // Measured on every entry and return: Clear cache, or browsing, changes it.
            viewModelScope.launch {
                storageBytes = storage.measure().total
                if (_state.value is GroupedListUiState.Loaded) rebuild()
            }
            viewModelScope.launch {
                pantopusAiOn = pantopusAi?.read()
                if (_state.value is GroupedListUiState.Loaded) rebuild()
            }
            viewModelScope.launch {
                try {
                    when (val blocks = privacy.blocks()) {
                        is NetworkResult.Success -> blockCount = blocks.data.blocks.size
                        else -> Unit
                    }
                    // Real verification state — `GET /api/users/profile` →
                    // `user.verified` (`backend/routes/users.js:1962`). Same
                    // field the Verification Center sub-screen reports; a failed
                    // first read stays `null` (unknown), a failed re-read keeps it.
                    val user = profile.ownProfileStored(force).data?.user
                    if (user != null) {
                        verified = user.verified
                        profileVisibility = user.profileVisibility
                    } else if (!shown) {
                        verified = null
                        profileVisibility = null
                    }
                    rebuild()
                } finally {
                    reading = false
                    _refreshing.value = false
                }
            }
        }

        /** The stored profile's rows before any request; the skeleton only without one. */
        private fun showStoredProfile() {
            val user = profile.ownProfileCopy()?.user
            if (user == null) {
                _state.value = GroupedListUiState.Loading
                return
            }
            verified = user.verified
            profileVisibility = user.profileVisibility
            rebuild()
        }

        fun consumeNavigation() {
            _navigation.value = null
        }

        // One destination per row: a long `when` of plain cases, not complex logic.
        @Suppress("CyclomaticComplexMethod")
        fun onRow(rowId: String) {
            when (rowId) {
                "editProfile" -> _navigation.value = SettingsRoute.EditProfile
                "password" -> _navigation.value = SettingsRoute.Password
                "verification" -> _navigation.value = SettingsRoute.Verification
                "devices" -> _navigation.value = SettingsRoute.Devices
                "blocks" -> _navigation.value = SettingsRoute.Blocks
                "visibility" -> _navigation.value = SettingsRoute.IdentityCenter
                "notificationPreferences" -> _navigation.value = SettingsRoute.Notifications
                "export" -> _navigation.value = SettingsRoute.DataExport
                ROW_DELETE_ACCOUNT -> _navigation.value = SettingsRoute.DeleteAccount
                "memory" -> _navigation.value = SettingsRoute.Memory
                "rules" -> _navigation.value = SettingsRoute.Rules
                "waysICanHelp" -> _navigation.value = SettingsRoute.WaysICanHelp
                "paymentsPayouts" -> _navigation.value = SettingsRoute.PaymentsPayouts
                "help" -> _navigation.value = SettingsRoute.Help
                "legal" -> _navigation.value = SettingsRoute.Legal
                "about" -> _navigation.value = SettingsRoute.About
                "reviewClaims" -> _navigation.value = SettingsRoute.ReviewClaims
                "storageData" -> _navigation.value = SettingsRoute.StorageData
                "signOut" -> {
                    viewModelScope.launch {
                        auth.signOut()
                        _navigation.value = SettingsRoute.DidSignOut
                    }
                }
            }
        }

        /** "Pulse, reinvented": the Pantopus AI row's switch (shown at once, saved, put back when the server says no). */
        fun onToggle(
            rowId: String,
            isOn: Boolean,
        ) {
            pantopusAi?.toggle(viewModelScope, rowId, isOn) {
                pantopusAiOn = it
                rebuild()
            }
        }

        private fun rebuild() {
            val verificationChip: RowControl =
                when (verified) {
                    true -> RowControl.ChipStatus("Verified", RowControl.ChipTone.Success, includesChevron = true)
                    false -> RowControl.ChipStatus("Unverified", RowControl.ChipTone.Warning, includesChevron = true)
                    null -> RowControl.Chevron
                }
            val stripeChip: RowControl =
                if (stripeConnected == true) {
                    RowControl.ChipStatus("Stripe connected", RowControl.ChipTone.Success, includesChevron = true)
                } else {
                    RowControl.Chevron
                }
            val versionString = "Version ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
            val groups =
                buildList {
                    add(
                        GroupedListGroup(
                            id = "account",
                            overline = "Account",
                            rows =
                                listOf(
                                    GroupedListRow(id = "editProfile", label = "Edit profile", control = RowControl.Chevron),
                                    GroupedListRow(id = "password", label = "Password", control = RowControl.Chevron),
                                    GroupedListRow(id = "verification", label = "Verification", control = verificationChip),
                                ),
                        ),
                    )
                    // Persistent login — Settings → Security → Devices (design §7.6/§7.7).
                    add(
                        GroupedListGroup(
                            id = "security",
                            overline = "Security",
                            rows =
                                listOf(
                                    GroupedListRow(
                                        id = "devices",
                                        label = "Devices & sessions",
                                        subtext = "Trusted devices, sign out everywhere, security activity",
                                        control = RowControl.Chevron,
                                        testTag = "settings.devices.row",
                                    ),
                                ),
                        ),
                    )
                    add(
                        GroupedListGroup(
                            id = "privacy",
                            overline = "Privacy",
                            rows =
                                listOf(
                                    GroupedListRow(
                                        id = "blocks",
                                        label = "Blocked users",
                                        subtext =
                                            if (blockCount > 0) {
                                                "$blockCount ${if (blockCount == 1) "person" else "people"}"
                                            } else {
                                                null
                                            },
                                        control = RowControl.Chevron,
                                    ),
                                    GroupedListRow(
                                        id = "visibility",
                                        label = "Visibility preferences",
                                        subtext = visibilitySubtext(profileVisibility),
                                        control = RowControl.Chevron,
                                    ),
                                    GroupedListRow(id = "export", label = "Data export", control = RowControl.Chevron),
                                    // What the person asked the assistant to remember, which only they see (phase 3 §5.7).
                                    GroupedListRow(
                                        id = "memory",
                                        label = "What Pantopus remembers",
                                        control = RowControl.Chevron,
                                        testTag = "settings.memory",
                                    ),
                                    // The standing rules the person turned on (phase 3 §18.5).
                                    GroupedListRow(
                                        id = "rules",
                                        label = "What Pantopus does for you",
                                        control = RowControl.Chevron,
                                        testTag = "settings.rules",
                                    ),
                                ) + pantopusAi?.rows(pantopusAiOn).orEmpty() +
                                    // Where the stores and Help say it is: ☰ → Settings → Delete account.
                                    GroupedListRow(
                                        id = ROW_DELETE_ACCOUNT,
                                        label = "Delete account",
                                        control = RowControl.Chevron,
                                        testTag = "settings.deleteAccount",
                                    ),
                        ),
                    )
                    // Track A 2B: helping others privately, while the server has dispatch on for this person.
                    if (guidance?.state?.value?.dispatch == true) {
                        add(
                            GroupedListGroup(
                                id = "helping",
                                overline = "Helping",
                                rows =
                                    listOf(
                                        GroupedListRow(
                                            id = "waysICanHelp",
                                            label = "Ways I can help",
                                            subtext = "Favors, lending and paid help. Off unless you turn them on.",
                                            control = RowControl.Chevron,
                                            testTag = "settings.waysICanHelp",
                                        ),
                                    ),
                            ),
                        )
                    }
                    add(
                        GroupedListGroup(
                            id = "notifications",
                            overline = "Notifications",
                            rows =
                                listOf(
                                    GroupedListRow(
                                        id = "notificationPreferences",
                                        label = "Notification preferences",
                                        subtext = "Push, email, SMS",
                                        control = RowControl.Chevron,
                                    ),
                                ),
                        ),
                    )
                    add(thisPhoneGroup())
                    add(
                        GroupedListGroup(
                            id = "payments",
                            overline = "Payments",
                            rows = listOf(GroupedListRow(id = "paymentsPayouts", label = "Payments & payouts", control = stripeChip)),
                        ),
                    )
                    add(
                        // A14.3 — the design JSX titles the Help/Legal/About
                        // group "About" (the `id` stays "support" so routing +
                        // tests are unaffected).
                        GroupedListGroup(
                            id = "support",
                            overline = "About",
                            rows =
                                listOf(
                                    GroupedListRow(id = "help", label = "Help", control = RowControl.Chevron),
                                    GroupedListRow(id = "legal", label = "Legal", control = RowControl.Chevron),
                                    GroupedListRow(
                                        id = "about",
                                        label = "About Pantopus",
                                        subtext = versionString,
                                        control = RowControl.Chevron,
                                    ),
                                ),
                        ),
                    )
                    // P1.1 — admin-only Review-claims entry point. Sits
                    // after the Support group and before the Session
                    // group so the destructive Log-out row stays last.
                    if (isAdmin) {
                        add(
                            GroupedListGroup(
                                id = "admin",
                                overline = "Admin",
                                rows =
                                    listOf(
                                        GroupedListRow(
                                            id = "reviewClaims",
                                            label = "Review claims",
                                            subtext = "Home-ownership claim queue",
                                            control = RowControl.Chevron,
                                        ),
                                    ),
                            ),
                        )
                    }
                    add(
                        GroupedListGroup(
                            id = "session",
                            overline = null,
                            rows =
                                listOf(
                                    GroupedListRow(
                                        id = "signOut",
                                        label = "Sign out",
                                        control = RowControl.Chevron,
                                        destructive = true,
                                    ),
                                ),
                        ),
                    )
                }
            _state.value = GroupedListUiState.Loaded(groups = groups)
        }

        /** Storage & data (Instant Screens contract §7), after Notifications; the size on the row once measured. */
        private fun thisPhoneGroup(): GroupedListGroup {
            val size: RowControl =
                storageBytes?.let { RowControl.ChipStatus(StorageUsage.format(it), RowControl.ChipTone.Neutral, includesChevron = true) }
                    ?: RowControl.Chevron
            return GroupedListGroup(
                id = "thisPhone",
                overline = "This phone",
                rows =
                    listOf(
                        GroupedListRow(id = "storageData", label = "Storage & data", subtext = "Photos and saved pages", control = size),
                    ),
            )
        }

        companion object {
            /**
             * Human label for `User.profile_visibility`. Unknown / unread
             * values return `null` so the row omits the subtext rather than
             * claiming a setting the account may not have.
             */
            fun visibilitySubtext(raw: String?): String? =
                when (raw?.lowercase()) {
                    "public" -> "Anyone"
                    "registered" -> "Signed-in people"
                    "private" -> "Only you"
                    else -> null
                }
        }
    }

// MARK: - Privacy

/**
 * P7.6 / A14.7 — Privacy preferences: biometric security, search
 * privacy, a "Your data" card of leading-icon action rows and a detached
 * destructive Delete row. A dark `StealthBanner` rides above the first
 * card in the stealth frame.
 *
 * Backend-backed controls (T1 parity):
 *  · "Find me in search" radios + "Find me by real name" toggle read
 *    `GET /api/privacy/settings` and optimistically PATCH the same route,
 *    rolling back and toasting on failure — RN
 *    `src/app/settings/privacy.tsx:151-191`.
 *  · "Delete account" opens the confirm sheet, gates on a
 *    device-credential re-auth, then `DELETE /api/users/account` and a
 *    full sign-out — RN `src/app/settings.tsx:103-119`.
 *
 * The design's other cards (Profile visibility · Address on profile ·
 * Map location fuzz · Activity) have no column in `UserPrivacySettings`
 * — their four-way vocabularies don't map onto the three-way
 * `profile_default_visibility` enum — so they are not shown: controls
 * that look saved but reset, beside sample addresses and a made-up "Last
 * updated" date, misled people (UX inventory S3-29). Profile visibility
 * stays editable in Edit profile. Bring the cards back only with real
 * backend fields. Copy is the parity contract, mirrored on iOS.
 */
@HiltViewModel
class PrivacySettingsViewModel
    @Inject
    constructor(
        private val appLock: AppLockManager,
        private val authRepository: AuthRepository,
        private val privacy: PrivacyRepository,
        private val accountDeletion: AccountDeletionRepository,
        private val stepUp: StepUpCoordinator,
        private val account: AccountRepository,
        private val supportTrains: SupportTrainsRepository,
        private val businessMoney: BusinessMoneyRepository,
    ) : ViewModel() {
        enum class Variant { Populated, Stealth }

        val title: String = "Privacy"

        private var isStealth: Boolean = false

        /** "Businesses that know me" shows once the server answers its list; it says 404 while the switch is off. */
        private var showsBusinessesThatKnowMe: Boolean = false

        // Search privacy (persisted) — `UserPrivacySettings`.
        private var searchVisibility: String = "everyone"
        private var findableByName: Boolean = false

        /** "Share how I use Pantopus". Null until read, and from an older server: the row isn't shown then. */
        private var usageAnalytics: Boolean? = null

        /** `GET /api/privacy/settings` failed on the last load. RN keeps the
         *  screen up and swaps the helper line rather than blanking it. */
        private var searchPrivacyLoadFailed: Boolean = false

        /** A PATCH is in flight — the radios/toggle ignore taps meanwhile,
         *  matching RN's `privacySaving` guard. */
        private var searchPrivacySaving: Boolean = false
        private var isChangingAppLock: Boolean = false

        private val _state = MutableStateFlow<GroupedListUiState>(GroupedListUiState.Loading)
        val state: StateFlow<GroupedListUiState> = _state.asStateFlow()

        private val _banner = MutableStateFlow<GroupedListBanner?>(null)
        val banner: StateFlow<GroupedListBanner?> = _banner.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        private val _deleteSheetVisible = MutableStateFlow(false)
        val deleteSheetVisible: StateFlow<Boolean> = _deleteSheetVisible.asStateFlow()

        private val _deletingAccount = MutableStateFlow(false)
        val deletingAccount: StateFlow<Boolean> = _deletingAccount.asStateFlow()

        private val _deleteAccountError = MutableStateFlow<String?>(null)
        val deleteAccountError: StateFlow<String?> = _deleteAccountError.asStateFlow()

        /** The server refused because there is money in the wallet: the sheet offers the way there. */
        private val _deletionWaitsForWallet = MutableStateFlow(false)
        val deletionWaitsForWallet: StateFlow<Boolean> = _deletionWaitsForWallet.asStateFlow()

        // Live Support Trains the person is the primary organizer of. The delete sheet
        // says what happens to them (support train organizer migration 20260930134000).
        private val _organizedLiveTrainCount = MutableStateFlow(0)
        val organizedLiveTrainCount: StateFlow<Int> = _organizedLiveTrainCount.asStateFlow()

        /** What ends with the account today, in the server's sentences (paid memberships). */
        private val _leavingNotices = MutableStateFlow<List<String>>(emptyList())
        val leavingNotices: StateFlow<List<String>> = _leavingNotices.asStateFlow()

        /** Emitted once the account is gone and the session is cleared, so
         *  the host can pop back to the auth root. */
        private val _accountDeleted = MutableStateFlow(false)
        val accountDeleted: StateFlow<Boolean> = _accountDeleted.asStateFlow()

        private var searchPrivacyLoading = false
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()

        fun load() = readPrivacy(force = false)

        fun refresh() = readPrivacy(force = true)

        private fun readPrivacy(force: Boolean) {
            if (searchPrivacyLoading || searchPrivacySaving) return
            searchPrivacyLoading = true
            _refreshing.value = force && _state.value is GroupedListUiState.Loaded
            configureAppLockForSignedInUser()
            appLock.refreshCapability()
            privacy.settingsCopy()?.let { copy ->
                searchVisibility = copy.settings.searchVisibility ?: "everyone"
                findableByName = copy.settings.findableByName ?: false
                usageAnalytics = copy.settings.usageAnalytics
                searchPrivacyLoadFailed = false
                rebuild()
            }
            viewModelScope.launch {
                try {
                    val result = privacy.settings(force)
                    val copy = privacy.settingsSnapshot()
                    _refreshNotice.value = RefreshNotice(copy.fetchedAt, ::refresh).takeIf { copy.showsRefreshFailure(StoreKind.YOU) }
                    when (result) {
                        is NetworkResult.Success ->
                            if (!searchPrivacySaving) {
                                searchVisibility = result.data.settings.searchVisibility ?: "everyone"
                                findableByName = result.data.settings.findableByName ?: false
                                usageAnalytics = result.data.settings.usageAnalytics
                                tellUsageSharing()
                                searchPrivacyLoadFailed = false
                            }
                        is NetworkResult.Failure -> {
                            searchPrivacyLoadFailed = true
                            if (result.error.refusesStoredCopy) {
                                _state.value = GroupedListUiState.Error(result.error.displayMessage("Search privacy is unavailable."))
                                return@launch
                            }
                        }
                    }
                    rebuild()
                } finally {
                    searchPrivacyLoading = false
                    _refreshing.value = false
                }
            }
            viewModelScope.launch {
                // Hidden only while the server says the list is off (404); a failed read still offers the row.
                val result = businessMoney.businessesThatKnowMe()
                val shows = !(result is NetworkResult.Failure && result.error == NetworkError.NotFound)
                if (shows != showsBusinessesThatKnowMe) {
                    showsBusinessesThatKnowMe = shows
                    if (_state.value is GroupedListUiState.Loaded) rebuild()
                }
            }
        }

        /** Test / preview seam: boot straight into a variant frame. */
        fun setVariant(variant: Variant) {
            isStealth = variant == Variant.Stealth
            rebuild()
        }

        fun onRadio(rowId: String) {
            if (rowId.startsWith(SEARCH_VISIBILITY_PREFIX)) {
                setSearchVisibility(rowId.removePrefix(SEARCH_VISIBILITY_PREFIX))
            }
        }

        fun onToggle(
            rowId: String,
            isOn: Boolean,
            hostActivity: FragmentActivity? = null,
        ) {
            if (rowId == ROW_FINDABLE_BY_NAME) {
                setFindableByName(isOn)
                return
            }
            if (rowId == ROW_USAGE_ANALYTICS) {
                setUsageAnalytics(isOn)
                return
            }
            if (rowId == "appLockToggle") {
                viewModelScope.launch {
                    val activity = hostActivity
                    if (activity == null) {
                        rebuild()
                        return@launch
                    }
                    configureAppLockForSignedInUser()
                    // The switch shows what's true while the prompt is up, and after a cancel.
                    isChangingAppLock = true
                    rebuild()
                    val changed = appLock.setEnabled(isOn, activity)
                    isChangingAppLock = false
                    if (changed) {
                        _toast.value =
                            ToastMessage(
                                text =
                                    if (isOn) {
                                        "Pantopus will lock when you leave."
                                    } else {
                                        "Pantopus won't lock when you leave."
                                    },
                                kind = ToastKind.Success,
                            )
                    } else if (isOn) {
                        _toast.value =
                            ToastMessage(
                                text = "App lock setup was cancelled.",
                                kind = ToastKind.Neutral,
                            )
                    }
                    rebuild()
                }
            }
        }

        fun onTapRow(rowId: String) {
            // "appLockOpenSettings", "downloadData" and "whatWeCollect" are
            // handled in the screen (they need Context or navigation).
            if (rowId == ROW_DELETE_ACCOUNT) {
                _deleteAccountError.value = null
                _deletionWaitsForWallet.value = false
                _deleteSheetVisible.value = true
                loadOrganizedLiveTrainCount()
                _leavingNotices.value = emptyList()
                loadLeavingNotices()
            }
            if (rowId == ROW_SEARCH_PRIVACY_RETRY) refresh()
        }

        fun consumeToast() {
            _toast.value = null
        }

        // ---- Search privacy mutations (optimistic + rollback) ----

        /**
         * Optimistic `PATCH /api/privacy/settings { search_visibility }`.
         * Mirrors RN `handleSearchVisibilityChange` — flip locally, adopt
         * the server's echoed value on success, restore the previous value
         * and toast on failure.
         */
        private fun setSearchVisibility(next: String) {
            if (next == searchVisibility || searchPrivacySaving || searchPrivacyLoadFailed) {
                rebuild()
                return
            }
            val previous = searchVisibility
            searchVisibility = next
            searchPrivacySaving = true
            rebuild()
            viewModelScope.launch {
                when (val result = privacy.updateSettings(PrivacySettingsUpdate(searchVisibility = next))) {
                    is NetworkResult.Success -> {
                        searchVisibility = result.data.settings.searchVisibility ?: next
                        _toast.value = ToastMessage("Search privacy updated.", ToastKind.Success)
                    }
                    is NetworkResult.Failure -> {
                        searchVisibility = previous
                        _toast.value =
                            ToastMessage(
                                result.error.message.ifBlank { "Failed to update search privacy." },
                                ToastKind.Error,
                            )
                    }
                }
                searchPrivacySaving = false
                rebuild()
            }
        }

        /**
         * Optimistic `PATCH /api/privacy/settings { findable_by_name }`.
         * Mirrors RN `handleFindableByNameChange`.
         */
        private fun setFindableByName(next: Boolean) {
            if (searchPrivacySaving || searchPrivacyLoadFailed) {
                rebuild()
                return
            }
            val previous = findableByName
            findableByName = next
            searchPrivacySaving = true
            rebuild()
            viewModelScope.launch {
                when (val result = privacy.updateSettings(PrivacySettingsUpdate(findableByName = next))) {
                    is NetworkResult.Success -> {
                        findableByName = result.data.settings.findableByName ?: next
                        _toast.value = ToastMessage("Name search privacy updated.", ToastKind.Success)
                    }
                    is NetworkResult.Failure -> {
                        findableByName = previous
                        _toast.value =
                            ToastMessage(
                                result.error.message.ifBlank { "Failed to update name search privacy." },
                                ToastKind.Error,
                            )
                    }
                }
                searchPrivacySaving = false
                rebuild()
            }
        }

        // ---- Usage sharing (optimistic + rollback) ----

        /**
         * Optimistic `PATCH /api/privacy/settings { usage_analytics }`. Off also unlinks, on the server, what was linked
         * while it was on.
         */
        private fun setUsageAnalytics(next: Boolean) {
            val previous = usageAnalytics
            if (previous == null || searchPrivacySaving) {
                rebuild()
                return
            }
            usageAnalytics = next
            searchPrivacySaving = true
            rebuild()
            viewModelScope.launch {
                when (val result = privacy.updateSettings(PrivacySettingsUpdate(usageAnalytics = next))) {
                    is NetworkResult.Success -> {
                        val saved = result.data.settings.usageAnalytics ?: next
                        usageAnalytics = saved
                        tellUsageSharing()
                        _toast.value =
                            ToastMessage(
                                if (saved) {
                                    "Thank you. This helps us see what to make easier."
                                } else {
                                    "Off. What was linked to your account no longer is."
                                },
                                ToastKind.Success,
                            )
                    }
                    is NetworkResult.Failure -> {
                        usageAnalytics = previous
                        _toast.value =
                            ToastMessage(result.error.message.ifBlank { "Couldn't save that. Try again." }, ToastKind.Error)
                    }
                }
                searchPrivacySaving = false
                rebuild()
            }
        }

        /** What is sent from this phone follows the server's answer at once. */
        private fun tellUsageSharing() {
            val userId = (authRepository.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return
            usageAnalytics?.let { UsageSharing.learned(it, userId) }
        }

        // ---- Account deletion ----

        /**
         * Best effort: a failed read (safeApiCall's NetworkResult) leaves the organizer
         * paragraph out and never blocks the deletion.
         */
        private fun loadOrganizedLiveTrainCount() {
            _organizedLiveTrainCount.value = 0
            viewModelScope.launch {
                val result = supportTrains.mineAll(role = "organizer")
                if (result is NetworkResult.Success) {
                    _organizedLiveTrainCount.value =
                        result.data.supportTrains.count { it.myRole == "organizer" && it.status in LIVE_TRAIN_STATUSES }
                }
            }
        }

        /** Never blocks or delays the deletion. */
        private fun loadLeavingNotices() {
            viewModelScope.launch {
                val result = accountDeletion.leaving()
                _leavingNotices.value = (result as? NetworkResult.Success)?.data?.notices ?: listOf(MEMBERSHIPS_UNREAD)
            }
        }

        fun dismissDeleteSheet() {
            if (_deletingAccount.value) return
            _deleteAccountError.value = null
            _deleteSheetVisible.value = false
        }

        /**
         * The sheet's "Delete My Account" CTA.
         *
         * Order matches RN `settings.tsx:103-119`: re-auth **first**, then
         * `DELETE /api/users/account` (`backend/routes/users.js:3945`), then
         * a full local erase so the host drops back to the auth root. The
         * backend answers 409 when the account still has in-progress gigs
         * or escrowed payments — that message is surfaced verbatim and
         * nothing is deleted.
         *
         * Persistent login (design §7.9, CONTRACT, WORKLOG decision 5): the
         * re-auth is a *step-up* — `X-Step-Up` purpose `delete_account`
         * obtained through [StepUpCoordinator] with the strongest method the
         * account has: the password when it has one, otherwise the
         * biometry-bound device key enrolled in an interactive session. The
         * coordinator owns the Tier-2 gesture (biometric prompt, or
         * `AppLockManager.verifySensitiveAction` before the password sheet).
         * On success every local trace is erased — tokens, remembered
         * accounts, Block Store entry, both Keystore keys.
         */
        fun confirmDeleteAccount(hostActivity: FragmentActivity?) {
            if (_deletingAccount.value) return
            _deleteAccountError.value = null
            _deletionWaitsForWallet.value = false
            viewModelScope.launch {
                _deletingAccount.value = true
                val stepUpToken = obtainDeletionStepUp(hostActivity)
                if (stepUpToken == null) {
                    _deletingAccount.value = false
                    return@launch
                }
                // The server ends the session before it answers, and this screen may be gone by then. What the answer asks for
                // here, forgetting the account and its keys, happens all the same.
                withContext(NonCancellable) { deleteAccount(stepUpToken) }
            }
        }

        private suspend fun deleteAccount(stepUpToken: String) {
            val deletedUserId = (authRepository.state.value as? AuthRepository.State.SignedIn)?.user?.id
            val generation = authRepository.beginAccountDeletion()
            try {
                val result = accountDeletion.deleteAccount(stepUpToken)
                if (authRepository.hasReplacementSession(generation)) return
                // The server ends the account's sessions once the account is gone. When no
                // success comes back (timeout, dropped connection, a 401), a rejected
                // refresh makes that likely, but it isn't the server's word for it.
                val signedOutByDeletion =
                    when (result) {
                        is NetworkResult.Success -> false
                        is NetworkResult.Failure -> {
                            val mayBeGone = result.error.isWithoutAnswer() || result.error == NetworkError.Unauthorized
                            mayBeGone && authRepository.refreshTokens() is AuthRepository.RefreshOutcome.AuthRejected
                        }
                    }
                if (authRepository.hasReplacementSession(generation)) return
                if (result is NetworkResult.Success) {
                    _deletingAccount.value = false
                    _deleteSheetVisible.value = false
                    authRepository.eraseAllLocalState()
                    appLock.clearTransientState()
                    _accountDeleted.value = true
                } else if (signedOutByDeletion) {
                    // Forget the account on this device; the login banner says
                    // the deletion is unconfirmed rather than failed or done.
                    _deletingAccount.value = false
                    _deleteSheetVisible.value = false
                    // Forgotten before the sign-in screen opens and fills in its address.
                    deletedUserId?.let { authRepository.removeRememberedAccount(it) }
                    authRepository.signOut(SessionEndReason(SessionEndReason.ACCOUNT_DELETION_UNCONFIRMED, isSecurity = false))
                    appLock.clearTransientState()
                } else if (result is NetworkResult.Failure) {
                    _deletingAccount.value = false
                    _deletionWaitsForWallet.value = result.error.serverCode == "WALLET_NOT_EMPTY"
                    _deleteAccountError.value =
                        result.error.deletionRefusal().ifBlank {
                            "Failed to delete account. Please try again."
                        }
                    // A try that stopped can have ended some of the memberships already.
                    loadLeavingNotices()
                }
            } finally {
                authRepository.endAccountDeletion(generation)
                _deletingAccount.value = false
            }
        }

        /**
         * The `delete_account` step-up token, or `null` when the DELETE must
         * not proceed. Sets [deleteAccountError] itself for the "couldn't
         * verify" outcomes; a plain cancel is silent, exactly like RN's
         * guard.
         */
        private suspend fun obtainDeletionStepUp(hostActivity: FragmentActivity?): String? {
            if (hostActivity == null) {
                _deleteAccountError.value = StepUpCoordinator.NO_ACTIVITY_MESSAGE
                return null
            }
            // Strongest-method rule: an account with a password must present
            // it (the server enforces the same); OAuth-only accounts use the
            // biometric device key. Unknown (auth-methods fetch failed) →
            // let the coordinator try the strongest and the server steer.
            val hasPassword = (account.authMethods() as? NetworkResult.Success)?.data?.hasPassword
            val methods =
                when (hasPassword) {
                    true -> listOf(StepUpCoordinator.METHOD_PASSWORD)
                    false -> listOf(StepUpCoordinator.METHOD_DEVICE_KEY)
                    null -> null
                }
            val outcome =
                stepUp.obtainToken(
                    purpose = StepUpCoordinator.PURPOSE_DELETE_ACCOUNT,
                    methods = methods,
                    activity = hostActivity,
                    reason = "Approve account deletion",
                )
            return when (outcome) {
                is StepUpCoordinator.Outcome.Token -> outcome.stepUpToken
                StepUpCoordinator.Outcome.Cancelled -> null
                is StepUpCoordinator.Outcome.Failed -> {
                    _deleteAccountError.value =
                        if (hasPassword == false && outcome.message == StepUpCoordinator.NO_METHOD_MESSAGE) {
                            PASSWORDLESS_DELETE_HELP
                        } else {
                            outcome.message
                        }
                    null
                }
            }
        }

        private fun configureAppLockForSignedInUser() {
            val userId =
                (authRepository.state.value as? AuthRepository.State.SignedIn)?.user?.id
            appLock.configure(userId)
        }

        private fun rebuild() {
            _banner.value =
                if (isStealth) {
                    GroupedListBanner(
                        icon = PantopusIcon.EyeOff,
                        title = "Stealth mode is on",
                        subtitle = "Your profile is hidden from search. Existing connections still see you.",
                        style = GroupedListBanner.Style.Stealth,
                    )
                } else {
                    null
                }
            _state.value = GroupedListUiState.Loaded(groups())
        }

        private fun groups(): List<GroupedListGroup> =
            listOfNotNull(
                biometricSecurityGroup(),
                searchPrivacyGroup(),
                usageGroup(),
                dataGroup(),
                deleteGroup(),
            )

        /**
         * The only backend-backed card on this screen —
         * `UserPrivacySettings.search_visibility` + `.findable_by_name`.
         * Radio labels + helper copy are RN's
         * (`settings/privacy.tsx:20-33`, `:476-556`) word for word.
         */
        private fun searchPrivacyGroup(): GroupedListGroup {
            // Keep an explicit recovery action alongside pull-to-refresh after a failed first read.
            val retry =
                GroupedListRow(
                    id = ROW_SEARCH_PRIVACY_RETRY,
                    label = "Try again",
                    control = RowControl.Chevron,
                    testTag = "search-privacy-retry",
                ).takeIf { searchPrivacyLoadFailed }
            return GroupedListGroup(
                id = PrivacyCatalog.SEARCH_PRIVACY,
                overline = "Find me in search",
                helper =
                    if (searchPrivacyLoadFailed) {
                        "Search privacy could not load. Try again before changing this setting."
                    } else {
                        PrivacyCatalog.searchVisibilityHelp[searchVisibility]
                    },
                rows =
                    listOfNotNull(retry) +
                        PrivacyCatalog.searchVisibilityOptions.map { option ->
                            GroupedListRow(
                                id = "$SEARCH_VISIBILITY_PREFIX${option.key}",
                                label = option.label,
                                control = RowControl.Radio(option.key == searchVisibility),
                                testTag = "search-visibility-${option.key}",
                            )
                        } +
                        GroupedListRow(
                            id = ROW_FINDABLE_BY_NAME,
                            label = "Find me by real name",
                            subtext =
                                "Let people search your account first, middle, or last name " +
                                    "when your search visibility allows them.",
                            control = RowControl.Toggle(findableByName),
                            testTag = "findable-by-name-switch",
                        ),
            )
        }

        /** The website's card on Settings → Privacy says the same words (`UsageSharingCard.tsx`), and so does iOS. */
        private fun usageGroup(): GroupedListGroup? =
            usageAnalytics?.let { isOn ->
                GroupedListGroup(
                    id = "usage",
                    overline = "How you use Pantopus",
                    helper =
                        "While it's off we still count how often things are used, without knowing it was you. " +
                            "Error reports are separate.",
                    rows =
                        listOf(
                            GroupedListRow(
                                id = ROW_USAGE_ANALYTICS,
                                label = "Share how I use Pantopus",
                                subtext =
                                    "Links the screens and buttons you use to your account, so we can see what to make easier. " +
                                        "Never what you write, your address or where you are.",
                                control = RowControl.Toggle(isOn),
                                testTag = "usage-analytics-switch",
                            ),
                        ),
                )
            }

        private fun biometricSecurityGroup(): GroupedListGroup {
            val capability = appLock.capability.value
            return GroupedListGroup(
                id = PrivacyCatalog.BIOMETRIC_SECURITY,
                overline = "BIOMETRIC SECURITY",
                rows =
                    listOf(
                        GroupedListRow(
                            id = "appLockToggle",
                            label = "Lock Pantopus when I leave the app",
                            subtext = "Confirm it's you every time you come back. Wallet, Mail, access codes and documents always ask.",
                            control = RowControl.Toggle(appLock.preferenceEnabled.value),
                            testTag = "appLockToggle",
                            toggleEnabled = !isChangingAppLock,
                        ),
                        GroupedListRow(
                            id = "appLockCapabilityStatus",
                            label = "Current Capability",
                            control =
                                RowControl.ChipStatus(
                                    label = capability.statusText,
                                    tone =
                                        if (capability == AppLockManager.Capability.Available) {
                                            RowControl.ChipTone.Success
                                        } else {
                                            RowControl.ChipTone.Warning
                                        },
                                    includesChevron = false,
                                ),
                            testTag = "appLockCapabilityStatus",
                        ),
                        GroupedListRow(
                            id = "appLockOpenSettings",
                            label = "Open Device Settings",
                            control = RowControl.Chevron,
                            testTag = "appLockOpenSettings",
                        ),
                    ),
            )
        }

        private fun dataGroup(): GroupedListGroup =
            GroupedListGroup(
                id = "data",
                overline = "Your data",
                rows =
                    listOf(
                        GroupedListRow(
                            id = "downloadData",
                            label = "Download your data",
                            // Export is by request (the Data export screen emails
                            // the privacy team); there is no automated ZIP yet.
                            subtext = "Request a copy by email",
                            control = RowControl.Chevron,
                            leadingIcon = PantopusIcon.Download,
                        ),
                        GroupedListRow(
                            id = "whatWeCollect",
                            label = "What we collect",
                            subtext = "Full data policy & current categories",
                            control = RowControl.Chevron,
                            leadingIcon = PantopusIcon.FileText,
                        ),
                    ) +
                        listOfNotNull(
                            GroupedListRow(
                                id = ROW_BUSINESSES_THAT_KNOW_ME,
                                label = "Businesses that know me",
                                subtext = "Who keeps a record of you, and hiding from one",
                                control = RowControl.Chevron,
                                leadingIcon = PantopusIcon.Store,
                                testTag = "businessesThatKnowMeRow",
                            ).takeIf { showsBusinessesThatKnowMe },
                        ),
            )

        private fun deleteGroup(): GroupedListGroup =
            GroupedListGroup(
                id = PRIVACY_DELETE_GROUP,
                rows =
                    listOf(
                        GroupedListRow(
                            id = ROW_DELETE_ACCOUNT,
                            label = "Delete account",
                            // The design frame reads "Permanent. 30-day
                            // grace period." — `users.js:3945` has no
                            // grace window, it hard-deletes on the spot,
                            // so the row can't promise one. Mirrored on
                            // iOS; flagged for design review.
                            subtext = "Permanent. This can't be undone.",
                            control = RowControl.Chevron,
                            destructive = true,
                        ),
                    ),
            )
    }

/** `searchVisibility.<everyone|mutuals|nobody>` row-id prefix. */
private const val SEARCH_VISIBILITY_PREFIX = "searchVisibility."

/** Delete account: OAuth-only account without a usable biometric step-up key on this device. */
internal const val PASSWORDLESS_DELETE_HELP =
    "Biometric verification isn't set up on this device. Sign in again with Google or Apple, then try again."
private const val ROW_FINDABLE_BY_NAME = "findableByName"
private const val ROW_USAGE_ANALYTICS = "usageAnalytics"
private const val ROW_DELETE_ACCOUNT = "deleteAccount"

/**
 * Nothing says whether the account is gone: no answer came back, or a fault on the way spoke for the server, whose own
 * "not right now" carries a code.
 */
private fun NetworkError.isWithoutAnswer(): Boolean = this is NetworkError.Transport || (this is NetworkError.Server && serverCode == null)

/**
 * The session still works, or the phone is offline: the account may be gone, or still going. Close to what the login screen
 * says once the session has ended.
 */
private const val DELETION_UNCONFIRMED =
    "We couldn't confirm your account was deleted. Check your connection, wait a moment, then try again."

/** Said when the memberships can't be read: money is involved, so it isn't left out. The website says the same. */
private const val MEMBERSHIPS_UNREAD =
    "We couldn't check whether you have a paid membership. If you do, it ends today, " +
        "and the rest of the time you paid for isn't paid back."

/** The server's own sentence, also where it says with a 503 that it can't be done right now, and which memberships have ended. */
private fun NetworkError.deletionRefusal(): String {
    if (isWithoutAnswer()) return DELETION_UNCONFIRMED
    return NetworkError.ClientError.friendlyClientMessage((this as? NetworkError.Server)?.body) ?: message
}

/** Privacy's last group, Delete account: Settings' own "Delete account" row opens Privacy there. */
internal const val PRIVACY_DELETE_GROUP = "delete"

/** Privacy's "Businesses that know me" row (Wave A, board U1); the screen opens it. */
const val ROW_BUSINESSES_THAT_KNOW_ME = "businessesThatKnowMe"

/** Support Train statuses that count as live for the delete sheet's organizer paragraph. */
private val LIVE_TRAIN_STATUSES: Set<String?> = setOf("published", "active", "paused")
private const val ROW_SEARCH_PRIVACY_RETRY = "searchPrivacyRetry"

/**
 * A14.7 privacy catalog — the search-visibility options and helper copy.
 * Top-level (mirror of the iOS static data) so the view-model stays
 * lean. Copy here is the parity contract with iOS.
 */
internal object PrivacyCatalog {
    const val BIOMETRIC_SECURITY = "biometricSecurity"
    const val SEARCH_PRIVACY = "searchPrivacy"

    data class Option(
        val key: String,
        val label: String,
        val sub: String?,
    )

    /** `search_visibility` enum values + RN's labels
     *  (`settings/privacy.tsx:20-28`). Order is RN's. */
    val searchVisibilityOptions: List<Option> =
        listOf(
            Option("everyone", "Everyone", null),
            Option("mutuals", "Connections", null),
            Option("nobody", "Hidden", null),
        )

    /** Helper line under the card — describes the *selected* option, as
     *  RN does (`SEARCH_VISIBILITY_HELP`, `settings/privacy.tsx:30-33`). */
    val searchVisibilityHelp: Map<String, String> =
        mapOf(
            "everyone" to "Your profile can appear when people search your handle or display name.",
            "mutuals" to "Only connected people can find your profile in search or open its page.",
            "nobody" to "Your profile is hidden from search, and nobody else can open its page, not even your connections.",
        )
}
