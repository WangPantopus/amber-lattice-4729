@file:Suppress("LargeClass", "MagicNumber", "PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.gigs

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.AlreadyPostedDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigSavedSearchDto
import app.pantopus.android.data.api.models.gigs.GigsBrowseResponse
import app.pantopus.android.data.api.models.gigs.GigsFeedNearbyTrainDto
import app.pantopus.android.data.api.models.gigs.MagicPostBody
import app.pantopus.android.data.api.models.gigs.MagicPostGigDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.mayHaveArrived
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.gigs.GigDraftQueue
import app.pantopus.android.data.gigs.GigFormReply
import app.pantopus.android.data.gigs.GigFound
import app.pantopus.android.data.gigs.GigQueuedDraft
import app.pantopus.android.data.gigs.GigSavedSearchesRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.gigs.GigsV2Repository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.widget.WidgetSnapshotStore
import app.pantopus.android.data.widget.WidgetTaskSnapshot
import app.pantopus.android.ui.screens.compose.gig.GigComposeViewModel
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.DealSaver
import app.pantopus.android.ui.screens.deals.LiveDeal
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.util.Locale
import javax.inject.Inject

/**
 * Backs the Gigs feed (Hub → Gigs pillar).
 *
 * Two modes (P1.F): with no category scope and no structured filters the
 * feed renders the sectioned **browse** surface from `GET /api/gigs/browse`;
 * any category selection, filter, sort change, or "See all" drops to the
 * **flat** list from `GET /api/gigs`. Re-selecting the "All" chip returns
 * to browse.
 *
 * Also owns the radius suggestion ladder (P1.B), "Not interested" dismiss +
 * hide-category with undo (P1.D), and the realtime `gig:new` counter (P1.E).
 */
@HiltViewModel
@Suppress("LongParameterList")
class GigsFeedViewModel
    @Inject
    constructor(
        private val repo: GigsRepository,
        private val socket: SocketManager,
        private val authRepo: AuthRepository,
        private val location: LocationProvider,
        private val savedSearchesRepo: GigSavedSearchesRepository,
        private val draftQueue: GigDraftQueue,
        private val widgetSnapshots: WidgetSnapshotStore,
        private val networkMonitor: NetworkMonitor,
        /** Nearby Support Trains for the All / Support Trains scopes. */
        private val gigsV2Repo: GigsV2Repository,
        private val deals: DealsRepository? = null,
        private val switches: DealSwitches? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow<GigsFeedUiState>(GigsFeedUiState.Loading)
        val state: StateFlow<GigsFeedUiState> = _state.asStateFlow()

        private val _activeCategory = MutableStateFlow(GigsCategory.All)
        val activeCategory: StateFlow<GigsCategory> = _activeCategory.asStateFlow()

        /**
         * Feed-scope segment (All / Tasks / Support Trains). Defaults to
         * `Tasks` so the sectioned browse surface stays the landing frame;
         * `All` mixes nearby Support Trains into the flat list and
         * `SupportTrains` shows them alone (RN `gigs.tsx:126`).
         */
        private val _feedScope = MutableStateFlow(GigsFeedScope.Tasks)
        val feedScope: StateFlow<GigsFeedScope> = _feedScope.asStateFlow()

        /** Why the Support Trains read has nothing to show: no location, or a failed read. */
        private val _supportTrainsNotice = MutableStateFlow<SupportTrainsNotice?>(null)
        val supportTrainsNotice: StateFlow<SupportTrainsNotice?> = _supportTrainsNotice.asStateFlow()

        /**
         * Merged, newest-first render rows: gig cards plus (in the scopes
         * that include them) nearby Support Train rows.
         */
        private val _feedRows = MutableStateFlow<List<GigsFeedRow>>(emptyList())
        val feedRows: StateFlow<List<GigsFeedRow>> = _feedRows.asStateFlow()

        private val _activeSort = MutableStateFlow(GigsSort.Newest)
        val activeSort: StateFlow<GigsSort> = _activeSort.asStateFlow()

        private val _activeFilterCount = MutableStateFlow(0)
        val activeFilterCount: StateFlow<Int> = _activeFilterCount.asStateFlow()

        private val _filters = MutableStateFlow(GigFilterCriteria())
        val filters: StateFlow<GigFilterCriteria> = _filters.asStateFlow()

        /** P1.B — non-null when the slim "Search Y mi" banner should show. */
        private val _radiusSuggestion = MutableStateFlow<GigsRadiusSuggestion?>(null)
        val radiusSuggestion: StateFlow<GigsRadiusSuggestion?> = _radiusSuggestion.asStateFlow()

        /** P1.E — count of `gig:new` events from other users since the last load. */
        private val _newTaskCount = MutableStateFlow(0)
        val newTaskCount: StateFlow<Int> = _newTaskCount.asStateFlow()

        /** P1.D — transient toast (auto-dismissed by the screen after ~5s). */
        private val _toast = MutableStateFlow<GigsFeedToast?>(null)
        val toast: StateFlow<GigsFeedToast?> = _toast.asStateFlow()

        /** P6a — render state for the "Saved searches" manage sheet. */
        private val _savedSearches = MutableStateFlow<GigSavedSearchesUiState>(GigSavedSearchesUiState.Loading)
        val savedSearches: StateFlow<GigSavedSearchesUiState> = _savedSearches.asStateFlow()

        /** P6c — slim "N drafts waiting" banner; null while offline / queue empty. */
        private val _draftBanner = MutableStateFlow<GigsDraftBanner?>(null)
        val draftBanner: StateFlow<GigsDraftBanner?> = _draftBanner.asStateFlow()

        /**
         * Flat-list pagination — true when `GET /api/gigs` says another
         * page exists after the loaded window. Derived from the server
         * response (`pagination.hasMore` / `total`), never guessed when
         * the backend told us. Always false in browse mode.
         */
        private val _hasMore = MutableStateFlow(false)
        val hasMore: StateFlow<Boolean> = _hasMore.asStateFlow()

        /** Flat-list pagination — true while the next page is in flight. */
        private val _loadingMore = MutableStateFlow(false)
        val loadingMore: StateFlow<Boolean> = _loadingMore.asStateFlow()

        /** P6c — serialises banner "Post now" taps. */
        private var draftPosting = false

        /** A draft that was sent, got no answer, and may be there already: the person is asked before it goes out again. */
        private val _draftMaybeThere = MutableStateFlow<String?>(null)
        val draftMaybeThere: StateFlow<String?> = _draftMaybeThere.asStateFlow()

        init {
            // P6c — the banner appears only when back online with queued drafts.
            viewModelScope.launch {
                combine(draftQueue.drafts, networkMonitor.isOnline) { drafts, online ->
                    drafts
                        .filter(::isTheirs)
                        .takeIf { online && it.isNotEmpty() }
                        ?.let { GigsDraftBanner(count = it.size, title = it.first().title, id = it.first().id) }
                }.collect { _draftBanner.value = it }
            }
        }

        /** P6a — raw saved-search rows backing optimistic PATCH/DELETE + revert. */
        private var savedSearchDtos: List<GigSavedSearchDto> = emptyList()

        private var latitude: Double? = null
        private var longitude: Double? = null
        private var radiusMiles: Double = RADIUS_LADDER_MILES.first()
        private var loading = false

        /**
         * Bumped by every [fetch]: a newer query (chip, sort, filter, scope or
         * refresh) supersedes one still in flight instead of being dropped,
         * and a superseded response never writes state.
         */
        private var fetchGeneration = 0L

        /** Offset the next [loadMore] page starts at (rows already loaded). */
        private var nextOffset = 0

        /** P1.B — banner dismissed for this session (VM lifetime). */
        private var radiusSuggestionDismissed = false

        /** P1.F — sticky flat-list override after "See all" / sort change. */
        private var browseExited = false

        private var socketJob: Job? = null

        /** Last fetched gigs, kept so a filter change re-derives the
         * visible rows client-side without a refetch. */
        private var loadedGigs: List<GigDto> = emptyList()

        /** Last fetched nearby Support Trains (All / Support Trains scopes). */
        private var loadedTrains: List<SupportTrainRowContent> = emptyList()

        /** `published_at` epoch seconds per train id, for the merged sort. */
        private var trainSortKeys: Map<String, Long> = emptyMap()

        /** P1.D — original index + row of in-flight dismissals, for undo. */
        private val pendingDismissals = mutableMapOf<String, Pair<Int, GigDto>>()

        /** P1.D — rows removed per hidden category, for undo. */
        private val pendingCategoryHides = mutableMapOf<GigsCategory, List<IndexedValue<GigDto>>>()

        /** Wire location coordinates + radius before the first load. */
        fun configureLocation(
            latitude: Double?,
            longitude: Double?,
            radiusMiles: Double = RADIUS_LADDER_MILES.first(),
        ) {
            this.latitude = latitude
            this.longitude = longitude
            this.radiusMiles = radiusMiles
        }

        fun load() {
            subscribeToSocket()
            if (_state.value is GigsFeedUiState.Loaded || _state.value is GigsFeedUiState.BrowseLoaded) return
            fetch()
        }

        fun refresh() = fetch()

        /** Feed-scope chip tap. Re-selecting the active scope is a no-op. */
        fun selectScope(scope: GigsFeedScope) {
            if (_feedScope.value == scope) return
            _feedScope.value = scope
            if (!scope.includesGigs) {
                loadedGigs = emptyList()
                _hasMore.value = false
                nextOffset = 0
            }
            if (!scope.includesSupportTrains) {
                loadedTrains = emptyList()
                trainSortKeys = emptyMap()
            }
            fetch()
        }

        fun selectCategory(category: GigsCategory) {
            val reEntersBrowse = category == GigsCategory.All && browseExited
            if (_activeCategory.value == category && !reEntersBrowse) return
            _activeCategory.value = category
            // Tapping "All" again is the explicit path back into browse mode.
            if (category == GigsCategory.All) browseExited = false
            fetch()
        }

        fun selectSort(sort: GigsSort) {
            if (_activeSort.value == sort) return
            _activeSort.value = sort
            // Sort is a flat-list concept — choosing one exits browse mode
            // (same semantics as a section "See all").
            if (isBrowseMode()) browseExited = true
            fetch()
        }

        /**
         * P1.F — "See all" on a browse section / the "See all N tasks"
         * footer. Switches to the flat list with the section's sort.
         */
        fun exitBrowse(sort: GigsSort = _activeSort.value) {
            browseExited = true
            _activeSort.value = sort
            fetch()
        }

        /**
         * P0.4 — apply structured filters from the sheet. Server-expressible
         * dimensions (budget → `minPrice`/`maxPrice`, open-to-bids →
         * `pay_type=offers`, exactly-one schedule → `schedule_type`) ride
         * the refetch as query params; [rebuild] keeps only what the server
         * can't express client-side.
         */
        fun applyFilters(criteria: GigFilterCriteria) {
            _filters.value = criteria
            _activeFilterCount.value = criteria.activeCount
            fetch()
        }

        /** P1.F — Quick jobs "See all": exit browse into the flat list
         * filtered to the section's ≤ $100 budget band (mirrors iOS). */
        fun seeAllQuickJobs() {
            applyFilters(GigFilterCriteria(budgetUpper = QUICK_JOBS_BUDGET_CAP))
        }

        // MARK: - P1.B Radius suggestion

        /** Accept the suggestion: bump the radius to the next step + refetch. */
        fun acceptRadiusSuggestion() {
            val suggestion = _radiusSuggestion.value ?: return
            radiusMiles = suggestion.suggestedRadiusMiles
            _radiusSuggestion.value = null
            fetch()
        }

        /** Dismiss the banner for the rest of this session. */
        fun dismissRadiusSuggestion() {
            radiusSuggestionDismissed = true
            _radiusSuggestion.value = null
        }

        // MARK: - P1.D Dismiss / hide

        /**
         * "Not interested": optimistically drop the row, POST the
         * dismissal, and surface an undo toast. A failed POST restores the
         * row and flips the toast to an error.
         */
        fun dismissGig(gigId: String) {
            val index = loadedGigs.indexOfFirst { it.id == gigId }
            if (index < 0) return
            val gig = loadedGigs[index]
            pendingDismissals[gigId] = index to gig
            loadedGigs = loadedGigs.filterNot { it.id == gigId }
            rebuild()
            _toast.value =
                GigsFeedToast(
                    text = "Not interested — we'll show fewer like this.",
                    undo = GigsFeedUndo.Dismiss(gigId),
                )
            viewModelScope.launch {
                when (val result = repo.dismissGig(gigId)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure -> {
                        restoreDismissedGig(gigId)
                        _toast.value = GigsFeedToast(text = result.error.message, isError = true)
                    }
                }
            }
        }

        /** What a page opened from here has to say once it is closed. */
        fun say(
            text: String,
            isError: Boolean = false,
        ) {
            _toast.value = GigsFeedToast(text = text, isError = isError)
        }

        /** Undo a dismissal: DELETE the record + reinsert the row. */
        fun undoDismissGig(gigId: String) {
            if (pendingDismissals[gigId] == null) return
            restoreDismissedGig(gigId)
            _toast.value = null
            viewModelScope.launch { repo.undoDismissGig(gigId) }
        }

        /**
         * "Hide all <Category>": optimistically remove every row of the
         * category, POST hidden-categories, undo restores via DELETE.
         */
        fun hideCategory(category: GigsCategory) {
            if (category == GigsCategory.All) return
            val removed =
                loadedGigs
                    .withIndex()
                    .filter { GigsCategory.fromBackendKey(it.value.category) == category }
            if (removed.isEmpty()) return
            pendingCategoryHides[category] = removed
            val removedIds = removed.map { it.value.id }.toSet()
            loadedGigs = loadedGigs.filterNot { it.id in removedIds }
            rebuild()
            _toast.value =
                GigsFeedToast(
                    text = "All ${category.label} tasks hidden.",
                    undo = GigsFeedUndo.HideCategory(category),
                )
            viewModelScope.launch {
                when (val result = repo.hideCategory(category.key)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure -> {
                        restoreHiddenCategory(category)
                        _toast.value = GigsFeedToast(text = result.error.message, isError = true)
                    }
                }
            }
        }

        /** Undo a category hide: DELETE hidden-categories/{category} + reinsert. */
        fun undoHideCategory(category: GigsCategory) {
            if (pendingCategoryHides[category] == null) return
            restoreHiddenCategory(category)
            _toast.value = null
            viewModelScope.launch { repo.unhideCategory(category.key) }
        }

        /** Route a toast's undo action. */
        fun undo(undo: GigsFeedUndo) {
            when (undo) {
                is GigsFeedUndo.Dismiss -> undoDismissGig(undo.gigId)
                is GigsFeedUndo.HideCategory -> undoHideCategory(undo.category)
            }
        }

        fun dismissToast() {
            _toast.value = null
        }

        // MARK: - P6a Saved searches + alerts

        /**
         * "Save this search": apply [criteria] (the sheet's working state)
         * and POST it with the active category chip, the viewing
         * coordinate, and the current radius. The backend dedupes
         * identical criteria onto the existing row (re-enabling notify) —
         * both outcomes surface through the feed toast.
         */
        fun saveSearch(criteria: GigFilterCriteria) {
            if (criteria != _filters.value) applyFilters(criteria)
            val lat = latitude
            val lng = longitude
            if (lat == null || lng == null) {
                _toast.value = GigsFeedToast(text = "Turn on location to save searches.", isError = true)
                return
            }
            val body =
                criteria.toSavedSearchBody(
                    category = _activeCategory.value,
                    // The feed's search field opens the separate Gig Search
                    // surface, so there is no inline query to carry here.
                    search = null,
                    latitude = lat,
                    longitude = lng,
                    radiusMiles = radiusMiles,
                )
            viewModelScope.launch {
                when (val result = savedSearchesRepo.create(body)) {
                    is NetworkResult.Success -> {
                        _toast.value =
                            GigsFeedToast(
                                text =
                                    if (result.data.deduped == true) {
                                        "Already saved — alerts re-enabled"
                                    } else {
                                        "Search saved — we'll alert you"
                                    },
                            )
                    }
                    is NetworkResult.Failure -> {
                        _toast.value = GigsFeedToast(text = result.error.message, isError = true)
                    }
                }
            }
        }

        /** Manage sheet open / retry: fetch the caller's saved searches. */
        fun loadSavedSearches() {
            _savedSearches.value = GigSavedSearchesUiState.Loading
            viewModelScope.launch {
                when (val result = savedSearchesRepo.list()) {
                    is NetworkResult.Success -> {
                        savedSearchDtos = result.data.searches
                        rebuildSavedSearches()
                    }
                    is NetworkResult.Failure -> {
                        _savedSearches.value = GigSavedSearchesUiState.Error(result.error.displayMessage("Couldn't load saved searches."))
                    }
                }
            }
        }

        /** Notify switch: optimistic flip, PATCH, revert on failure. */
        fun setSavedSearchNotify(
            id: String,
            notify: Boolean,
        ) {
            val previous = savedSearchDtos
            if (previous.none { it.id == id }) return
            savedSearchDtos = previous.map { if (it.id == id) it.copy(notify = notify) else it }
            rebuildSavedSearches()
            viewModelScope.launch {
                when (val result = savedSearchesRepo.update(id, notify = notify)) {
                    is NetworkResult.Success -> {
                        savedSearchDtos = savedSearchDtos.map { if (it.id == id) result.data.search else it }
                        rebuildSavedSearches()
                    }
                    is NetworkResult.Failure -> {
                        savedSearchDtos = previous
                        rebuildSavedSearches()
                        _toast.value = GigsFeedToast(text = result.error.message, isError = true)
                    }
                }
            }
        }

        /** Trash tap: optimistic removal, DELETE, reinsert on failure. */
        fun deleteSavedSearch(id: String) {
            val previous = savedSearchDtos
            if (previous.none { it.id == id }) return
            savedSearchDtos = previous.filterNot { it.id == id }
            rebuildSavedSearches()
            viewModelScope.launch {
                when (val result = savedSearchesRepo.delete(id)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure -> {
                        savedSearchDtos = previous
                        rebuildSavedSearches()
                        _toast.value = GigsFeedToast(text = result.error.message, isError = true)
                    }
                }
            }
        }

        private fun rebuildSavedSearches() {
            _savedSearches.value =
                if (savedSearchDtos.isEmpty()) {
                    GigSavedSearchesUiState.Empty
                } else {
                    GigSavedSearchesUiState.Loaded(savedSearchDtos.map { projectSavedSearch(it) })
                }
        }

        // MARK: - P6c Offline draft queue

        /**
         * Banner "Post now": sends a waiting draft, the oldest unless one is named, as the composer does. It leaves the list once
         * its task is there, and stays otherwise. One that got no answer before is asked about first; [evenIfThere] is the
         * person's own yes where nobody can know.
         */
        fun postPendingDraft(
            id: String? = null,
            evenIfThere: Boolean = false,
        ) {
            _draftMaybeThere.value = null
            if (draftPosting) return
            val draft = (if (id == null) oldestDraft() else draftQueue.drafts.value.firstOrNull { it.id == id && isTheirs(it) }) ?: return
            val body = GigComposeViewModel.bodyFromQueuedDraft(draft)
            if (body == null) {
                // Stale snapshot (e.g. scheduled start passed) — keep it
                // so the user can discard deliberately.
                _toast.value =
                    GigsFeedToast(text = "Draft can't be posted — its schedule may have passed.", isError = true)
                return
            }
            draftPosting = true
            viewModelScope.launch {
                if (evenIfThere || !holdsBack(draft)) send(draft, body)
                draftPosting = false
            }
        }

        fun leaveDraft() {
            _draftMaybeThere.value = null
        }

        private suspend fun send(
            draft: GigQueuedDraft,
            body: MagicPostBody,
        ) {
            // Kept before it goes out: the app may be closed before the answer is here.
            val sent = draft.withReply(draft.reply ?: GigFormReply.Waiting)
            draftQueue.update(sent)
            when (val result = repo.magicPost(body)) {
                is NetworkResult.Success ->
                    result.data.alreadyPosted?.let { onDraftPostedBefore(draft, result.data.gig, it) }
                        ?: onDraftReceived(draft, result.data.gig.id)
                is NetworkResult.Failure ->
                    if (result.error.mayHaveArrived) {
                        gotNoAnswer(sent)
                    } else {
                        draftQueue.update(draft)
                        _toast.value = GigsFeedToast(text = result.error.message, isError = true)
                    }
            }
        }

        /** True when it mustn't simply be sent: its task is there, or the person is asked first. */
        private suspend fun holdsBack(draft: GigQueuedDraft): Boolean {
            val reply = draft.reply
            if (reply == null || reply == GigFormReply.NotThere) return false
            val found = if (reply == GigFormReply.Waiting) askPosted(draft) else GigFound.Unknown
            if (found is GigFound.Posted) onDraftPostedBefore(draft, found.gig, found.before)
            if (found is GigFound.Unknown) _draftMaybeThere.value = draft.id
            return found !is GigFound.SafeToSend
        }

        private suspend fun gotNoAnswer(draft: GigQueuedDraft) {
            when (val found = askPosted(draft)) {
                is GigFound.Posted -> onDraftPostedBefore(draft, found.gig, found.before)
                GigFound.SafeToSend -> _toast.value = GigsFeedToast(text = POST_NOT_THERE, isError = true, retries = draft.id)
                GigFound.Unknown -> _toast.value = GigsFeedToast(text = POST_UNCONFIRMED, isError = true)
            }
        }

        /** Asks whether the draft's task is there, and keeps what was said with the draft. */
        private suspend fun askPosted(draft: GigQueuedDraft): GigFound {
            val id = draft.form[GigDraftQueue.REQUEST_ID] as? String ?: return GigFound.Unknown
            val check = repo.askPosted(id, draft.reply)
            draftQueue.update(draft.withReply(check.reply))
            return check.found
        }

        /** Its answer never came the first time: the task is there, and only instructions that are still missing follow. */
        private suspend fun onDraftPostedBefore(
            draft: GigQueuedDraft,
            gig: MagicPostGigDto,
            before: AlreadyPostedDto,
        ) {
            draftQueue.remove(draft.id)
            val saved = gig.status != "open" || saveInstructions(draft, gig.id, ifMissing = true)
            _toast.value =
                GigsFeedToast(
                    text = if (saved) before.notice else "${before.notice} $INSTRUCTIONS_LEFT",
                    opens = GigsFeedOpen(gig.id, edits = before.canEdit),
                )
            fetch()
        }

        /** A task ID confirms receipt. Visibility and alert delivery are separate decisions. */
        private suspend fun onDraftReceived(
            draft: GigQueuedDraft,
            gigId: String,
        ) {
            if (gigId.isBlank()) {
                _toast.value = GigsFeedToast(text = POST_UNCONFIRMED, isError = true)
                return
            }
            draftQueue.remove(draft.id)
            val saved = saveInstructions(draft, gigId)
            _toast.value =
                GigsFeedToast(
                    text = if (saved) "Task received. Check My tasks for updates." else INSTRUCTIONS_UNCONFIRMED,
                    isError = !saved,
                )
            fetch()
        }

        private fun isTheirs(draft: GigQueuedDraft): Boolean = GigComposeViewModel.isTheirs(draft, switches?.account)

        private fun oldestDraft(): GigQueuedDraft? = draftQueue.drafts.value.firstOrNull(::isTheirs)

        /** What the draft asked Pantopus to do starts only now, with the task. True when there was nothing to save, too. */
        private suspend fun saveInstructions(
            draft: GigQueuedDraft,
            gigId: String,
            ifMissing: Boolean = false,
        ): Boolean {
            val terms = GigComposeViewModel.instructionsFrom(draft) ?: return true
            val saver = deals?.takeIf { switches?.dealsOn?.value == true }?.let(::DealSaver) ?: return false
            val live = if (ifMissing) saver.liveOn(gigId) else LiveDeal.None
            return live is LiveDeal.On || (live is LiveDeal.None && saver.save(DealRole.Poster, terms, gigId) is DealSaved.Done)
        }

        /** Banner "Discard": drop the oldest queued draft. */
        fun discardPendingDraft() {
            val draft = oldestDraft() ?: return
            draftQueue.remove(draft.id)
        }

        private fun restoreDismissedGig(gigId: String) {
            val (index, gig) = pendingDismissals.remove(gigId) ?: return
            loadedGigs =
                loadedGigs.toMutableList().also {
                    it.add(index.coerceAtMost(it.size), gig)
                }
            rebuild()
        }

        private fun restoreHiddenCategory(category: GigsCategory) {
            val removed = pendingCategoryHides.remove(category) ?: return
            loadedGigs =
                loadedGigs.toMutableList().also { list ->
                    removed.forEach { (index, gig) -> list.add(index.coerceAtMost(list.size), gig) }
                }
            rebuild()
        }

        // MARK: - P1.E Realtime new-task counter

        /** Banner tap: clear the counter + refetch. */
        fun refreshFromNewTasksBanner() {
            _newTaskCount.value = 0
            fetch()
        }

        private fun subscribeToSocket() {
            if (socketJob != null) return
            socketJob =
                viewModelScope.launch {
                    socket.eventsOf(GIG_NEW_EVENT).collect { json ->
                        onGigNewEvent(posterId = json.optString("userId").takeIf { it.isNotEmpty() })
                    }
                }
        }

        /** Count a broadcast unless the viewer posted the gig themselves. */
        internal fun onGigNewEvent(posterId: String?) {
            if (posterId != null && posterId == currentUserId()) return
            _newTaskCount.value += 1
        }

        private fun currentUserId(): String? = (authRepo.state.value as? AuthRepository.State.SignedIn)?.user?.id

        // MARK: - Fetch

        /**
         * Browse mode: the Tasks-only feed scope, "All" category, no
         * structured filters, no See-all override. RN gates the section
         * feed the same way (`gigs.tsx:292-298`).
         */
        private fun isBrowseMode(): Boolean =
            _feedScope.value == GigsFeedScope.Tasks &&
                _activeCategory.value == GigsCategory.All &&
                _activeFilterCount.value == 0 &&
                !browseExited

        private fun fetch() {
            val generation = ++fetchGeneration
            loading = true
            _newTaskCount.value = 0
            val browse = isBrowseMode()
            val keepsContent =
                (browse && _state.value is GigsFeedUiState.BrowseLoaded) ||
                    (!browse && _state.value is GigsFeedUiState.Loaded)
            if (!keepsContent) {
                _state.value = if (browse) GigsFeedUiState.BrowseLoading else GigsFeedUiState.Loading
            }
            viewModelScope.launch {
                try {
                    ensureLocation()
                    if (generation != fetchGeneration) return@launch
                    fetchNearbySupportTrains(generation)
                    if (generation != fetchGeneration) return@launch
                    when {
                        browse && latitude != null && longitude != null -> fetchBrowse(generation)
                        _feedScope.value.includesGigs -> fetchFlat(generation = generation)
                        else -> {
                            // Support-Trains-only scope: no gig request at all.
                            _hasMore.value = false
                            nextOffset = 0
                            rebuild()
                        }
                    }
                } finally {
                    if (generation == fetchGeneration) loading = false
                }
            }
        }

        /**
         * Nearby Support Trains for the scopes that show them. Best-effort:
         * a failure just leaves the train rows empty (RN swallows it too,
         * `gigs.tsx:234-238`).
         */
        private suspend fun fetchNearbySupportTrains(generation: Long) {
            val lat = latitude
            val lng = longitude
            if (!_feedScope.value.includesSupportTrains || lat == null || lng == null) {
                loadedTrains = emptyList()
                trainSortKeys = emptyMap()
                _supportTrainsNotice.value = if (_feedScope.value.includesSupportTrains) SupportTrainsNotice.NoLocation else null
                return
            }
            val result =
                gigsV2Repo.nearbySupportTrains(
                    latitude = lat,
                    longitude = lng,
                    radiusMeters = radiusMiles * METERS_PER_MILE,
                    limit = GigsV2Repository.DEFAULT_NEARBY_LIMIT,
                )
            if (generation != fetchGeneration) return
            when (result) {
                is NetworkResult.Success -> {
                    val trains = result.data.supportTrains
                    loadedTrains = trains.map { projectSupportTrain(it) }
                    trainSortKeys = trains.associate { it.supportTrainId to epochSeconds(it.publishedAt) }
                    _supportTrainsNotice.value = null
                }
                is NetworkResult.Failure -> {
                    loadedTrains = emptyList()
                    trainSortKeys = emptyMap()
                    _supportTrainsNotice.value = SupportTrainsNotice.Failed
                }
            }
        }

        /** Resolve a coordinate once (cached → fresh); [configureLocation] overrides. */
        private suspend fun ensureLocation() {
            if (latitude != null && longitude != null) return
            val coordinate = location.cachedCoordinate() ?: location.requestCurrent()
            if (coordinate != null) {
                latitude = coordinate.latitude
                longitude = coordinate.longitude
            }
        }

        /** P1.F — sectioned browse fetch. Radius omitted ⇒ server default (~100 mi). */
        private suspend fun fetchBrowse(generation: Long) {
            val lat = latitude ?: return fetchFlat(generation = generation)
            val lng = longitude ?: return fetchFlat(generation = generation)
            // The radius ladder is a flat-list concept — drop any stale banner.
            _radiusSuggestion.value = null
            // The sectioned frame renders its own rows.
            _feedRows.value = emptyList()
            // Browse is a fixed sectioned surface — the backend caps each
            // section server-side, so there is nothing to page through.
            _hasMore.value = false
            nextOffset = 0
            val result = repo.browse(lat, lng)
            if (generation != fetchGeneration) return
            when (result) {
                is NetworkResult.Success -> {
                    val content = projectBrowse(result.data)
                    _state.value =
                        if (content.isEmpty) {
                            GigsFeedUiState.Empty(radiusMiles = radiusMiles)
                        } else {
                            GigsFeedUiState.BrowseLoaded(content)
                        }
                    // P6c — refresh the home-screen widget snapshot.
                    writeWidgetSnapshot(
                        with(result.data.sections) { bestMatches + newToday + urgent + highPaying + quickJobs },
                    )
                }
                is NetworkResult.Failure -> {
                    _state.value = GigsFeedUiState.Error(result.error.displayMessage("Couldn't load Gigs."))
                }
            }
        }

        /**
         * One page of `GET /api/gigs`. [append] `false` replaces the loaded
         * window (first page / refresh); `true` is the infinite-scroll
         * continuation and never downgrades the screen to `Error`.
         */
        private suspend fun fetchFlat(
            offset: Int = 0,
            append: Boolean = false,
            generation: Long,
        ) {
            val category = _activeCategory.value
            val sort = _activeSort.value
            val criteria = _filters.value
            when (
                val result =
                    repo.list(
                        category = category.key.takeIf { category != GigsCategory.All },
                        sort = sort.key,
                        latitude = latitude,
                        longitude = longitude,
                        radiusMiles = radiusMiles,
                        limit = PAGE_SIZE,
                        offset = offset,
                        minPrice =
                            criteria.budgetLower
                                .toDouble()
                                .takeIf { criteria.budgetLower > GigFilterCriteria.BUDGET_MIN },
                        maxPrice =
                            criteria.budgetUpper
                                .toDouble()
                                // BUDGET_MAX is the "$500+" no-ceiling handle.
                                .takeIf { criteria.budgetUpper < GigFilterCriteria.BUDGET_MAX },
                        scheduleType = criteria.schedules.singleOrNull()?.backendValue,
                        payType = if (criteria.openToBids) OFFERS_PAY_TYPE else null,
                        includeRemote = criteria.serverIncludeRemote,
                        deadline = criteria.serverDeadline,
                        maxDistanceMeters = criteria.serverMaxDistanceMeters,
                        taskArchetype = criteria.serverTaskArchetype,
                    )
            ) {
                is NetworkResult.Success -> {
                    if (generation != fetchGeneration) return
                    loadedGigs =
                        if (append) {
                            val seen = loadedGigs.mapTo(mutableSetOf()) { it.id }
                            loadedGigs + result.data.gigs.filterNot { it.id in seen }
                        } else {
                            result.data.gigs
                        }
                    if (!append) {
                        pendingDismissals.clear()
                        pendingCategoryHides.clear()
                    }
                    _hasMore.value = result.data.hasMorePages(offset = offset, limit = PAGE_SIZE)
                    nextOffset = offset + result.data.gigs.size
                    rebuild()
                    // The radius ladder reacts to the first page only — a
                    // thin page 3 says nothing about the search width.
                    if (!append) updateRadiusSuggestion()
                    // P6c — refresh the home-screen widget snapshot.
                    writeWidgetSnapshot(loadedGigs)
                }
                is NetworkResult.Failure -> {
                    if (generation != fetchGeneration) return
                    if (append) {
                        // Keep the rows already on screen; stop the footer
                        // retrying in a loop and surface what happened.
                        _hasMore.value = false
                        _toast.value =
                            GigsFeedToast(
                                text = result.error.displayMessage("Couldn't load more tasks."),
                                isError = true,
                            )
                    } else {
                        _state.value = GigsFeedUiState.Error(result.error.displayMessage("Couldn't load Gigs."))
                    }
                }
            }
        }

        /**
         * Infinite scroll — appends the next [PAGE_SIZE] window once the
         * list footer scrolls into view. No-op in browse mode, while
         * another fetch is running, or once the server says there is
         * nothing left.
         */
        fun loadMore() {
            if (loading || _loadingMore.value || !_hasMore.value) return
            if (_state.value !is GigsFeedUiState.Loaded) return
            _loadingMore.value = true
            val generation = fetchGeneration
            viewModelScope.launch {
                try {
                    fetchFlat(offset = nextOffset, append = true, generation = generation)
                } finally {
                    _loadingMore.value = false
                }
            }
        }

        /**
         * P6c — project the fetched gigs into the "Tasks near me" widget
         * snapshot (max 10, deduped). The store broadcasts the widget
         * update itself; failures must never break the feed.
         */
        private fun writeWidgetSnapshot(gigs: List<GigDto>) {
            runCatching {
                widgetSnapshots.write(
                    gigs
                        .distinctBy { it.id }
                        .take(WidgetSnapshotStore.MAX_TASKS)
                        .map { gig ->
                            val card = projectCard(gig)
                            WidgetTaskSnapshot(
                                id = card.id,
                                title = card.title,
                                price = card.price,
                                distance = card.distanceLabel,
                                categoryKey = card.category.key,
                            )
                        },
                )
            }
        }

        /**
         * Client-side residual filtering over the fetched page: multi-
         * category, multi-schedule intersection, and posted-within (the
         * backend has no posted-within param). The server-applied
         * dimensions re-check harmlessly.
         */
        private fun rebuild() {
            val now = Instant.now().epochSecond
            val visible = loadedGigs.filter { _filters.value.matches(it, now) }
            val rows =
                (
                    visible.map { gig ->
                        GigsFeedRow.Gig(projectCard(gig), epochSeconds(gig.createdAt))
                    } +
                        loadedTrains.map { train ->
                            GigsFeedRow.SupportTrain(train, trainSortKeys[train.id] ?: 0L)
                        }
                ).sortedByDescending { it.sortKey }
            _feedRows.value = rows
            _state.value =
                if (rows.isEmpty()) {
                    GigsFeedUiState.Empty(radiusMiles = radiusMiles)
                } else {
                    GigsFeedUiState.Loaded(rows = visible.map { projectCard(it) })
                }
        }

        /**
         * P1.B — after a flat load: fewer than [RADIUS_SUGGESTION_THRESHOLD]
         * visible rows with no active filters suggests the next radius
         * ladder step (1 → 3 → 5 → 10 mi cap).
         */
        private fun updateRadiusSuggestion() {
            val visibleCount =
                when (val current = _state.value) {
                    is GigsFeedUiState.Loaded -> current.rows.size
                    is GigsFeedUiState.Empty -> 0
                    else -> return
                }
            val nextRadius = RADIUS_LADDER_MILES.firstOrNull { it > radiusMiles }
            val shouldSuggest =
                nextRadius != null &&
                    visibleCount < RADIUS_SUGGESTION_THRESHOLD &&
                    _activeFilterCount.value == 0 &&
                    !radiusSuggestionDismissed
            _radiusSuggestion.value =
                if (shouldSuggest && nextRadius != null) {
                    GigsRadiusSuggestion(
                        visibleCount = visibleCount,
                        currentRadiusMiles = radiusMiles,
                        suggestedRadiusMiles = nextRadius,
                    )
                } else {
                    null
                }
        }

        // MARK: - Projection

        /** P1.F — DTO sections → render-only [GigsBrowseContent]. */
        internal fun projectBrowse(response: GigsBrowseResponse): GigsBrowseContent =
            GigsBrowseContent(
                bestMatches = response.sections.bestMatches.take(VERTICAL_SECTION_LIMIT).map { projectCard(it) },
                urgent = response.sections.urgent.map { projectRailCard(it) },
                newToday = response.sections.newToday.take(VERTICAL_SECTION_LIMIT).map { projectCard(it) },
                highPaying = response.sections.highPaying.map { projectRailCard(it) },
                quickJobs = response.sections.quickJobs.take(VERTICAL_SECTION_LIMIT).map { projectCard(it) },
                clusters =
                    response.sections.clusters.mapNotNull { cluster ->
                        val count = cluster.count ?: 0
                        if (cluster.category.isNullOrEmpty() || count <= 0) {
                            null
                        } else {
                            GigsBrowseClusterChip(
                                category = GigsCategory.fromBackendKey(cluster.category),
                                count = count,
                            )
                        }
                    },
                totalActive = response.totalActive ?: 0,
            )

        companion object {
            private const val POST_UNCONFIRMED = "We couldn’t confirm the post. Check My tasks before posting again."
            private const val POST_NOT_THERE = "We couldn’t confirm the post. Your draft is saved."
            private const val INSTRUCTIONS_LEFT = "We couldn’t confirm your instructions."
            private const val INSTRUCTIONS_UNCONFIRMED = "Task received. We couldn’t confirm your instructions."

            /** P0.4 — `pay_type` wire value for the open-to-bids filter. */
            private const val OFFERS_PAY_TYPE = "offers"

            /** P1.E — global broadcast emitted on gig creation (`backend/routes/gigs.js:1080`). */
            internal const val GIG_NEW_EVENT = "gig:new"

            /** P1.B — radius ladder; the last entry is the cap. */
            internal val RADIUS_LADDER_MILES = listOf(1.0, 3.0, 5.0, 10.0)

            /** P1.B — suggest widening when fewer rows than this load. */
            internal const val RADIUS_SUGGESTION_THRESHOLD = 3

            /** P1.F — vertical sections cap at three rows. */
            internal const val VERTICAL_SECTION_LIMIT = 3

            /**
             * Rows requested per `GET /api/gigs` page. Mirrors iOS
             * `GigsFeedViewModel.pageSize`.
             */
            internal const val PAGE_SIZE = 20

            private const val METERS_PER_MILE = 1_609.344

            /** Metres in a mile as RN's SupportTrainRow rounds it. */
            private const val SUPPORT_TRAIN_METERS_PER_MILE = 1609.0

            /**
             * ISO-8601 timestamp → epoch seconds for the merged-row sort.
             * Rows without a parseable timestamp sink to the bottom.
             */
            internal fun epochSeconds(timestamp: String?): Long {
                if (timestamp.isNullOrBlank()) return 0L
                return runCatching { Instant.parse(timestamp).epochSecond }.getOrElse { 0L }
            }

            /**
             * Nearby-RPC row → render content. Mirrors RN
             * `components/gig-browse/SupportTrainRow.tsx`.
             */
            internal fun projectSupportTrain(dto: GigsFeedNearbyTrainDto): SupportTrainRowContent {
                val distance = dto.distanceMeters?.let { supportTrainDistanceLabel(it) }
                val age = agoLabel(dto.publishedAt)
                val city = dto.city?.takeIf { it.isNotBlank() }
                val state = dto.state?.takeIf { it.isNotBlank() }
                val area =
                    when {
                        city != null && state != null -> "$city, $state"
                        else -> city ?: state
                    }
                val open = dto.openSlotsCount ?: 0
                val slots = if (open > 0) "$open open slot${if (open == 1) "" else "s"}" else "View schedule"
                return SupportTrainRowContent(
                    id = dto.supportTrainId,
                    title = dto.title?.trim()?.takeIf { it.isNotEmpty() } ?: "Support Train",
                    metaLine = listOfNotNull(distance, age).joinToString(" · "),
                    subtitle = area?.let { "$it · $slots" } ?: slots,
                )
            }

            /** Metres → "820m" / "1.2mi" (RN `formatDistanceMeters`). */
            internal fun supportTrainDistanceLabel(meters: Double): String? {
                if (!meters.isFinite()) return null
                if (meters < SUPPORT_TRAIN_METERS_PER_MILE) return "${kotlin.math.round(meters).toInt()}m"
                return String.format(Locale.US, "%.1fmi", meters / SUPPORT_TRAIN_METERS_PER_MILE)
            }

            /**
             * `GigDto` → render-only [GigCardContent]. Exposed on the
             * companion so the Gig Search surface projects identical rows
             * without duplicating the meta / price / distance formatting.
             */
            fun projectCard(gig: GigDto): GigCardContent {
                val category = GigsCategory.fromBackendKey(gig.category)
                val distance = distanceLabel(resolvedDistanceMiles(gig))
                val age = agoLabel(gig.createdAt)
                val meta = listOfNotNull(distance, age).joinToString(" · ")
                return GigCardContent(
                    id = gig.id,
                    category = category,
                    metaLine = meta,
                    title = gig.title,
                    body = gig.description.orEmpty(),
                    price = priceLabel(gig.price, gig.payType),
                    bidCount = gig.bidCount ?: 0,
                    distanceLabel = distance,
                    isUrgent = gig.isUrgent == true,
                    priceStyle = gig.priceStyle,
                )
            }

            /** P1.F — Quick jobs section budget ceiling (matches the
             * backend's quick-jobs banding). */
            const val QUICK_JOBS_BUDGET_CAP = 100f

            /**
             * P6a — `GigSavedSearchDto` → manage-sheet row. The stored
             * name wins; the derived [savedSearchLabel] is the fallback
             * title and the summary when it adds information.
             */
            fun projectSavedSearch(dto: GigSavedSearchDto): GigSavedSearchRowContent {
                val derived =
                    savedSearchLabel(
                        categoryLabel =
                            dto.category
                                ?.takeIf { it.isNotBlank() }
                                ?.let { GigsCategory.fromBackendKey(it).label },
                        search = dto.search,
                        minPrice = dto.minPrice,
                        maxPrice = dto.maxPrice,
                        scheduleLabel = savedScheduleLabel(dto.scheduleType),
                        openToBids = dto.payType == OFFERS_PAY_TYPE,
                        radiusMiles = dto.radiusMiles,
                    )
                val title = dto.name?.takeIf { it.isNotBlank() } ?: derived
                return GigSavedSearchRowContent(
                    id = dto.id,
                    title = title,
                    summary = derived.takeIf { it != title },
                    savedAgo = ageLabel(dto.createdAt)?.let { if (it == "now") "Saved just now" else "Saved $it ago" },
                    notify = dto.notify != false,
                )
            }

            /** Stored `schedule_type` → display label ("asap" / "today" have no feed bucket). */
            private fun savedScheduleLabel(raw: String?): String? {
                if (raw.isNullOrBlank()) return null
                return when (raw.lowercase(Locale.US)) {
                    "asap" -> "ASAP"
                    else ->
                        GigScheduleFilter.fromBackendKey(raw)?.label
                            ?: raw.replaceFirstChar { it.uppercase(Locale.US) }
                }
            }

            /** P1.F — `GigDto` → horizontal rail card (urgent / high paying). */
            fun projectRailCard(gig: GigDto): GigRailCardContent =
                GigRailCardContent(
                    id = gig.id,
                    category = GigsCategory.fromBackendKey(gig.category),
                    title = gig.title,
                    price = priceLabel(gig.price, gig.payType),
                    distanceLabel = distanceLabel(resolvedDistanceMiles(gig)),
                    bidCount = gig.bidCount ?: 0,
                    imageUrl = gig.firstImage,
                    priceStyle = gig.priceStyle,
                )

            /** Spatial-RPC rows carry `distance_meters`; list rows `distance_miles`. */
            private fun resolvedDistanceMiles(gig: GigDto): Double? = gig.distanceMiles ?: gig.distanceMeters?.let { it / METERS_PER_MILE }

            private fun priceLabel(
                price: Double?,
                payType: String?,
            ): String {
                if (price == null) return "—"
                val base =
                    if (price % 1.0 == 0.0) {
                        "$${price.toInt()}"
                    } else {
                        String.format(Locale.US, "$%.2f", price)
                    }
                return when (payType) {
                    "hourly" -> "$base / hr"
                    "per_session" -> "$base / session"
                    "per_walk" -> "$base / walk"
                    "per_visit" -> "$base / visit"
                    else -> base
                }
            }

            private fun distanceLabel(miles: Double?): String? {
                if (miles == null) return null
                return when {
                    miles < 0.1 -> "< 0.1mi"
                    miles < 10 -> String.format(Locale.US, "%.1fmi", miles)
                    else -> "${miles.toInt()}mi"
                }
            }

            /** "3m ago", or "just now" under a minute (never "now ago"). */
            private fun agoLabel(iso: String?): String? = ageLabel(iso)?.let { if (it == "now") "just now" else "$it ago" }

            private fun ageLabel(iso: String?): String? {
                if (iso.isNullOrEmpty()) return null
                return runCatching {
                    val instant = Instant.parse(iso)
                    val seconds = Duration.between(instant, Instant.now()).seconds
                    when {
                        seconds < 60 -> "now"
                        seconds < 3_600 -> "${seconds / 60}m"
                        seconds < 86_400 -> "${seconds / 3_600}h"
                        seconds < 604_800 -> "${seconds / 86_400}d"
                        else -> "${seconds / 604_800}w"
                    }
                }.getOrNull()
            }
        }
    }

private val GigQueuedDraft.reply: GigFormReply?
    get() = GigFormReply.entries.firstOrNull { it.name == form[GigDraftQueue.REPLY] }

private fun GigQueuedDraft.withReply(reply: GigFormReply?): GigQueuedDraft = copy(form = form + (GigDraftQueue.REPLY to reply?.name))
