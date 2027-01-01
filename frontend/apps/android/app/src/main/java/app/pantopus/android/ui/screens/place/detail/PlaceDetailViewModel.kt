package app.pantopus.android.ui.screens.place.detail

import android.app.KeyguardManager
import android.content.Context
import android.net.Uri
import androidx.compose.runtime.MutableState
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.data.ai.PickupFlyerReader
import app.pantopus.android.data.ai.PickupFlyerReading
import app.pantopus.android.data.api.models.homes.showsCopyBeforeRecheck
import app.pantopus.android.data.api.models.hub.NotificationPreferencesPatch
import app.pantopus.android.data.api.models.place.BlockInviteRecipient
import app.pantopus.android.data.api.models.place.FridgeCardItem
import app.pantopus.android.data.api.models.place.IssueFridgeCardRequest
import app.pantopus.android.data.api.models.place.PickupCollection
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.UnlistedProfile
import app.pantopus.android.data.api.models.place.UnlistedRemovalStatus
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.homes.HomeAdminRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.hub.NotificationPreferencesRepository
import app.pantopus.android.data.place.EmergencyPlanStore
import app.pantopus.android.data.place.PlaceRepository
import app.pantopus.android.data.saved_places.SavedPlacesRepository
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.data.store.Stored
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScope
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScopeFactory
import app.pantopus.android.ui.screens.place.PlaceDetailGroup
import app.pantopus.android.ui.screens.place.refusalOf
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.math.BigDecimal
import java.math.RoundingMode
import java.net.HttpURLConnection.HTTP_CONFLICT
import java.util.UUID
import javax.inject.Inject

const val PLACE_DETAIL_HOME_ID_KEY = "homeId"
const val PLACE_DETAIL_SLUG_KEY = "slug"
const val PLACE_DETAIL_SAVED_ID_KEY = "savedPlaceId"

/**
 * Container VM for a Place group-detail page (W2.3). Fetches the home's
 * PlaceIntelligence (the dashboard's warm cache) and exposes the four
 * states; the screen extracts the page's sections via [PlaceDetailGroup].
 * Mirrors the iOS `PlaceDetailViewModel`.
 */
private const val MAX_SEED_ITEMS = 12

/** Two letters, as the Block Founders route's address validator demands. */
private const val STATE_CODE_LENGTH = 2

// Mirrors the server's clamp (realRentService.normalizeBedrooms).
private const val MAX_BEDROOMS = 10

// A cohesive container for one detail page's several T4 surfaces —
// letters, claims, fridge cards, the mailbox check, the rate watch, the
// rent report, and the block founders panel. The count grows one wave
// at a time; splitting it would fragment a single screen's state.
@Suppress("TooManyFunctions", "LargeClass")
@HiltViewModel
class PlaceDetailViewModel
    @Inject
    constructor(
        private val repo: PlaceRepository,
        private val savedPlaces: SavedPlacesRepository,
        private val adminRepo: HomeAdminRepository,
        private val homesRepo: HomesRepository,
        savedStateHandle: SavedStateHandle,
        sessionScopes: HomeClaimSessionScopeFactory,
        private val preferencesRepository: NotificationPreferencesRepository,
        private val appLock: AppLockManager,
        @ApplicationContext context: Context,
    ) : ViewModel(),
        AddressCalendarActions {
        val savedPlaceId: String? = savedStateHandle[PLACE_DETAIL_SAVED_ID_KEY]

        /** The Home this Place shows (empty for a saved place); the invite form favors addresses near it. */
        val homeId: String = savedStateHandle.get<String>(PLACE_DETAIL_HOME_ID_KEY).orEmpty()
        private val calendarSession = sessionScopes.create(viewModelScope)
        private val keyguard = context.getSystemService(KeyguardManager::class.java)
        override val calendarHomeId: String? get() = homeId.takeIf { savedPlaceId == null && it.isNotBlank() }

        /** The Today tab shows this Home (the person's default one), so "See it in Today" lands on this schedule. */
        val isTodaysHome: Boolean get() = calendarHomeId != null && homesRepo.myHomesCopy()?.defaultHomeId == homeId

        val group: PlaceDetailGroup =
            PlaceDetailGroup.fromSlug(savedStateHandle[PLACE_DETAIL_SLUG_KEY])
                ?: PlaceDetailGroup.TODAY

        private val copy = PlaceDetailCopy(repo, homesRepo, homeId, group, viewModelScope, savedPlaces, savedPlaceId)
        private val _state = copy.state
        val state: StateFlow<PlaceDetailUiState> = _state.asStateFlow()
        val refreshing = copy.refreshing.asStateFlow()
        val reading = copy.reading.asStateFlow()
        val refreshNotice = copy.refreshNotice.asStateFlow()
        private val visible: Boolean get() = copy.visible
        private val pageGeneration: Long get() = copy.generation

        /** What is typed on the page and not sent yet. */
        val drafts = PlaceDetailDrafts()
        override val pickupEdits = KeptDraft<MutableState<List<PickupCollection>>>()

        /** The page's own panels that have asked for their data: coming back to a page that stayed reads them again. */
        private val panels = linkedMapOf<PlacePanel, () -> Unit>()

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
            if (!pickupCurrent()) return null
            val reading = flyerReader.read(photo)
            return reading.takeIf { pickupCurrent() }
        }

        override suspend fun enablePickupReminders(
            homeId: String,
            timezone: String,
        ): String? {
            if (!pickupCurrent() || calendarHomeId != homeId) return "Your session changed. Reopen Today to continue."
            val calendar = loadAddressCalendar()
            if (calendar == null || calendar.needsPickupDay) return "Confirm your pickup schedule before turning on reminders."
            val result =
                preferencesRepository.updatePreferences(
                    NotificationPreferencesPatch(eveningBriefingEnabled = true, dailyBriefingTimezone = timezone),
                    dispatchGuard = pickupDispatchGuard(),
                )
            if (!pickupCurrent() || calendarHomeId != homeId) return "Your session changed. Reopen Today to continue."
            return when (result) {
                is NetworkResult.Success -> if (result.data.eveningBriefingEnabled) null else "Couldn't enable pickup reminders. Try again."
                is NetworkResult.Failure -> result.error.displayMessage("Couldn't enable pickup reminders.")
            }
        }

        private suspend fun pickupCurrent(): Boolean =
            calendarSession.confirmCurrent() && !appLock.isLocked.value && keyguard?.isDeviceLocked == false

        private fun pickupDispatchGuard(): AuthenticatedDispatchGuard = pickupGuard(viewModelScope, calendarSession, appLock, keyguard)

        // ─── Address calendar (Wedge v2 D6) ────────────────────
        private val _calendarBusy = MutableStateFlow(false)
        override val calendarBusy: StateFlow<Boolean> = _calendarBusy.asStateFlow()
        private val _calendarError = MutableStateFlow<String?>(null)
        override val calendarError: StateFlow<String?> = _calendarError.asStateFlow()

        override suspend fun loadAddressCalendar(): app.pantopus.android.data.api.models.place.PlaceAddressCalendarData? {
            if (!calendarSession.confirmCurrent()) return null
            val result = repo.addressCalendar(homeId)
            if (!calendarSession.confirmCurrent()) return null
            return (result as? NetworkResult.Success)?.data?.calendar
        }

        /** `weekday` is MO TU WE TH FR SA SU; the section refreshes on success. */
        override fun setPickupDay(
            request: app.pantopus.android.data.api.models.place.SetPickupDayRequest,
            offerPrimer: Boolean,
        ) {
            if (_calendarBusy.value) return
            _calendarBusy.value = true
            viewModelScope.launch {
                if (!pickupCurrent()) {
                    _calendarBusy.value = false
                    return@launch
                }
                _calendarError.value = null
                val r = repo.setPickupDay(homeId, request, dispatchGuard = pickupDispatchGuard())
                if (!pickupCurrent()) {
                    _calendarBusy.value = false
                    return@launch
                }
                when (r) {
                    is NetworkResult.Success -> pickupSaved(r.data.calendar, offerPrimer)
                    is NetworkResult.Failure -> pickupFailed(r.error, "Couldn't save your pickup day.")
                }
                _calendarBusy.value = false
            }
        }

        private suspend fun pickupSaved(
            calendar: app.pantopus.android.data.api.models.place.PlaceAddressCalendarData,
            offerPrimer: Boolean,
        ) {
            if (!pickupCurrent()) return
            if (offerPrimer && !calendar.needsPickupDay) _pickupPrimerHomeId.value = homeId
            if (!calendar.needsPickupDay) _pickupSaved.tryEmit(Unit)
            refresh()
        }

        override fun clearPickupDay(expectedVersion: String?) {
            if (_calendarBusy.value) return
            _calendarBusy.value = true
            viewModelScope.launch {
                if (!pickupCurrent()) {
                    _calendarBusy.value = false
                    return@launch
                }
                _calendarError.value = null
                val r = repo.clearPickupDay(homeId, expectedVersion, dispatchGuard = pickupDispatchGuard())
                if (!pickupCurrent()) {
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

        /** The emergency plan's ticks on this phone (unit tests build this without Hilt). */
        @Inject lateinit var emergencyPlan: EmergencyPlanStore
        private val _emergencyReady = MutableStateFlow<Set<String>>(emptySet())
        val emergencyReady: StateFlow<Set<String>> = _emergencyReady.asStateFlow()

        fun toggleEmergencyItem(item: String) {
            _emergencyReady.update { if (item in it) it - item else it + item }
            emergencyPlan.save(homeId, _emergencyReady.value)
        }

        /** Entry and every return. */
        fun load() {
            if (savedPlaceId == null && group == PlaceDetailGroup.RISK) _emergencyReady.value = emergencyPlan.ready(homeId)
            if (copy.load()) panels.values.toList().forEach { it() }
        }

        /** A change signal, for any topic: the page is read again only when the signal concerns it. */
        fun recheck() {
            if (copy.recheck() && _fridgeCards.value !is FridgeCardsUiState.Loading) loadFridgeCards()
        }

        fun refresh() {
            copy.refresh()
            if (savedPlaceId == null && group == PlaceDetailGroup.RISK && _fridgeCards.value !is FridgeCardsUiState.Loading) {
                loadFridgeCards()
            }
        }

        /**
         * The page left the screen. An owner or household member finds it as it was on return, while it is read again;
         * anyone else's is blanked (founder decision 3).
         */
        fun suspendContent() {
            if (!visible) return
            copy.pause()
            fridgeReadJob?.cancel()
            _claimLinkToCopy.value = null
            _cardLinkToCopy.value = null
            if (copy.allowsCopy()) return
            panels.clear()
            _letters.value = ResidencyLetterUiState.Loading
            _claims.value = ResidencyClaimsUiState.Loading
            _rateWatch.value = RateWatchUiState.Loading
            _rentReport.value = RealRentUiState.Loading
            _roleBase.value = null
            _fridgeCards.value = FridgeCardsUiState.Loading
            _utilitySeed.value = emptyList()
            _unlisted.value = UnlistedUiState.Loading
        }

        // ── Residency letters (Identity detail, T4) ──────────────

        private val _letters = MutableStateFlow<ResidencyLetterUiState>(ResidencyLetterUiState.Loading)
        val letters: StateFlow<ResidencyLetterUiState> = _letters.asStateFlow()

        private val _isIssuing = MutableStateFlow(false)
        val isIssuing: StateFlow<Boolean> = _isIssuing.asStateFlow()
        private var pendingLetterPurpose: String? = null
        private var pendingLetterRequestId: String? = null

        fun loadLetters() {
            if (!visible) return
            panels[PlacePanel.LETTERS] = ::loadLetters
            val generation = pageGeneration
            viewModelScope.launch {
                val result = repo.readLetterState(homeId)
                if (generation == pageGeneration && visible) _letters.value = result
            }
        }

        fun issueLetter(
            purpose: String,
            onIssued: () -> Unit = {},
        ) {
            if (purpose.isBlank()) return
            viewModelScope.launch {
                // One letter per request, as with claims: a tap while an issue is in flight is ignored, and a
                // retry with the same purpose reuses its request id, so the server returns the letter it issued.
                if (_isIssuing.value) return@launch
                _isIssuing.value = true
                if (pendingLetterPurpose != purpose) {
                    pendingLetterPurpose = purpose
                    pendingLetterRequestId = UUID.randomUUID().toString()
                }
                // A refused issue (403, rate limit, outage) must not look
                // like a no-op: surface it like the claim/revoke paths and
                // keep the typed purpose so the resident can retry.
                when (val r = repo.issueResidencyLetter(homeId, purpose, pendingLetterRequestId)) {
                    is NetworkResult.Success -> {
                        pendingLetterPurpose = null
                        pendingLetterRequestId = null
                        onIssued()
                    }
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.LETTERS, r.error.displayMessage("Couldn't issue the letter."), isError = true)
                }
                _isIssuing.value = false
                loadLetters()
            }
        }

        /** The letter whose PDF is being fetched for the phone's viewer; null when idle. */
        private val _openingLetterId = MutableStateFlow<String?>(null)
        val openingLetterId: StateFlow<String?> = _openingLetterId.asStateFlow()

        /** Fetches the exact issued PDF; [onReady] gets its bytes to open in the phone's viewer. */
        fun openLetterPdf(
            letterId: String,
            onReady: (ByteArray) -> Unit,
        ) {
            if (!visible || _openingLetterId.value != null) return
            val generation = pageGeneration
            _openingLetterId.value = letterId
            viewModelScope.launch {
                when (val r = repo.residencyLetterPdf(homeId, letterId)) {
                    is NetworkResult.Success -> {
                        val bytes = runCatching { withContext(Dispatchers.IO) { r.data.use { it.bytes() } } }.getOrNull()
                        if (generation != pageGeneration || !visible) {
                            // A paused or replaced visit must not open a private document over another screen.
                            _openingLetterId.value = null
                            return@launch
                        }
                        if (bytes != null) {
                            onReady(bytes)
                        } else {
                            _actionToast.value = PlaceActionToast(PlacePanel.LETTERS, "Couldn't open the letter PDF.", isError = true)
                        }
                    }
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.LETTERS, r.error.displayMessage("Couldn't open the letter PDF."), isError = true)
                }
                _openingLetterId.value = null
            }
        }

        fun revokeLetter(letterId: String) {
            viewModelScope.launch {
                // Revocation is a promise. A silent failure lets the
                // resident believe a live letter carrying their name and
                // street address has been withdrawn when it still
                // verifies — the same reason the claim and fridge-card
                // revokes surface theirs.
                when (val r = repo.revokeResidencyLetter(homeId, letterId)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.LETTERS, r.error.displayMessage("Couldn't revoke the letter."), isError = true)
                }
                loadLetters()
            }
        }

        // ── Viewer access (Identity detail) ──────────────────────
        // Guests and service providers have verified access to a home but
        // don't live there; the server refuses them residency letters and
        // passes (`NON_RESIDENT_ROLES`). Null until read, or if it can't be.

        private val _roleBase = MutableStateFlow<String?>(null)
        val roleBase: StateFlow<String?> = _roleBase.asStateFlow()

        fun loadAccess() {
            if (!visible) return
            panels[PlacePanel.ACCESS] = ::loadAccess
            val generation = pageGeneration
            viewModelScope.launch {
                val role = (adminRepo.myAccess(homeId) as? NetworkResult.Success)?.data?.roleBase
                if (generation == pageGeneration && visible) _roleBase.value = role
            }
        }

        // ── Action feedback (claims + fridge cards) ──────────────
        // One consumable toast for issue/revoke outcomes, mirroring the
        // iOS sections' vm.toast. Android used to swallow every failure
        // (`Failure -> Unit`): a 403/422/rate-limit stopped the spinner
        // with no card, no copy, and no message — and below API 33 even
        // success was silent.

        private val _actionToast = MutableStateFlow<PlaceActionToast?>(null)
        val actionToast: StateFlow<PlaceActionToast?> = _actionToast.asStateFlow()

        fun consumeActionToast() {
            _actionToast.value = null
        }

        // ── Residency Pass — scoped live claims (Identity, T4) ───

        private val _claims = MutableStateFlow<ResidencyClaimsUiState>(ResidencyClaimsUiState.Loading)
        val claims: StateFlow<ResidencyClaimsUiState> = _claims.asStateFlow()

        private val _isIssuingClaim = MutableStateFlow(false)
        val isIssuingClaim: StateFlow<Boolean> = _isIssuingClaim.asStateFlow()
        private var pendingClaimDraft: Pair<String, Int>? = null
        private var pendingClaimRequestId: String? = null

        /** The verify link the UI should copy to the clipboard, once. */
        private val _claimLinkToCopy = MutableStateFlow<String?>(null)
        val claimLinkToCopy: StateFlow<String?> = _claimLinkToCopy.asStateFlow()

        fun loadClaims() {
            if (!visible) return
            panels[PlacePanel.PASSES] = ::loadClaims
            val generation = pageGeneration
            viewModelScope.launch {
                val result = repo.readClaimState(homeId)
                if (generation == pageGeneration && visible) _claims.value = result
            }
        }

        fun issueClaim(
            scope: String,
            expiresInDays: Int,
        ) {
            if (!visible) return
            val generation = pageGeneration
            viewModelScope.launch {
                if (_isIssuingClaim.value) return@launch
                _isIssuingClaim.value = true
                val draft = scope to expiresInDays
                if (pendingClaimDraft != draft) {
                    pendingClaimDraft = draft
                    pendingClaimRequestId = UUID.randomUUID().toString()
                }
                when (val r = repo.issueResidencyClaim(homeId, scope, expiresInDays, pendingClaimRequestId)) {
                    is NetworkResult.Success -> {
                        pendingClaimDraft = null
                        pendingClaimRequestId = null
                        if (generation == pageGeneration && visible) {
                            _claimLinkToCopy.value = r.data.claim.verifyUrl
                            _actionToast.value =
                                PlaceActionToast(PlacePanel.PASSES, "Claim issued — verification link copied.", isError = false)
                        }
                    }
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.PASSES, r.error.displayMessage("Couldn't issue the claim."), isError = true)
                }
                _isIssuingClaim.value = false
                loadClaims()
            }
        }

        fun consumeClaimLink() {
            _claimLinkToCopy.value = null
        }

        fun revokeClaim(claimId: String) {
            viewModelScope.launch {
                when (val r = repo.revokeResidencyClaim(homeId, claimId)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.PASSES, r.error.displayMessage("Couldn't revoke the claim."), isError = true)
                }
                loadClaims()
            }
        }

        // ── Fridge cards — 911-ready household card (Risk, T4) ───

        private val _fridgeCards = MutableStateFlow<FridgeCardsUiState>(FridgeCardsUiState.Loading)
        val fridgeCards: StateFlow<FridgeCardsUiState> = _fridgeCards.asStateFlow()
        private var fridgeReadJob: Job? = null

        private val _isIssuingCard = MutableStateFlow(false)
        val isIssuingCard: StateFlow<Boolean> = _isIssuingCard.asStateFlow()
        private var pendingFridgeDraft: IssueFridgeCardRequest? = null
        private var pendingFridgeRequestId: String? = null

        /** The card link the UI should copy to the clipboard, once. */
        private val _cardLinkToCopy = MutableStateFlow<String?>(null)
        val cardLinkToCopy: StateFlow<String?> = _cardLinkToCopy.asStateFlow()

        /** Utilities pre-seed from the home's existing emergency info. */
        private val _utilitySeed = MutableStateFlow<List<FridgeCardItem>>(emptyList())
        val utilitySeed: StateFlow<List<FridgeCardItem>> = _utilitySeed.asStateFlow()

        fun loadFridgeCards() {
            if (!visible || fridgeReadJob?.isActive == true) return
            val generation = pageGeneration
            fridgeReadJob =
                viewModelScope.launch {
                    val cards = repo.readFridgeState(homeId)
                    if (generation != pageGeneration || !visible) return@launch
                    _fridgeCards.value = cards
                    if (_utilitySeed.value.isEmpty()) {
                        val seed = repo.readUtilitySeed(homeId)
                        if (generation != pageGeneration || !visible) return@launch
                        if (seed != null) _utilitySeed.value = seed
                    }
                }
        }

        fun issueFridgeCard(body: IssueFridgeCardRequest) {
            if (!visible || _isIssuingCard.value) return
            val generation = pageGeneration
            viewModelScope.launch {
                _actionToast.value = null
                _isIssuingCard.value = true
                if (pendingFridgeDraft != body) {
                    pendingFridgeDraft = body
                    pendingFridgeRequestId = UUID.randomUUID().toString()
                }
                when (val r = repo.issueFridgeCard(homeId, body.copy(clientRequestId = pendingFridgeRequestId))) {
                    is NetworkResult.Success -> {
                        pendingFridgeDraft = null
                        pendingFridgeRequestId = null
                        if (generation == pageGeneration && visible) {
                            _cardLinkToCopy.value = r.data.card.cardUrl
                            _actionToast.value = PlaceActionToast(PlacePanel.FRIDGE_CARD, "Card issued — link copied.", isError = false)
                        }
                    }
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.FRIDGE_CARD, r.error.displayMessage("Couldn't issue the card."), isError = true)
                }
                _isIssuingCard.value = false
                loadFridgeCards()
            }
        }

        fun consumeCardLink() {
            _cardLinkToCopy.value = null
        }

        fun revokeFridgeCard(cardId: String) {
            viewModelScope.launch {
                _actionToast.value = null
                when (val r = repo.revokeFridgeCard(homeId, cardId)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.FRIDGE_CARD, r.error.displayMessage("Couldn't revoke the card."), isError = true)
                }
                loadFridgeCards()
            }
        }

        // ── Mailbox reality check (Identity detail) ──────────────

        private val _mailboxCheck = MutableStateFlow<MailboxCheckUiState>(MailboxCheckUiState.Loading)
        val mailboxCheck: StateFlow<MailboxCheckUiState> = _mailboxCheck.asStateFlow()

        fun loadMailboxCheck() {
            panels[PlacePanel.MAILBOX] = ::loadMailboxCheck
            viewModelScope.launch {
                _mailboxCheck.value = repo.readMailboxCheckState(homeId)
            }
        }

        // ── Rate watch (Money detail, T4) ────────────────────────

        private val _rateWatch = MutableStateFlow<RateWatchUiState>(RateWatchUiState.Loading)
        val rateWatch: StateFlow<RateWatchUiState> = _rateWatch.asStateFlow()

        private val _isSavingWatch = MutableStateFlow(false)
        val isSavingWatch: StateFlow<Boolean> = _isSavingWatch.asStateFlow()

        fun loadRateWatch() {
            if (!visible) return
            panels[PlacePanel.RATE_WATCH] = ::loadRateWatch
            val generation = pageGeneration
            viewModelScope.launch {
                val result = repo.readRateWatchState(homeId)
                if (generation == pageGeneration && visible) _rateWatch.value = result
            }
        }

        /** Save failures stay INLINE — never collapse the form to Error. */
        private val _watchSaveError = MutableStateFlow<String?>(null)
        val watchSaveError: StateFlow<String?> = _watchSaveError.asStateFlow()

        fun setRateWatch(month: String) {
            if (month.isBlank()) return
            val generation = pageGeneration
            viewModelScope.launch {
                _isSavingWatch.value = true
                _watchSaveError.value = null
                // A save failure (typo month, out-of-range, transient 500)
                // keeps the current state — the form, with the typed month
                // still in it — and reports inline. Replacing the whole
                // section with a dead-end Error card turned a one-character
                // typo into an apparent feature outage with no way back.
                when (val r = repo.setRecordWatch(homeId, month.trim())) {
                    is NetworkResult.Success -> {
                        drafts.loanMonth = ""
                        if (generation == pageGeneration && visible) {
                            _rateWatch.value =
                                r.data.watch?.let { RateWatchUiState.Loaded(it) } ?: RateWatchUiState.None
                        }
                    }
                    is NetworkResult.Failure ->
                        _watchSaveError.value = r.error.displayMessage("Couldn't save the watch.")
                }
                _isSavingWatch.value = false
            }
        }

        fun removeRateWatch() {
            if (_isSavingWatch.value) return
            val generation = pageGeneration
            viewModelScope.launch {
                _isSavingWatch.value = true
                _watchSaveError.value = null
                when (val r = repo.removeRecordWatch(homeId)) {
                    is NetworkResult.Success ->
                        if (generation == pageGeneration && visible) _rateWatch.value = RateWatchUiState.None
                    // The watch still runs and its alerts still come: it is never shown as removed.
                    is NetworkResult.Failure ->
                        _watchSaveError.value = r.error.displayMessage("Couldn't remove the watch.")
                }
                _isSavingWatch.value = false
            }
        }

        // ── Real Rent Benchmark (Money detail, band D / T4) ──────
        // Two independent things: the BLOCK aggregate, which rides the
        // intelligence contract's `real_rent` section, and the viewer's
        // OWN report, which lives here.

        private val _rentReport = MutableStateFlow<RealRentUiState>(RealRentUiState.Loading)
        val rentReport: StateFlow<RealRentUiState> = _rentReport.asStateFlow()

        private val _isSavingRent = MutableStateFlow(false)
        val isSavingRent: StateFlow<Boolean> = _isSavingRent.asStateFlow()

        /** Save failures stay INLINE — never collapse the form to Error. */
        private val _rentSaveError = MutableStateFlow<String?>(null)
        val rentSaveError: StateFlow<String?> = _rentSaveError.asStateFlow()

        /**
         * A saved contribution reads back as money, not as a live text
         * field: the viewer confirms "$2,400 / mo · 2BR" and presses Edit
         * to change it. Parity: iOS `isEditing`, web's Edit button.
         */
        private val _isEditingRent = MutableStateFlow(false)
        val isEditingRent: StateFlow<Boolean> = _isEditingRent.asStateFlow()

        fun beginEditingRent() {
            drafts.rent.clear()
            _rentSaveError.value = null
            _isEditingRent.value = true
        }

        fun cancelEditingRent() {
            _rentSaveError.value = null
            _isEditingRent.value = false
        }

        fun loadRentReport() {
            if (!visible) return
            panels[PlacePanel.RENT] = ::loadRentReport
            val generation = pageGeneration
            viewModelScope.launch {
                // A stale save error must not outlive the composer it was
                // written for — otherwise a fresh visit opens with a
                // rejection the viewer never triggered. A form still on
                // screen keeps both.
                if (_rentReport.value is RealRentUiState.Loading) {
                    _rentSaveError.value = null
                    _isEditingRent.value = false
                }
                val result = repo.readRentState(homeId)
                if (generation == pageGeneration && visible) _rentReport.value = result
            }
        }

        /**
         * Contribute or update. A rejected save (a typo, an amount
         * outside the plausibility fence, a transient 500) keeps the
         * current state — the form, with the typed amount still in it —
         * and reports inline. Collapsing the section to a dead-end Error
         * card is the bug the rate watch shipped with; do not reintroduce
         * it here.
         *
         * [bedrooms] has NO default on purpose. It used to, and the
         * own-card's "Update" quietly took it: an omitted bedroom count
         * makes the server fall back to the Home row, which yields 0 —
         * STUDIO — whenever that row is null. A resident fixing a typo
         * would silently leave their 2-bedroom cohort, be compared
         * against a different band, and corrupt the block's same-size
         * sample for every neighbor. Every caller now has to say what
         * size the report is for.
         */
        fun setRentReport(
            monthlyRent: String,
            bedrooms: String,
        ) {
            val amount = parseMonthlyRent(monthlyRent)
            if (amount == null) {
                _rentSaveError.value = RENT_AMOUNT_MESSAGE
                return
            }
            val generation = pageGeneration
            viewModelScope.launch {
                _isSavingRent.value = true
                _rentSaveError.value = null
                when (val r = repo.setRentReport(homeId, amount, parseBedrooms(bedrooms))) {
                    is NetworkResult.Success -> {
                        drafts.rent.clear()
                        _isEditingRent.value = false
                        if (generation == pageGeneration && visible) {
                            _rentReport.value =
                                r.data.report?.let { RealRentUiState.Loaded(it) } ?: RealRentUiState.None
                        }
                        // The block band now includes this figure, so the
                        // section's own progress/standing is stale.
                        refreshIntelligenceQuietly()
                    }
                    is NetworkResult.Failure ->
                        _rentSaveError.value = rentWriteMessage(r.error, "Couldn't save your rent.")
                }
                _isSavingRent.value = false
            }
        }

        /**
         * Withdraw. The in-flight flag is set across the whole request:
         * without it "Remove my rent" stayed live for the round trip, so
         * there was no feedback at all and a double-tap fired two
         * DELETEs. Parity: iOS shows "Removing…" and disables both
         * controls; web disables on the pending mutation.
         */
        fun removeRentReport() {
            val generation = pageGeneration
            viewModelScope.launch {
                _isSavingRent.value = true
                _rentSaveError.value = null
                when (val r = repo.removeRentReport(homeId)) {
                    is NetworkResult.Success -> {
                        _isEditingRent.value = false
                        if (generation == pageGeneration && visible) _rentReport.value = RealRentUiState.None
                        refreshIntelligenceQuietly()
                    }
                    is NetworkResult.Failure ->
                        _rentSaveError.value = rentWriteMessage(r.error, "Couldn't remove your rent.")
                }
                _isSavingRent.value = false
            }
        }

        /**
         * Re-read the section envelopes in place. Deliberately does NOT
         * flip [state] to Loading: a contribution must not blank the page
         * the user is standing on, and a failed refresh must leave the
         * last good render alone.
         */
        private suspend fun refreshIntelligenceQuietly() {
            repo.forgetPlace(homeId)
            if (!visible) return
            val generation = pageGeneration
            val result = repo.intelligence(homeId)
            if (result is NetworkResult.Success && generation == pageGeneration && visible) {
                _state.value = PlaceDetailUiState.Loaded(result.data, fetchedAt = System.currentTimeMillis())
            }
        }

        // ── Block Founders (Your block detail, T4) ───────────────

        private val _blockFounders = MutableStateFlow<BlockFoundersUiState>(BlockFoundersUiState.Loading)
        val blockFounders: StateFlow<BlockFoundersUiState> = _blockFounders.asStateFlow()

        private val _isSendingInvite = MutableStateFlow(false)
        val isSendingInvite: StateFlow<Boolean> = _isSendingInvite.asStateFlow()

        fun loadBlockFounders() {
            panels[PlacePanel.BLOCK_FOUNDERS] = ::loadBlockFounders
            viewModelScope.launch {
                _blockFounders.value = repo.readBlockFoundersState(homeId)
            }
        }

        /**
         * Mail one template postcard invite. The server surfaces
         * WEEKLY_CAP (429) and SEND_FAILED (502) with copy of its own;
         * both reach the viewer through the shared action toast, which
         * already tints failures.
         */
        fun sendBlockInvite(
            line1: String,
            city: String,
            state: String,
            zip: String,
        ) {
            val recipient =
                BlockInviteRecipient(
                    line1 = line1.trim(),
                    city = city.trim(),
                    state = state.trim().uppercase(),
                    zip = zip.trim(),
                )
            // The server validates for real; this only stops a send that
            // would certainly 400 and burn a round trip.
            if (!recipient.isComplete()) return
            viewModelScope.launch {
                _isSendingInvite.value = true
                when (val r = repo.sendBlockInvite(homeId, recipient)) {
                    is NetworkResult.Success -> {
                        val left = r.data.invitesRemaining
                        val plural = if (left == 1) "invite" else "invites"
                        _actionToast.value =
                            PlaceActionToast(
                                PlacePanel.BLOCK_FOUNDERS,
                                r.data.message.takeIf { r.data.pending } ?: "Postcard on its way — $left $plural left this week.",
                                isError = false,
                            )
                    }
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(
                                PlacePanel.BLOCK_FOUNDERS,
                                r.error.displayMessage("Couldn't send the invitation."),
                                isError = true,
                            )
                }
                _isSendingInvite.value = false
                loadBlockFounders()
            }
        }

        // ── Unlisted — address removal (Identity detail, T1+) ────
        // NOT gated on verification: someone who has just claimed their
        // address is exactly who needs this, and making them wait for a
        // postcard to start removing themselves would invert it.

        private val _unlisted = MutableStateFlow<UnlistedUiState>(UnlistedUiState.Loading)
        val unlisted: StateFlow<UnlistedUiState> = _unlisted.asStateFlow()

        /** The broker whose step is being written right now, if any. */
        private val _pendingRemovalBrokerId = MutableStateFlow<String?>(null)
        val pendingRemovalBrokerId: StateFlow<String?> = _pendingRemovalBrokerId.asStateFlow()

        fun loadUnlisted() {
            if (!visible) return
            panels[PlacePanel.UNLISTED] = ::loadUnlisted
            val generation = pageGeneration
            viewModelScope.launch {
                val result = repo.readUnlistedState(homeId)
                if (generation == pageGeneration && visible) _unlisted.value = result
            }
        }

        /**
         * Record where the resident has got to with one broker.
         *
         * A failed write must NOT collapse the section: the state
         * program, the method note and every opt-out link stay exactly
         * where they were, and the failure is reported through the
         * shared action toast, which this section renders inline. The
         * alternative — an Error card in place of the list — takes a
         * frightened person's removal instructions away over a transient
         * 500.
         *
         * On success the confirmed row is merged in place rather than
         * refetched, EXCEPT when the progress read had failed (removals
         * null): merging into nothing would fabricate a complete
         * checklist out of one row, so we re-read and stay honest about
         * whatever comes back.
         */
        fun setUnlistedRemoval(
            brokerId: String,
            status: UnlistedRemovalStatus,
        ) {
            if (!visible || !status.isSendable || brokerId.isBlank()) return
            val generation = pageGeneration
            viewModelScope.launch {
                _pendingRemovalBrokerId.value = brokerId
                when (val r = repo.setUnlistedRemoval(homeId, brokerId, status)) {
                    is NetworkResult.Success -> {
                        if (generation != pageGeneration || !visible) {
                            _pendingRemovalBrokerId.value = null
                            return@launch
                        }
                        val current = _unlisted.value
                        if (current is UnlistedUiState.Loaded && current.profile.removals != null) {
                            _unlisted.value = UnlistedUiState.Loaded(current.profile.withRemoval(r.data.removal))
                        } else {
                            loadUnlisted()
                        }
                        _actionToast.value = PlaceActionToast(PlacePanel.UNLISTED, removalSavedMessage(status), isError = false)
                    }
                    is NetworkResult.Failure ->
                        _actionToast.value =
                            PlaceActionToast(PlacePanel.UNLISTED, r.error.displayMessage("Couldn't save that step."), isError = true)
                }
                _pendingRemovalBrokerId.value = null
            }
        }

        companion object {
            /**
             * We track what the resident tells us they have done — we do
             * not do it for them, and the confirmation must not imply we
             * did.
             */
            internal fun removalSavedMessage(status: UnlistedRemovalStatus): String = removalStatusMessage(status)

            /** Whatever the viewer typed, refused in their own terms. */
            internal const val RENT_AMOUNT_MESSAGE = "Enter the amount you pay each month, like 2150."

            /**
             * The route's 403 is `VERIFICATION_REQUIRED`, and that gate
             * IS the product — a block benchmark is only worth reading
             * because the people in it proved they live there. Used only
             * when the server sent no body of its own.
             */
            internal const val VERIFICATION_REQUIRED_MESSAGE =
                "Verify your address to add your rent — a benchmark is only real if the people in it live there."

            /**
             * "$2,400", "2,400", "2400" and "2400.50" all name the same
             * monthly figure — and "495.75" names $496, never $49,575.
             *
             * Digit-filtering used to DELETE the decimal point, so
             * "495.75" was sent as 49575: a figure that clears the
             * server's $50–$50,000 fence, saves silently, and skews every
             * quartile the block reads — while the field on screen still
             * said 495.75. Grouping separators and currency symbols go;
             * the decimal separator stays and is honoured, and anything
             * that is not a number at all is refused out loud.
             */
            internal fun parseMonthlyRent(raw: String): Int? = parsedMonthlyRent(raw)

            /**
             * Blank means "use the home's own bedroom count" — the
             * server's documented fallback — so an empty field is
             * omitted, never sent as zero, which would mean STUDIO.
             */
            internal fun parseBedrooms(raw: String): Int? = parsedBedrooms(raw)

            /**
             * A write failure in the resident's own terms. 403 carries
             * the route's actual sentence on this surface (the repo opts
             * into keeping the body), so it reaches the viewer the way a
             * 400 already does instead of the shared client's canned
             * "You don't have permission to do that."
             */
            internal fun rentWriteMessage(
                error: NetworkError,
                fallback: String,
            ): String = rentFailureMessage(error, fallback)
        }
    }

// Direct reads stay outside the shared store; only the current visit may publish their projected state.
private suspend fun PlaceRepository.readLetterState(homeId: String): ResidencyLetterUiState =
    when (val r = residencyLetters(homeId)) {
        is NetworkResult.Success -> ResidencyLetterUiState.Loaded(r.data.letters)
        is NetworkResult.Failure -> ResidencyLetterUiState.Error(r.error.message)
    }

private suspend fun PlaceRepository.readClaimState(homeId: String): ResidencyClaimsUiState =
    when (val r = residencyClaims(homeId)) {
        is NetworkResult.Success -> ResidencyClaimsUiState.Loaded(r.data.claims)
        is NetworkResult.Failure -> ResidencyClaimsUiState.Error(r.error.displayMessage("Couldn't load your claims."))
    }

private suspend fun PlaceRepository.readFridgeState(homeId: String): FridgeCardsUiState =
    when (val r = fridgeCards(homeId)) {
        is NetworkResult.Success -> FridgeCardsUiState.Loaded(r.data.cards)
        is NetworkResult.Failure -> FridgeCardsUiState.Error(r.error.displayMessage("Couldn't load the cards."))
    }

private suspend fun PlaceRepository.readRateWatchState(homeId: String): RateWatchUiState =
    when (val r = recordWatch(homeId)) {
        is NetworkResult.Success ->
            r.data.watch?.let { RateWatchUiState.Loaded(it) } ?: RateWatchUiState.None
        is NetworkResult.Failure -> RateWatchUiState.Error(r.error.displayMessage("Couldn't load your watch."))
    }

private suspend fun PlaceRepository.readRentState(homeId: String): RealRentUiState =
    when (val r = rentReport(homeId)) {
        is NetworkResult.Success ->
            r.data.report?.let { RealRentUiState.Loaded(it) } ?: RealRentUiState.None
        is NetworkResult.Failure -> RealRentUiState.Error(r.error.displayMessage("Couldn't load your rent."))
    }

private suspend fun PlaceRepository.readUnlistedState(homeId: String): UnlistedUiState =
    when (val r = unlisted(homeId)) {
        is NetworkResult.Success -> UnlistedUiState.Loaded(r.data.unlisted)
        is NetworkResult.Failure ->
            UnlistedUiState.Error(r.error.displayMessage("Couldn't load your removal list."))
    }

private suspend fun PlaceRepository.readUtilitySeed(homeId: String): List<FridgeCardItem>? =
    when (val result = homeEmergencies(homeId)) {
        is NetworkResult.Success ->
            result.data.emergencies
                .filter { it.label.isNotBlank() }
                .take(MAX_SEED_ITEMS)
                .map { FridgeCardItem(label = it.label, note = it.location.orEmpty()) }
        is NetworkResult.Failure -> null
    }

private suspend fun PlaceRepository.readMailboxCheckState(homeId: String): MailboxCheckUiState =
    when (val r = mailboxCheck(homeId)) {
        is NetworkResult.Success -> MailboxCheckUiState.Loaded(r.data.check)
        is NetworkResult.Failure -> MailboxCheckUiState.Error(r.error.displayMessage("Couldn't run the mailbox check."))
    }

private suspend fun PlaceRepository.readBlockFoundersState(homeId: String): BlockFoundersUiState =
    when (val r = blockFounders(homeId)) {
        is NetworkResult.Success -> BlockFoundersUiState.Loaded(r.data.block)
        is NetworkResult.Failure -> BlockFoundersUiState.Error(r.error.displayMessage("Couldn't load your block."))
    }

/** The parts of the section pages that read their own data. */
enum class PlacePanel { ACCESS, LETTERS, PASSES, MAILBOX, UNLISTED, RATE_WATCH, RENT, BLOCK_FOUNDERS, FRIDGE_CARD }

/** One consumable outcome message for the claim/card composers, shown in the [panel] it is about. */
data class PlaceActionToast(val panel: PlacePanel, val message: String, val isError: Boolean)

/** Every field the Block Founders route requires, non-blank. */
// The server refuses a malformed ZIP with BAD_ADDRESS; enabling Mail on
// one just spends a round-trip to tell the sender what the field could
// have. Mirrors the iOS check and the server's own regex.
private val ZIP_RE = Regex("""\d{5}(-\d{4})?""")

fun BlockInviteRecipient.isComplete(): Boolean =
    line1.isNotBlank() &&
        city.isNotBlank() &&
        state.length == STATE_CODE_LENGTH &&
        ZIP_RE.matches(zip.trim())

sealed interface ResidencyClaimsUiState {
    data object Loading : ResidencyClaimsUiState

    data class Loaded(val claims: List<app.pantopus.android.data.api.models.place.ResidencyClaim>) : ResidencyClaimsUiState

    data class Error(val message: String) : ResidencyClaimsUiState
}

sealed interface FridgeCardsUiState {
    data object Loading : FridgeCardsUiState

    data class Loaded(val cards: List<app.pantopus.android.data.api.models.place.FridgeCard>) : FridgeCardsUiState

    data class Error(val message: String) : FridgeCardsUiState
}

sealed interface MailboxCheckUiState {
    data object Loading : MailboxCheckUiState

    data class Loaded(val check: app.pantopus.android.data.api.models.place.MailboxCheck) : MailboxCheckUiState

    data class Error(val message: String) : MailboxCheckUiState
}

sealed interface RateWatchUiState {
    data object Loading : RateWatchUiState

    data object None : RateWatchUiState

    data class Loaded(val watch: app.pantopus.android.data.api.models.place.RecordWatch) : RateWatchUiState

    data class Error(val message: String) : RateWatchUiState
}

/**
 * The viewer's OWN rent report (Real Rent, Wave 3). [None] is the
 * honest "you haven't contributed yet" case — the composer — and is
 * never an error.
 */
sealed interface RealRentUiState {
    data object Loading : RealRentUiState

    data object None : RealRentUiState

    data class Loaded(val report: app.pantopus.android.data.api.models.place.RentReport) : RealRentUiState

    data class Error(val message: String) : RealRentUiState
}

sealed interface BlockFoundersUiState {
    data object Loading : BlockFoundersUiState

    data class Loaded(val block: app.pantopus.android.data.api.models.place.BlockStatus) : BlockFoundersUiState

    data class Error(val message: String) : BlockFoundersUiState
}

sealed interface ResidencyLetterUiState {
    data object Loading : ResidencyLetterUiState

    data class Loaded(val letters: List<app.pantopus.android.data.api.models.place.ResidencyLetter>) : ResidencyLetterUiState

    data class Error(val message: String) : ResidencyLetterUiState
}

/**
 * Unlisted (Wave 4). There is no `None` case on purpose: the profile is
 * the law and a verified registry, so it is never empty for a US state
 * — and an unverified state arrives as a null `stateProgram` INSIDE a
 * loaded profile, which the UI renders as "we could not confirm",
 * never as "your state has none".
 */
sealed interface UnlistedUiState {
    data object Loading : UnlistedUiState

    data class Loaded(val profile: UnlistedProfile) : UnlistedUiState

    data class Error(val message: String) : UnlistedUiState
}

sealed interface PlaceDetailUiState {
    data object Loading : PlaceDetailUiState

    data class Loaded(
        val intelligence: PlaceIntelligence,
        val fetchedAt: Long? = null,
        val refreshFailed: Boolean = false,
    ) : PlaceDetailUiState

    /** [denied]: the server refused this account the place (403), so a retry can't change it. */
    data class Error(val message: String, val denied: Boolean = false) : PlaceDetailUiState
}

/** Find a single section across the payload. */
fun PlaceIntelligence.section(id: PlaceSectionId): PlaceSectionEnvelope? = groups.flatMap { it.sections }.firstOrNull { it.sectionId == id }

/** Above this the figure is not a monthly rent, it is a typo. */
private val MAX_RENT_DOLLARS = BigDecimal.valueOf(Int.MAX_VALUE.toLong())

private fun parsedMonthlyRent(raw: String): Int? {
    val cleaned = raw.filter { it.isDigit() || it == '.' }
    if (cleaned.none { it.isDigit() }) return null
    // "1.2.3" and "" are not numbers — refuse them out loud
    // rather than sending some other figure than the one on
    // screen.
    val value = cleaned.toBigDecimalOrNull() ?: return null
    val dollars = value.setScale(0, RoundingMode.HALF_UP)
    val plausible = dollars > BigDecimal.ZERO && dollars <= MAX_RENT_DOLLARS
    return if (plausible) dollars.toInt() else null
}

private fun parsedBedrooms(raw: String): Int? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    // Parsed as a WHOLE number, never digit-filtered. Stripping
    // non-digits turned "2.5" into 25, which the server clamps
    // to 10 — a resident's rent silently joined the 10-bedroom
    // cohort. A bedroom count that is not a plain integer is
    // refused (null = omit) rather than reinterpreted.
    val n = trimmed.toIntOrNull() ?: return null
    return if (n in 0..MAX_BEDROOMS) n else null
}

private fun removalStatusMessage(status: UnlistedRemovalStatus): String =
    when (status) {
        UnlistedRemovalStatus.TODO -> "Marked as still to do."
        UnlistedRemovalStatus.REQUESTED -> "Noted — you've sent the request."
        UnlistedRemovalStatus.CONFIRMED -> "Noted — you've confirmed the removal."
        UnlistedRemovalStatus.RELISTED -> "Noted — the site has put you back."
        UnlistedRemovalStatus.UNKNOWN -> "Saved."
    }

private fun rentFailureMessage(
    error: NetworkError,
    fallback: String,
): String =
    when {
        error is NetworkError.Forbidden -> PlaceDetailViewModel.VERIFICATION_REQUIRED_MESSAGE
        error.code == java.net.HttpURLConnection.HTTP_FORBIDDEN -> error.displayMessage(PlaceDetailViewModel.VERIFICATION_REQUIRED_MESSAGE)
        else -> error.displayMessage(fallback)
    }

/** Role-aware Place read state; the view model owns the page's independent forms and sensitive panels. */
private class PlaceDetailCopy(
    private val repo: PlaceRepository,
    private val homes: HomesRepository,
    private val homeId: String,
    private val group: PlaceDetailGroup,
    private val scope: CoroutineScope,
    private val savedPlaces: SavedPlacesRepository,
    private val savedPlaceId: String?,
) {
    val state = MutableStateFlow<PlaceDetailUiState>(PlaceDetailUiState.Loading)
    val refreshing = MutableStateFlow(false)

    /** A read is out, asked for or not: an alert check past its age says "Checking" meanwhile. */
    val reading = MutableStateFlow(false)
    val refreshNotice = MutableStateFlow<RefreshNotice?>(null)
    var visible = true
        private set
    var generation = 0L
        private set
    private var readJob: Job? = null
    private var pulled = false
    private val sensitive: Boolean get() = group == PlaceDetailGroup.IDENTITY || group == PlaceDetailGroup.MONEY

    /** Entry and every return. False when the page never left the screen (the phone was turned): nothing is read. */
    fun load(): Boolean {
        if (visible && state.value is PlaceDetailUiState.Loaded) return false
        visible = true
        read(force = false)
        return true
    }

    /**
     * A change signal: this page is read again only when it concerns the Home, which marks its Place copy out of date.
     * A chat or a plan changes nothing here. A saved place's store entries answer for themselves.
     */
    fun recheck(): Boolean {
        val unchanged = savedPlaceId == null && state.value is PlaceDetailUiState.Loaded && repo.placeIsCurrent(homeId)
        if (!visible || unchanged) return false
        read(force = false)
        return true
    }

    /** Pull to refresh and Retry: read now, and say so if it fails. */
    fun refresh() = read(force = true, asked = true)

    fun pause() {
        if (!visible) return
        visible = false
        generation++
        readJob?.cancel()
        refreshing.value = false
        reading.value = false
        pulled = false
        if (allowsCopy()) return
        refreshNotice.value = null
        blank()
    }

    private fun blank() {
        repo.forgetPlace(homeId)
        state.value = PlaceDetailUiState.Loading
    }

    fun allowsCopy(): Boolean =
        savedPlaceId != null || homes.myHomesCopy()?.homes?.any {
            it.id == homeId && it.showsCopyBeforeRecheck
        } == true

    private fun current(version: Long): Boolean = visible && generation == version

    private fun read(
        force: Boolean,
        asked: Boolean = false,
    ) {
        if (!visible) return
        pulled = pulled || asked
        if (readJob?.isActive == true) {
            // A pull during a quiet read waits for that answer, with the indicator out.
            refreshing.value = pulled && state.value is PlaceDetailUiState.Loaded
            return
        }
        if (state.value !is PlaceDetailUiState.Loaded) state.value = firstFrame()
        refreshing.value = force && state.value is PlaceDetailUiState.Loaded
        reading.value = true
        val version = generation
        readJob =
            scope.launch {
                var stored = readAuthorized(force, version)
                if (current(version) && stored.dropped) stored = readAuthorized(true, version)
                if (!current(version)) return@launch
                refreshing.value = false
                reading.value = false
                val asked = pulled
                pulled = false
                refreshNotice.value = RefreshNotice(stored.fetchedAt, ::refresh).takeIf { saysFailed(stored, asked) }
                publish(stored)
            }
    }

    /** The stored copy this viewer may see before the server answers, else the placeholder. */
    private fun firstFrame(): PlaceDetailUiState {
        val stored =
            when {
                savedPlaceId == null ->
                    repo.placeCopy(homeId).takeIf { allowsCopy() && !sensitive && it.data?.nonResidentViewer == false }
                group == PlaceDetailGroup.TODAY -> savedPlaces.todayCopy(savedPlaceId)
                else -> savedPlaces.detailsCopy(savedPlaceId)
            }
        val data = stored?.data ?: return PlaceDetailUiState.Loading
        return PlaceDetailUiState.Loaded(data, stored.fetchedAt, stored.failure != null)
    }

    /**
     * A pull or Retry that failed says so (the iPhone shows a toast), as any failed read of a saved place does; otherwise
     * the line waits until the copy is past its max shown age (contract §3).
     */
    private fun saysFailed(
        stored: Stored<PlaceIntelligence>,
        asked: Boolean,
    ): Boolean =
        stored.showsRefreshFailure(StoreKind.PLACE) ||
            ((asked || savedPlaceId != null) && stored.data != null && stored.failure != null)

    private suspend fun readAuthorized(
        force: Boolean,
        version: Long,
    ): Stored<PlaceIntelligence> {
        if (savedPlaceId != null) return readSaved(savedPlaceId, force)
        val household = allowsCopy()
        if (!household) blank()
        return coroutineScope {
            // Where a request is certain it goes out with the list of homes, which decides whether its answer may show.
            val sure = force || !household || sensitive
            val place = if (sure) async { repo.placeStored(homeId, force = true, persist = household) } else null
            val access = homes.myHomesStored(force || !household)
            val keep = allowsCopy()
            val listed = access.data?.homes?.any { it.id == homeId }
            // Not one of their Homes: a claim in review on it reads the Home's public view, never kept on the phone.
            val claimed = listed == false && claimInReview(force)
            val refusal = if (claimed) null else access.refusalOf(homeId)
            when {
                access.dropped || !current(version) -> Stored<PlaceIntelligence>().also { place?.cancel() }
                refusal != null -> {
                    place?.cancel()
                    blank()
                    Stored(failure = refusal)
                }
                place != null && keep == household -> place.await()
                else -> {
                    // The list changed what this viewer may keep: the copy read under the old answer goes.
                    if (!keep) blank()
                    repo.placeStored(homeId, force = !keep, persist = keep)
                }
            }
        }
    }

    private suspend fun readSaved(
        id: String,
        force: Boolean,
    ): Stored<PlaceIntelligence> =
        if (group == PlaceDetailGroup.TODAY) savedPlaces.todayStored(id, force) else savedPlaces.detailsStored(id, force)

    /** My homes' claims (the kept copy unless [force]) have one in review on this Home. */
    private suspend fun claimInReview(force: Boolean): Boolean =
        homes.myClaimsStored(force).data?.claims?.any { it.homeId == homeId && it.isInReview } == true

    private fun publish(stored: Stored<PlaceIntelligence>) {
        val data = stored.data.takeUnless { (sensitive || !allowsCopy()) && stored.failure != null }
        when {
            data != null -> state.value = PlaceDetailUiState.Loaded(data, stored.fetchedAt, stored.failure != null)
            stored.failure.refusesStoredCopy -> state.value = failure(stored.failure)
            state.value !is PlaceDetailUiState.Loaded -> state.value = failure(stored.failure)
        }
    }

    private fun failure(error: NetworkError?): PlaceDetailUiState.Error =
        PlaceDetailUiState.Error(
            error?.displayMessage("Couldn't load this place.") ?: "Couldn't load this place.",
            denied = error is NetworkError.Forbidden,
        )
}

private fun pickupGuard(
    scope: CoroutineScope,
    session: HomeClaimSessionScope,
    appLock: AppLockManager,
    keyguard: KeyguardManager?,
): AuthenticatedDispatchGuard =
    AuthenticatedDispatchGuard { credentials ->
        scope.coroutineContext.ensureActive()
        session.requireCurrent()
        session.requireDispatchCredentials(credentials)
        scope.coroutineContext.ensureActive()
        check(!appLock.isLocked.value && keyguard?.isDeviceLocked == false)
    }
