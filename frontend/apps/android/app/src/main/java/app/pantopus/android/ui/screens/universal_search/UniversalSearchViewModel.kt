@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.universal_search

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSearchListing
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.universalsearch.UniversalSearchBusinessDto
import app.pantopus.android.data.api.models.universalsearch.UniversalSearchHomeDto
import app.pantopus.android.data.api.models.universalsearch.UniversalSearchPersonDto
import app.pantopus.android.data.api.models.universalsearch.UniversalSearchProfileDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.businessdiscovery.BusinessMapFeature
import app.pantopus.android.data.gigs.TaskSearchRepository
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.data.universalsearch.SearchItemsRepository
import app.pantopus.android.data.universalsearch.UniversalSearchRepository
import app.pantopus.android.ui.screens.businessmap.asOpening
import app.pantopus.android.ui.screens.businessmap.placeWords
import app.pantopus.android.ui.screens.gigs.GigsFeedViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject
import kotlin.math.roundToInt

/**
 * Render state for the universal-search surface. Mirrors the iOS
 * `UniversalSearchState`.
 */
sealed interface UniversalSearchUiState {
    /** No query yet (or under the 2-character threshold). */
    data object Idle : UniversalSearchUiState

    /** A fetch is in flight. */
    data object Loading : UniversalSearchUiState

    /**
     * At least one section came back with rows. [failedSources] lists
     * the "All"-tab sources that failed while others succeeded — they
     * render as inline notices instead of blanking the screen.
     */
    data class Loaded(
        val sections: List<UniversalSearchSection>,
        val failedSources: List<UniversalSearchKind> = emptyList(),
        /** "Items nearby" above the sections, or the whole Items tab; empty draws nothing. */
        val items: UniversalSearchItems = UniversalSearchItems(),
        /** The Tasks tab's own list. */
        val tasks: UniversalSearchTasks = UniversalSearchTasks(),
        /** More is on its way: other sources, or the answer to words typed since these rows came. */
        val searching: Boolean = false,
    ) : UniversalSearchUiState

    /**
     * Every source answered, none matched. [beaconsUnavailable] is true
     * when the Beacons source 404'd because the Identity Firewall gate
     * is off on this deployment.
     */
    data class Empty(
        val beaconsUnavailable: Boolean = false,
    ) : UniversalSearchUiState

    /** Nothing was found, and at least one source couldn't be read. */
    data class Error(
        val message: String,
    ) : UniversalSearchUiState
}

/**
 * S2 — Universal search across five backend surfaces. Mirrors RN
 * `src/app/discover.tsx:93-294`:
 *
 * - the query is debounced 300ms and the in-flight fetch is cancelled
 *   on every keystroke; what is on screen stays until the new answer,
 * - a query shorter than 2 characters returns to the idle prompt and
 *   issues no request (the backend 400s below 2 characters anyway),
 * - the "All" tab fans out to all five sources concurrently with
 *   `limit=5`; each source shows as it answers and fails independently
 *   (RN uses `Promise.allSettled`); a single-kind tab hits one source
 *   with `limit=20`, and Tasks reads on from there.
 *
 * The Beacons source (`GET api/identity/search`) sits behind the
 * Identity Firewall feature gate in `backend/app.js:357`. A 404 there
 * means "not mounted on this deployment", which must not blank the
 * screen — it is reported as unavailable, not as a failure.
 */
@HiltViewModel
class UniversalSearchViewModel
    @Inject
    constructor(
        private val repo: UniversalSearchRepository,
        private val things: SearchItemsRepository,
        private val tasks: TaskSearchRepository,
        private val businessMapFeature: BusinessMapFeature? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow<UniversalSearchUiState>(UniversalSearchUiState.Idle)
        val state: StateFlow<UniversalSearchUiState> = _state.asStateFlow()

        private val _query = MutableStateFlow("")
        val query: StateFlow<String> = _query.asStateFlow()

        private val _activeTab = MutableStateFlow(UniversalSearchTab.All)
        val activeTab: StateFlow<UniversalSearchTab> = _activeTab.asStateFlow()

        private val _offersItems = MutableStateFlow(false)

        /** The last search of everything found things to buy or book: the Items tab is there for the rest of them. */
        val offersItems: StateFlow<Boolean> = _offersItems.asStateFlow()

        /** The words [offersItems] was read for: other words on a tab that reads no items take the Items tab away. */
        private var offersItemsFor: String? = null

        private var searchJob: Job? = null
        private var opened = false

        /** The screen opened on [tab] with [words] typed already; once, so coming back to it finds it as it was left. */
        fun open(
            tab: UniversalSearchTab,
            words: String,
        ) {
            if (opened) return
            opened = true
            selectTab(tab)
            if (words.isNotBlank()) onQueryChange(words)
        }

        /**
         * Debounced search kicked on every keystroke. Cancels the
         * in-flight request first so a stale response can never
         * overwrite a newer one.
         */
        fun onQueryChange(text: String) {
            val trimmed = text.trim()
            val sameWords = trimmed == _query.value.trim()
            _query.value = text
            // A space at the end asks nothing new.
            if (sameWords) return
            searchJob?.cancel()
            if (trimmed.length < MIN_QUERY_LENGTH) {
                itemsOffered(false, null)
                _state.value = UniversalSearchUiState.Idle
                return
            }
            _state.value = (_state.value as? UniversalSearchUiState.Loaded)?.copy(searching = true) ?: UniversalSearchUiState.Loading
            val tab = _activeTab.value
            searchJob =
                viewModelScope.launch {
                    delay(DEBOUNCE_MS)
                    search(trimmed, tab)
                }
        }

        /**
         * Tab chip tap. Re-issues immediately (no debounce) when the
         * query already clears the threshold, matching RN's
         * `handleTabChange`.
         */
        fun selectTab(tab: UniversalSearchTab) {
            if (_activeTab.value == tab) return
            searchJob?.cancel()
            _activeTab.value = tab
            val trimmed = _query.value.trim()
            if (trimmed.length < MIN_QUERY_LENGTH) {
                _state.value = UniversalSearchUiState.Idle
                return
            }
            _state.value = UniversalSearchUiState.Loading
            searchJob = viewModelScope.launch { search(trimmed, tab) }
        }

        /** Clear button — empties the field and returns to the idle prompt. */
        fun clearQuery() {
            searchJob?.cancel()
            _query.value = ""
            itemsOffered(false, null)
            _state.value = UniversalSearchUiState.Idle
        }

        /** Retry wired to the error state's CTA and the inline notices. */
        fun refresh() {
            searchJob?.cancel()
            val trimmed = _query.value.trim()
            if (trimmed.length < MIN_QUERY_LENGTH) {
                _state.value = UniversalSearchUiState.Idle
                return
            }
            _state.value = UniversalSearchUiState.Loading
            val tab = _activeTab.value
            searchJob = viewModelScope.launch { search(trimmed, tab) }
        }

        /**
         * Immediate (non-debounced) fetch. The screen drives the
         * debounced [onQueryChange]; this is the seam tests exercise
         * directly.
         */
        suspend fun search(
            trimmed: String,
            tab: UniversalSearchTab,
        ) {
            val kind = tab.kind
            // A tab that reads no items can't say whether these words have any: what was found for other words is dropped.
            if (kind != null && offersItemsFor != trimmed) itemsOffered(false, null)
            when {
                kind == UniversalSearchKind.Task -> searchTasks(trimmed)
                kind != null -> searchSingleKind(trimmed, kind)
                tab == UniversalSearchTab.Items -> searchItems(trimmed)
                else -> searchAll(trimmed)
            }
        }

        private fun itemsOffered(
            offered: Boolean,
            words: String?,
        ) {
            _offersItems.value = offered
            offersItemsFor = words
        }

        private suspend fun searchItems(trimmed: String) {
            _state.value =
                when (val result = things.page(trimmed, page = 1)) {
                    is NetworkResult.Success -> {
                        val rows = result.data.items.orEmpty()
                        itemsOffered(rows.isNotEmpty(), trimmed)
                        val items = UniversalSearchItems(rows, result.data.total ?: rows.size, hasMore = result.data.hasMore == true)
                        if (rows.isEmpty()) {
                            UniversalSearchUiState.Empty()
                        } else {
                            UniversalSearchUiState.Loaded(
                                sections = emptyList(),
                                items = items,
                            )
                        }
                    }
                    is NetworkResult.Failure -> UniversalSearchUiState.Error(result.error.displayMessage(FALLBACK_ERROR))
                }
        }

        private suspend fun searchTasks(trimmed: String) {
            _state.value =
                when (val result = tasks.page(trimmed)) {
                    is NetworkResult.Success -> {
                        val found = result.data
                        val more = found.hasMorePages(offset = 0, limit = TaskSearchRepository.PAGE_SIZE)
                        val rows = found.gigs.map(GigsFeedViewModel::projectCard)
                        if (rows.isEmpty()) {
                            UniversalSearchUiState.Empty()
                        } else {
                            UniversalSearchUiState.Loaded(
                                sections = emptyList(),
                                tasks = UniversalSearchTasks(rows, nextOffset = rows.size, hasMore = more),
                            )
                        }
                    }
                    is NetworkResult.Failure -> UniversalSearchUiState.Error(result.error.displayMessage(FALLBACK_ERROR))
                }
        }

        /** The Tasks tab's end is near: its next page, as [moreItems]. */
        fun moreTasks() {
            val loaded = _state.value as? UniversalSearchUiState.Loaded ?: return
            val before = loaded.tasks
            if (_activeTab.value != UniversalSearchTab.Tasks || loaded.searching) return
            if (!before.hasMore || before.loadingMore) return
            _state.value = loaded.copy(tasks = before.copy(loadingMore = true))
            searchJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    val next =
                        when (val result = tasks.page(_query.value.trim(), offset = before.nextOffset)) {
                            is NetworkResult.Success -> {
                                val found = result.data
                                val more = found.hasMorePages(before.nextOffset, TaskSearchRepository.PAGE_SIZE)
                                UniversalSearchTasks(
                                    rows = (before.rows + found.gigs.map(GigsFeedViewModel::projectCard)).distinctBy { it.id },
                                    nextOffset = before.nextOffset + found.gigs.size,
                                    hasMore = found.gigs.isNotEmpty() && more,
                                )
                            }
                            is NetworkResult.Failure -> before.copy(missed = before.missed + 1)
                        }
                    _state.value = loaded.copy(tasks = next)
                }
        }

        /** The Items tab's end is near: its next page. A page that can't be read leaves the list as it is, to be asked for again. */
        fun moreItems() {
            val loaded = _state.value as? UniversalSearchUiState.Loaded ?: return
            val items = loaded.items
            if (_activeTab.value != UniversalSearchTab.Items || loaded.searching) return
            if (!items.hasMore || items.loadingMore) return
            val trimmed = _query.value.trim()
            val reading = loaded.copy(items = items.copy(loadingMore = true))
            _state.value = reading
            searchJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    val result = things.page(trimmed, items.page + 1)
                    // The words or the tab changed while it was read: this page belongs to a list that is gone.
                    val current = _query.value.trim() == trimmed && _activeTab.value == UniversalSearchTab.Items
                    if (!current || _state.value != reading) return@launch
                    _state.value =
                        when (result) {
                            is NetworkResult.Success ->
                                loaded.copy(
                                    items =
                                        items.copy(
                                            rows = (items.rows + result.data.items.orEmpty()).distinctBy { it.id },
                                            page = items.page + 1,
                                            hasMore = result.data.hasMore == true,
                                            missed = 0,
                                        ),
                                )
                            is NetworkResult.Failure -> loaded.copy(items = items.copy(missed = items.missed + 1))
                        }
                }
        }

        private suspend fun searchSingleKind(
            trimmed: String,
            kind: UniversalSearchKind,
        ) {
            _state.value =
                when (val outcome = fetch(kind, trimmed, SINGLE_TAB_LIMIT)) {
                    is SourceOutcome.Results ->
                        if (outcome.rows.isEmpty()) {
                            UniversalSearchUiState.Empty()
                        } else {
                            UniversalSearchUiState.Loaded(
                                sections = listOf(UniversalSearchSection(kind, outcome.rows)),
                            )
                        }
                    SourceOutcome.Unavailable ->
                        UniversalSearchUiState.Empty(
                            beaconsUnavailable = kind == UniversalSearchKind.Beacon,
                        )
                    is SourceOutcome.Failed -> UniversalSearchUiState.Error(outcome.message)
                }
        }

        /**
         * Every source at once, each shown as it answers; whether nothing was found, or nothing could be read, is only
         * said once all of them have. Until the first rows come the last answer stays on screen.
         */
        private suspend fun searchAll(trimmed: String) {
            val answers = mutableMapOf<UniversalSearchKind, SourceOutcome>()
            var items = UniversalSearchItems()
            coroutineScope {
                launch {
                    val found = things.few(trimmed)
                    val rows = found?.items.orEmpty()
                    itemsOffered(rows.isNotEmpty(), trimmed)
                    items = UniversalSearchItems(rows, found?.itemsTotal ?: rows.size)
                    showLanded(answers, items)
                }
                UniversalSearchKind.entries.forEach { kind ->
                    launch {
                        answers[kind] = fetch(kind, trimmed, FAN_OUT_LIMIT)
                        showLanded(answers, items)
                    }
                }
            }
            _state.value = allLanded(answers, items)
        }

        /** What came so far, when that is any rows: the rest is still on its way. */
        private fun showLanded(
            answers: Map<UniversalSearchKind, SourceOutcome>,
            items: UniversalSearchItems,
        ) {
            val sections = answers.sections()
            if (sections.isEmpty() && items.rows.isEmpty()) return
            _state.value = UniversalSearchUiState.Loaded(sections, answers.failed(), items, searching = true)
        }

        private fun allLanded(
            answers: Map<UniversalSearchKind, SourceOutcome>,
            items: UniversalSearchItems,
        ): UniversalSearchUiState {
            val sections = answers.sections()
            val failed = answers.failed()
            if (sections.isNotEmpty() || items.rows.isNotEmpty()) return UniversalSearchUiState.Loaded(sections, failed, items)
            // Nothing in the kinds that answered, but one couldn't be read: that isn't "nothing found".
            answers.values.filterIsInstance<SourceOutcome.Failed>().lastOrNull()?.let { return UniversalSearchUiState.Error(it.message) }
            return UniversalSearchUiState.Empty(beaconsUnavailable = answers[UniversalSearchKind.Beacon] == SourceOutcome.Unavailable)
        }

        /** In the order of [UniversalSearchKind], whichever answered first. */
        private fun Map<UniversalSearchKind, SourceOutcome>.sections(): List<UniversalSearchSection> =
            UniversalSearchKind.entries.mapNotNull { kind ->
                (this[kind] as? SourceOutcome.Results)?.rows?.takeIf { it.isNotEmpty() }?.let { UniversalSearchSection(kind, it) }
            }

        private fun Map<UniversalSearchKind, SourceOutcome>.failed(): List<UniversalSearchKind> =
            UniversalSearchKind.entries.filter { this[it] is SourceOutcome.Failed }

        private suspend fun fetch(
            kind: UniversalSearchKind,
            trimmed: String,
            limit: Int,
        ): SourceOutcome =
            when {
                // Launch cut: a kind hidden for the first launch is never searched.
                !kind.isLaunchAvailable -> SourceOutcome.Results(emptyList())
                else -> fetchSource(kind, trimmed, limit)
            }

        private suspend fun fetchSource(
            kind: UniversalSearchKind,
            trimmed: String,
            limit: Int,
        ): SourceOutcome =
            when (kind) {
                UniversalSearchKind.Task ->
                    tasks.page(trimmed, limit = limit).fold { body -> body.gigs.map { row -> projectTask(row) } }
                UniversalSearchKind.Person ->
                    repo.people(trimmed, limit).fold { body -> body.users.map { row -> projectPerson(row) } }
                UniversalSearchKind.Beacon ->
                    repo.profiles(trimmed, limit).fold { body ->
                        body.results
                            // RN `src/app/discover.tsx:151` drops non-Beacon rows.
                            .filter { row -> row.type == PUBLIC_PROFILE_TYPE }
                            .map { row -> projectBeacon(row) }
                    }
                UniversalSearchKind.Business -> {
                    val around = things.pointWithoutHome()
                    repo.businesses(
                        trimmed,
                        limit,
                        includeListings = businessMapFeature?.on?.value == true,
                        at = around,
                    ).fold { body ->
                        body.businesses.map { row -> projectBusiness(row) } +
                            body.listings.map { row -> projectBusinessListing(row, around) }
                    }
                }
                UniversalSearchKind.Home ->
                    repo.homes(trimmed, limit).fold { body -> body.homes.map { row -> projectHome(row) } }
            }

        /**
         * Map one repository result onto a [SourceOutcome]. A 404 on a
         * feature-gated route means "not mounted here" — never surface
         * that as an error banner over the sources that did answer.
         */
        private fun <T> NetworkResult<T>.fold(project: (T) -> List<UniversalSearchResult>): SourceOutcome =
            when (this) {
                is NetworkResult.Success -> SourceOutcome.Results(project(data))
                is NetworkResult.Failure ->
                    if (error is NetworkError.NotFound) {
                        SourceOutcome.Unavailable
                    } else {
                        SourceOutcome.Failed(error.displayMessage(FALLBACK_ERROR))
                    }
            }

        /** Outcome of one source. */
        private sealed interface SourceOutcome {
            data class Results(
                val rows: List<UniversalSearchResult>,
            ) : SourceOutcome

            data class Failed(
                val message: String,
            ) : SourceOutcome

            data object Unavailable : SourceOutcome
        }

        companion object {
            /**
             * Minimum characters before a request is issued. The backend
             * handlers reject anything shorter with a 400.
             */
            const val MIN_QUERY_LENGTH = 2

            /** Debounce window — matches RN `src/app/discover.tsx:270`. */
            const val DEBOUNCE_MS = 300L

            /** Per-source cap on the "All" tab, matching RN's `limit: 5`. */
            const val FAN_OUT_LIMIT = 5

            /** Per-source cap on a single-kind tab, matching RN's `limit: 20`. */
            const val SINGLE_TAB_LIMIT = 20

            private const val PUBLIC_PROFILE_TYPE = "public_profile"
            private const val FALLBACK_ERROR = "Couldn't search right now."

            /**
             * "Type N more characters to search." — mirrors RN's
             * `formatThresholdHint` (`src/utils/inputThreshold.ts`).
             * Null once the threshold is met, and while the field is
             * untouched.
             */
            fun thresholdHint(text: String): String? {
                val count = text.trim().length
                if (count <= 0 || count >= MIN_QUERY_LENGTH) return null
                val remaining = MIN_QUERY_LENGTH - count
                val unit = if (remaining == 1) "character" else "characters"
                return "Type $remaining more $unit to search."
            }

            /** `"City, ST"` — null when neither half is present. */
            fun locality(
                city: String?,
                state: String?,
            ): String? =
                listOfNotNull(city?.nonBlank(), state?.nonBlank())
                    .joinToString(", ")
                    .nonBlank()

            /** `$80` — RN renders `$` plus `Number(price).toFixed(0)`. */
            fun priceLabel(price: Double?): String? = price?.let { "$${it.roundToInt()}" }

            /**
             * Pull the Beacon handle out of the profile row's `href`,
             * falling back to the `@handle` subtitle then the row id.
             * Mirrors RN `beaconRouteFromProfile`
             * (`src/app/discover.tsx:44`).
             */
            fun beaconHandle(profile: UniversalSearchProfileDto): String {
                val href = profile.href.orEmpty()
                val fromHref =
                    when {
                        href.startsWith("/@") -> href.removePrefix("/@")
                        href.startsWith("/persona/") -> href.removePrefix("/persona/")
                        else -> ""
                    }.takeWhile { it != '/' && it != '?' && it != '#' }
                if (fromHref.isNotEmpty()) return fromHref
                val fromSubtitle = profile.subtitle.orEmpty().removePrefix("@")
                if (fromSubtitle.isNotEmpty()) return fromSubtitle
                return profile.id
            }

            /** Task row projection — RN `src/app/discover.tsx:119`. */
            fun projectTask(gig: GigDto): UniversalSearchResult =
                UniversalSearchResult(
                    id = gig.id,
                    kind = UniversalSearchKind.Task,
                    title = gig.title.nonBlank() ?: "Untitled Task",
                    subtitle = gig.category?.nonBlank(),
                    meta = priceLabel(gig.price),
                    imageUrl = gig.posterPhotoUrl?.nonBlank() ?: gig.posterIdentity()?.resolvedAvatarUrl(),
                    destination = UniversalSearchDestination.Task(gig.id),
                )

            /** Person row projection — RN `src/app/discover.tsx:134`. */
            fun projectPerson(user: UniversalSearchPersonDto): UniversalSearchResult =
                UniversalSearchResult(
                    id = user.id,
                    kind = UniversalSearchKind.Person,
                    title = user.name?.nonBlank() ?: MadeUpUsername.chosen(user.username) ?: "Someone nearby",
                    subtitle = MadeUpUsername.handle(user.username),
                    meta = locality(user.city, user.state),
                    imageUrl = user.profilePicture?.nonBlank(),
                    destination = UniversalSearchDestination.Person(user.id),
                )

            /** Beacon row projection — RN `src/app/discover.tsx:53`. */
            fun projectBeacon(profile: UniversalSearchProfileDto): UniversalSearchResult =
                UniversalSearchResult(
                    id = profile.id,
                    kind = UniversalSearchKind.Beacon,
                    title = profile.title?.nonBlank() ?: "Beacon",
                    subtitle = profile.subtitle?.nonBlank(),
                    meta = profile.meta?.nonBlank(),
                    imageUrl = profile.imageUrl?.nonBlank(),
                    destination = UniversalSearchDestination.Beacon(beaconHandle(profile)),
                )

            /** Business row projection — RN `src/app/discover.tsx:158`. */
            fun projectBusiness(business: UniversalSearchBusinessDto): UniversalSearchResult =
                UniversalSearchResult(
                    id = business.id,
                    kind = UniversalSearchKind.Business,
                    title = business.name?.nonBlank() ?: business.username?.nonBlank() ?: "Business",
                    subtitle = business.businessType?.nonBlank(),
                    meta = locality(business.city, business.state),
                    imageUrl = business.profilePictureUrl?.nonBlank(),
                    destination = UniversalSearchDestination.Business(business.id),
                )

            /** Catalog business listing projection: its card opens on the business map, [around] where the search looked. */
            fun projectBusinessListing(
                listing: BusinessSearchListing,
                around: ReinventedPoint? = null,
            ): UniversalSearchResult =
                UniversalSearchResult(
                    id = "listing:${listing.id}",
                    kind = UniversalSearchKind.Business,
                    title = listing.name.nonBlank() ?: "Business",
                    subtitle = listing.category?.nonBlank() ?: "Nearby business",
                    meta = placeWords(listing),
                    imageUrl = null,
                    destination = UniversalSearchDestination.BusinessListing(listing.asOpening(around)),
                )

            /** Home row projection — RN `src/app/discover.tsx:173`. */
            fun projectHome(home: UniversalSearchHomeDto): UniversalSearchResult =
                UniversalSearchResult(
                    id = home.id,
                    kind = UniversalSearchKind.Home,
                    title = home.name?.nonBlank() ?: home.address?.nonBlank() ?: "Home",
                    subtitle = home.homeType?.nonBlank(),
                    meta = locality(home.city, home.state),
                    imageUrl = home.owner?.profilePictureUrl?.nonBlank(),
                    destination = UniversalSearchDestination.Home(home.id),
                )

            private fun String.nonBlank(): String? = trim().takeIf { it.isNotEmpty() }
        }
    }
