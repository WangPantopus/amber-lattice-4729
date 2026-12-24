package app.pantopus.android.ui.screens.place.launch

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.PlacePendingStore
import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.geo.GeoSuggestion
import app.pantopus.android.data.api.models.place.PlacePreview
import app.pantopus.android.data.api.models.place.PlacePreviewStatus
import app.pantopus.android.data.api.models.place.PlaceReading
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.place.PlaceRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Drives the signed-out acquisition funnel (A1 → A2 → C0 → A6): the
 * address typeahead (keyless geo autocomplete), the anonymous T0 preview
 * (`/api/public/place`), and the non-US "coming to your region" branch.
 * The selected place is stashed ([PlacePendingStore]) so the wall can
 * save it after sign-up. Mirrors the iOS `PlaceLaunchViewModel`.
 */
@HiltViewModel
class PlaceLaunchViewModel
    @Inject
    constructor(
        private val repo: PlaceRepository,
        private val authRepository: AuthRepository,
    ) : ViewModel() {
        private val _step = MutableStateFlow<LaunchStep>(LaunchStep.Hero)
        val step: StateFlow<LaunchStep> = _step.asStateFlow()

        private val _query = MutableStateFlow("")
        val query: StateFlow<String> = _query.asStateFlow()

        private val _suggestions = MutableStateFlow<List<GeoSuggestion>>(emptyList())
        val suggestions: StateFlow<List<GeoSuggestion>> = _suggestions.asStateFlow()

        private val _loadingPreview = MutableStateFlow(false)
        val loadingPreview: StateFlow<Boolean> = _loadingPreview.asStateFlow()

        private var selected: GeoSuggestion? = null

        /** The address whose preview was asked for last: Try again asks for the same one, not for suggestions. */
        private var lookedUp: String? = null
        private val _error = MutableStateFlow<String?>(null)
        val error: StateFlow<String?> = _error.asStateFlow()
        private var lookupJob: Job? = null

        /** Pantopus AI's reading of the preview on screen (LOOKUPORDER 5.2); null until the Ask row is tapped. */
        private val _reading = MutableStateFlow<PlaceReadingState?>(null)
        val reading: StateFlow<PlaceReadingState?> = _reading.asStateFlow()
        private var readingJob: Job? = null
        private var autocompleteJob: Job? = null
        private val entryUserId = (authRepository.state.value as? AuthRepository.State.SignedIn)?.user?.id

        init {
            // This view model outlives the signed-in session (the funnel sits outside the nav graph), so
            // once someone signs in, the funnel starts over: the preview they carried in is already kept
            // for their account (PlacePendingStore), and after sign-out the next person on this device
            // must not see that address or carry it into their own account.
            viewModelScope.launch {
                var wasSignedIn: Boolean? = null
                authRepository.state.collect { state ->
                    val signedIn = state is AuthRepository.State.SignedIn
                    val currentUserId = (state as? AuthRepository.State.SignedIn)?.user?.id
                    val signedInAfterSignOut = signedIn && wasSignedIn == false
                    val entryAccountChanged = entryUserId != null && currentUserId != entryUserId
                    if (signedInAfterSignOut || entryAccountChanged) startOver()
                    wasSignedIn = signedIn
                }
            }
        }

        private fun startOver() {
            lookupJob?.cancel()
            clearReading()
            autocompleteJob?.cancel()
            selected = null
            lookedUp = null
            _query.value = ""
            _suggestions.value = emptyList()
            _error.value = null
            _loadingPreview.value = false
            _step.value = LaunchStep.Hero
        }

        fun onQueryChange(value: String) {
            _query.value = value
            autocompleteJob?.cancel()
            lookupJob?.cancel()
            _loadingPreview.value = false
            _error.value = null
            lookedUp = null
            if (selected?.label != value) selected = null
            val q = value.trim()
            // The addresses for the letters before stay until the new ones come, so the list doesn't blink.
            if (q.length < MIN_QUERY_LENGTH) {
                _suggestions.value = emptyList()
                return
            }
            autocompleteJob =
                viewModelScope.launch {
                    delay(AUTOCOMPLETE_DEBOUNCE_MS)
                    val r = repo.geoAutocomplete(q)
                    if (_query.value != value) return@launch
                    when (r) {
                        is NetworkResult.Success -> _suggestions.value = r.data.suggestions
                        // Out of suggestions for today (or everyone's are busy): a typed
                        // address still works through See your place.
                        is NetworkResult.Failure -> {
                            _suggestions.value = emptyList()
                            _error.value =
                                if (r.error.code == HTTP_TOO_MANY_REQUESTS) {
                                    "Address suggestions aren’t available right now. Type the full address, then tap See your place."
                                } else {
                                    "We couldn’t look up addresses. Please try again."
                                }
                        }
                    }
                }
        }

        fun select(suggestion: GeoSuggestion) {
            _query.value = suggestion.label
            _suggestions.value = emptyList()
            autocompleteJob?.cancel()
            selected = suggestion
            loadPreview(suggestion.label)
        }

        /** "See your place", and the keyboard's Go: the suggestion that says what was typed, else the words as typed. */
        fun seeTypedPlace() {
            val address = _query.value.trim()
            if (address.isEmpty() || _loadingPreview.value) return
            val typed = TypedWords(address)
            val match = selected?.takeIf { it.label == _query.value } ?: _suggestions.value.firstOrNull { typed.foundIn(it.label) }
            if (match != null) return select(match)
            autocompleteJob?.cancel()
            _suggestions.value = emptyList()
            loadPreview(address)
        }

        private fun loadPreview(address: String) {
            lookupJob?.cancel()
            clearReading()
            lookedUp = address
            _error.value = null
            _loadingPreview.value = true
            lookupJob =
                viewModelScope.launch {
                    when (val r = repo.publicPreview(address)) {
                        is NetworkResult.Success -> {
                            val preview = r.data
                            _step.value =
                                if (preview.status == PlacePreviewStatus.UNSUPPORTED_REGION) {
                                    LaunchStep.Region(preview.message ?: "Home features are coming to your region.")
                                } else {
                                    LaunchStep.Preview(preview, address)
                                }
                        }
                        // A 429 carries the server's own sentence: today's lookups are used,
                        // or lookups are busy.
                        is NetworkResult.Failure ->
                            _error.value =
                                if (r.error.code == HTTP_TOO_MANY_REQUESTS) {
                                    r.error.message
                                } else {
                                    "We couldn’t load this address. Please try again."
                                }
                    }
                    _loadingPreview.value = false
                }
        }

        fun retryPreview() {
            if (_loadingPreview.value) return
            lookedUp?.let(::loadPreview) ?: onQueryChange(_query.value)
        }

        /** Keeps the address on screen through sign-in: the suggestion picked, or the one typed in full and previewed. */
        fun prepareForAuth(): Boolean {
            val suggestion = selected?.takeIf { it.label == _query.value }
            val kept = if (suggestion != null) PlacePendingStore.stash(suggestion) else keepTyped()
            if (!kept) {
                _step.value = LaunchStep.Hero
                _error.value = "We couldn’t find that address. Check it, or choose it from the list."
            }
            return kept
        }

        private fun keepTyped(): Boolean {
            val shown = _step.value as? LaunchStep.Preview ?: return false
            if (shown.preview.status == PlacePreviewStatus.COULD_NOT_PLACE) return false
            val place = shown.preview.place
            // As the server read it ("616 NE 4th Ave, Camas, WA 98607"), or as typed when it only has the area.
            val region = listOfNotNull(place?.state, place?.zipcode).joinToString(" ").trim()
            val asRead = listOfNotNull(place?.address, place?.city, region).filter { it.isNotBlank() }.joinToString(", ")
            val label = if (place?.address.isNullOrBlank()) shown.address else asRead
            return PlacePendingStore.stashTyped(label, place?.latitude, place?.longitude)
        }

        /** The signed-in entry must not hand an unbound preview to another account. */
        fun prepareForSave(): Boolean {
            val currentUserId = (authRepository.state.value as? AuthRepository.State.SignedIn)?.user?.id
            if (entryUserId == null || currentUserId != entryUserId) {
                startOver()
                _error.value = "Your account changed. Reopen Saved places to continue."
                return false
            }
            if (!prepareForAuth()) return false
            if (PlacePendingStore.bind(entryUserId) == null) {
                PlacePendingStore.clear()
                _step.value = LaunchStep.Hero
                _error.value = "We couldn’t keep this preview. Please choose the address again."
                return false
            }
            return true
        }

        /**
         * The Ask row was tapped: the reading of the address as it was looked up. A reading in hand is kept; one
         * that failed is asked for again only on the next tap (no retry loop), and the row stays either way.
         */
        fun openReading(
            address: String,
            ticket: String?,
        ) {
            val current = _reading.value
            if (current is PlaceReadingState.Ready || current == PlaceReadingState.Loading) return
            _reading.value = PlaceReadingState.Loading
            readingJob =
                viewModelScope.launch {
                    val r = repo.publicReading(address, ticket)
                    val reading = (r as? NetworkResult.Success)?.data?.reading?.takeIf { it.isComplete }
                    _reading.value = if (reading != null) PlaceReadingState.Ready(reading) else PlaceReadingState.Failed
                }
        }

        private fun clearReading() {
            readingJob?.cancel()
            _reading.value = null
        }

        fun backToHero() {
            lookupJob?.cancel()
            clearReading()
            _loadingPreview.value = false
            PlacePendingStore.clear()
            _step.value = LaunchStep.Hero
        }

        private companion object {
            // Mapbox typeahead needs a few characters before it returns useful hits.
            const val MIN_QUERY_LENGTH = 3

            // Debounce keystrokes so we fire one autocomplete request per pause, not per key.
            const val AUTOCOMPLETE_DEBOUNCE_MS = 220L

            // The daily lookup limits and the busy answer (backend/middleware/rateLimiter.js).
            const val HTTP_TOO_MANY_REQUESTS = 429
        }
    }

sealed interface LaunchStep {
    data object Hero : LaunchStep

    /** [address] is the address as it was looked up; the home record page asks for the same one. */
    data class Preview(val preview: PlacePreview, val address: String) : LaunchStep

    data class Region(val message: String) : LaunchStep
}

/** The reading sheet's states: being written, written, or not available now (one sentence, no retry loop). */
sealed interface PlaceReadingState {
    data object Loading : PlaceReadingState

    data class Ready(val reading: PlaceReading) : PlaceReadingState

    data object Failed : PlaceReadingState
}
