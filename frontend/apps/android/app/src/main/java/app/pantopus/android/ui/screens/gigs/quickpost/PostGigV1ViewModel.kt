@file:Suppress("MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.gigs.quickpost

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.geo.GeoResolveRequest
import app.pantopus.android.data.api.models.geo.GeoSuggestion
import app.pantopus.android.data.api.models.geo.NormalizedAddress
import app.pantopus.android.data.api.models.gigs.CreateGigBody
import app.pantopus.android.data.api.models.gigs.CreateGigLocation
import app.pantopus.android.data.api.models.gigs.GigBidDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigItemDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GeoApi
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.ui.screens.compose.gig.GigComposeCategory
import app.pantopus.android.ui.screens.compose.gig.GigEngagementMode
import app.pantopus.android.ui.screens.compose.gig.GigHoldCard
import app.pantopus.android.ui.screens.compose.gig.GigTaskLength
import app.pantopus.android.ui.screens.compose.gig.GigTypicalPrice
import app.pantopus.android.ui.screens.compose.gig.Includes
import app.pantopus.android.ui.screens.compose.gig.IncludesUi
import app.pantopus.android.ui.screens.compose.gig.changedFrom
import app.pantopus.android.ui.screens.compose.gig.following
import app.pantopus.android.ui.screens.compose.gig.toPicks
import app.pantopus.android.ui.screens.compose.gig.typicalPrice
import app.pantopus.android.ui.screens.gigs.GigsCategory
import app.pantopus.android.ui.screens.gigs.again.PublicTaskStart
import app.pantopus.android.ui.screens.gigs.again.startedWith
import app.pantopus.android.ui.screens.gigs.checkout.GigPaymentIdentitySource
import app.pantopus.android.ui.screens.gigs.gigInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.UUID
import javax.inject.Inject

/** The older bidding's price types, only for editing a task posted that way; a new task uses [GigEngagementMode]. */
enum class PostGigV1PriceType(
    val label: String,
    val unitLabel: String?,
) {
    Flat("Flat", "flat"),
    Hourly("Hourly", "/ hr"),

    // Posts `pay_type` "offers" with price 0: helpers suggest a price.
    Free("Open to offers", null),
}

enum class PostGigV1PhotoTone { Sofa, Stairs, Street, Neutral }

/** P0.2 — per-tile upload lifecycle for the photo grid. */
enum class PostGigV1PhotoStatus { Uploading, Failed, Uploaded }

data class PostGigV1Photo(
    val id: String,
    val tone: PostGigV1PhotoTone,
    /** P0.2 — upload state; sample/preview tiles default to uploaded. */
    val status: PostGigV1PhotoStatus = PostGigV1PhotoStatus.Uploaded,
    /** P0.2 — backend URL once the upload lands; rides `attachments`. */
    val url: String? = null,
)

/**
 * `cancellation_policy` — the three values `createGigSchema` /
 * `updateGigSchema` accept (`backend/routes/gigs.js:438` / `:649`).
 * Labels + blurbs mirror the backend's `CANCELLATION_POLICIES` table
 * (`gigs.js:541`) so the picker states the real rule.
 */
enum class PostGigV1CancellationPolicy(
    val wire: String,
    val label: String,
    val blurb: String,
) {
    Flexible("flexible", "Flexible", "Free cancellation anytime before work starts."),
    Standard("standard", "Standard", "Free within 1 hour of acceptance. After that, 5% fee."),
    Strict("strict", "Strict", "Free within 10 minutes of acceptance. 10% fee after."),
    ;

    companion object {
        fun fromWire(value: String?): PostGigV1CancellationPolicy = entries.firstOrNull { it.wire == value } ?: Standard
    }
}

/**
 * One errand / shopping line item (`Gig.items` jsonb). Mirrors RN's
 * `TaskItem` (`gig/_components/useGigForm.ts:68`).
 */
data class PostGigV1Item(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "",
    val notes: String = "",
    val budgetCap: String = "",
    val preferredStore: String = "",
) {
    val isEmpty: Boolean
        get() = name.isBlank() && notes.isBlank() && budgetCap.isBlank() && preferredStore.isBlank()
}

/**
 * The address a task is posted at: a suggestion resolved by
 * `POST /api/geo/resolve`, or (edit mode) the task's own stored point.
 */
data class PostGigV1Place(
    val address: String,
    val latitude: Double,
    val longitude: Double,
    val city: String? = null,
    val state: String? = null,
    val zip: String? = null,
)

data class PostGigV1Form(
    val category: GigsCategory = GigsCategory.All,
    /**
     * Edit only: the task's category as stored. An edit keeps it unless the
     * owner picks a new one; one these chips don't list (web has more, e.g.
     * "Other") shows by name with no chip selected.
     */
    val storedCategory: String? = null,
    val title: String = "",
    val description: String = "",
    val price: String = "",
    val priceType: PostGigV1PriceType = PostGigV1PriceType.Flat,
    /** New task: the way of posting the person chose; null keeps the one its category opens on. */
    val chosenWay: GigEngagementMode? = null,
    /** New task: how long it will take; null until one is chosen. */
    val length: GigTaskLength? = null,
    /** New task: the card a Need now task is held on. */
    val holdCard: GigHoldCard? = null,
    /** What the job must include (`gig_scope`); null: not asked, or a task from before that keeps its own. */
    val includes: Includes? = null,
    /** Edit only: how the task's price works, as the server says it. A task keeps the way it was posted. */
    val priceStyle: String? = null,
    val scheduledAt: LocalDateTime = LocalDateTime.now().plusDays(1),
    val location: String = "",
    /** Set once [location] is a picked suggestion (or the edited task's unchanged address); typing clears it. */
    val place: PostGigV1Place? = null,
    val photos: List<PostGigV1Photo> = emptyList(),
    // A13.8 P5 — the fields RN's editor has always carried.
    val cancellationPolicy: PostGigV1CancellationPolicy = PostGigV1CancellationPolicy.Standard,
    val isUrgent: Boolean = false,
    /** Comma-separated, exactly like RN's single text input. */
    val tags: String = "",
    /** Optional "must be done by" date. A quiet edit can also clear it. */
    val deadline: LocalDateTime? = null,
    /** Hours. A quiet edit can clear the previous duration. */
    val estimatedDuration: String = "",
    val items: List<PostGigV1Item> = emptyList(),
) {
    /** Trimmed, non-empty, capped at the schema's five. */
    val parsedTags: List<String>
        get() =
            tags
                .split(",")
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .take(PostGigV1SampleData.MAX_TAGS)

    /** How a new task is posted (docs/product/gigs-set-prices). */
    val way: GigEngagementMode
        get() = chosenWay ?: GigEngagementMode.opensOn(GigComposeCategory.fromRawKey(category.key))

    /** RN keeps only items with a name (`useGigForm.ts:346`). */
    val validItems: List<PostGigV1Item>
        get() = items.filter { it.name.isNotBlank() }

    val hasAnyInput: Boolean
        get() =
            category != GigsCategory.All ||
                title.isNotBlank() ||
                description.isNotBlank() ||
                price.isNotBlank() ||
                priceType != PostGigV1PriceType.Flat ||
                chosenWay != null ||
                length != null ||
                location.isNotBlank() ||
                photos.isNotEmpty() ||
                cancellationPolicy != PostGigV1CancellationPolicy.Standard ||
                isUrgent ||
                tags.isNotBlank() ||
                deadline != null ||
                estimatedDuration.isNotBlank() ||
                items.any { !it.isEmpty }
}

enum class PostGigV1Field { Category, Title, Description, Price, DateTime, Location, EstimatedDuration }

data class PostGigV1ValidationError(
    val field: PostGigV1Field,
    val message: String,
)

sealed interface PostGigV1UiState {
    data object Loading : PostGigV1UiState

    data object Empty : PostGigV1UiState

    data class Content(
        val form: PostGigV1Form = PostGigV1Form(),
        val validationErrors: List<PostGigV1ValidationError> = emptyList(),
        val isSubmitting: Boolean = false,
        val postedGigId: String? = null,
        /** Address suggestions for the location field (`GET /api/geo/autocomplete`). */
        val addressSuggestions: List<GeoSuggestion> = emptyList(),
        val isFindingAddress: Boolean = false,
        val addressSearchError: String? = null,
        /** New task: the typical range for its kind and length; null when there is none to show. */
        val typicalPrice: GigTypicalPrice? = null,
        /** What a job of this kind can include; null while the switch is off. */
        val includes: IncludesUi? = null,
    ) : PostGigV1UiState {
        /** P0.2 — true while any photo upload is still in flight. */
        val hasUploadsInFlight: Boolean = form.photos.any { it.status == PostGigV1PhotoStatus.Uploading }
        val canAttemptSubmit: Boolean = !isSubmitting && !hasUploadsInFlight
        val isPostEnabled: Boolean = canAttemptSubmit && (form.hasAnyInput || validationErrors.isNotEmpty())
    }

    data class FatalError(
        val message: String,
    ) : PostGigV1UiState
}

sealed interface PostGigV1Event {
    data object CloseEditor : PostGigV1Event

    data class Posted(
        val gigId: String,
    ) : PostGigV1Event
}

@HiltViewModel
class PostGigV1ViewModel
    @Inject
    constructor(
        private val repo: GigsRepository,
        private val filesRepo: FilesRepository,
        private val geoApi: GeoApi,
        savedStateHandle: SavedStateHandle,
        private val identities: GigPaymentIdentitySource,
        private val deals: DealsRepository? = null,
    ) : ViewModel() {
        /**
         * A13.8 P4 — edit mode. Set via the `gigs/quick-post?editGigId=…`
         * route variant; the form prefills from `GET /api/gigs/{id}` and
         * submit PATCHes instead of POSTing.
         */
        private val editGigId: String? = savedStateHandle.get<String>(EDIT_GIG_ID_KEY)

        /** Drives the "Edit gig" title + "Save" CTA on the shell. */
        val isEditMode: Boolean = editGigId != null
        val quietEdit: Boolean = isEditMode && savedStateHandle.get<Boolean>(QUIET_EDIT_KEY) == true

        private val _state =
            MutableStateFlow<PostGigV1UiState>(
                if (editGigId == null) PostGigV1UiState.Content() else PostGigV1UiState.Loading,
            )
        val state: StateFlow<PostGigV1UiState> = _state.asStateFlow()

        private val _pendingEvent = MutableStateFlow<PostGigV1Event?>(null)
        val pendingEvent: StateFlow<PostGigV1Event?> = _pendingEvent.asStateFlow()

        // Stashed so a post failure can flip to FatalError yet restore the
        // filled form on retry (mirrors iOS, where the form survives .error).
        private var lastForm: PostGigV1Form? = null

        // Keep the original values while the form is open, including across a failed save.
        private var original: GigDto? = null
        private var loadedForm: PostGigV1Form? = null

        private var addressJob: Job? = null
        private var includesJob: Job? = null
        private var addressRevision = 0
        private var typicalPriceJob: Job? = null

        // P0.2 — picked-photo bytes (for retry) + per-tile upload jobs.
        private val pendingPhotoBytes = mutableMapOf<String, PostGigV1PickedPhoto>()
        private val uploadJobs = mutableMapOf<String, Job>()

        private val editSession = editGigId?.let { identities.scopeMarker() }

        init {
            if (editGigId != null) {
                viewModelScope.launch {
                    identities.changes.collect {
                        if (!sameSession()) {
                            lastForm = null
                            original = null
                            loadedForm = null
                            _state.value = PostGigV1UiState.Loading
                            cancelAddressSearch()
                            includesJob?.cancel()
                            uploadJobs.values.toList().forEach { it.cancel() }
                            pendingPhotoBytes.clear()
                            _pendingEvent.value = PostGigV1Event.CloseEditor
                        }
                    }
                }
                loadForEdit(editGigId)
            }
        }

        private fun sameSession(): Boolean = editSession == null || identities.scopeMarker() == editSession

        fun acknowledgeEvent() {
            _pendingEvent.value = null
        }

        fun retry() {
            if (!sameSession()) return
            val stashed = lastForm
            // P4 — a failed edit-mode *load* has no stashed form: re-fetch
            // instead of dropping the user into a blank create form.
            if (stashed == null && editGigId != null) {
                _state.value = PostGigV1UiState.Loading
                loadForEdit(editGigId)
                return
            }
            _state.value = PostGigV1UiState.Content(form = stashed ?: PostGigV1Form())
            lastForm = null
        }

        fun startFromEmpty() {
            _state.value = PostGigV1UiState.Content()
        }

        fun preselectCategoryIfNeeded(category: GigsCategory) {
            updateContent { content ->
                if (content.form.category != GigsCategory.All || category == GigsCategory.All) {
                    content
                } else {
                    content.copy(form = content.form.copy(category = category))
                }
            }
        }

        /** The work of a request that came to nothing, to review and post: once, when the form opens. */
        fun startFrom(start: PublicTaskStart) {
            updateForm { it.startedWith(start) }
            start.includes?.let { rows ->
                choseIncludes = true
                ownRows += rows.map { it.key }
            }
            GigTaskLength.nearest(start.minutes?.let { it / MINUTES_IN_HOUR })?.let(::selectLength)
            loadIncludes()
        }

        fun updateCategory(category: GigsCategory) {
            updateForm { it.copy(category = category) }
            fetchTypicalPrice()
            loadIncludes()
        }

        // MARK: - What the job includes (docs/product/deal-agent, section 3)

        private var choseIncludes = false

        /** The rows that were tapped here; the others follow the task's words. */
        private val ownRows = mutableSetOf<String>()

        /** The kind of work whose list is on show: it stays while the same kind is read again for newer words. */
        private var includesOf: String? = null

        /** The kind's own list. A new task starts with what its words name; an edited one with what it asks for now. */
        fun loadIncludes() {
            val source = deals ?: return
            val form = (_state.value as? PostGigV1UiState.Content)?.form ?: return
            val category = form.categoryForBody()
            if (!DealSwitches.isScopeOn || category == null) return
            includesJob?.cancel()
            val again = includesOf == category
            if (!again) updateContent { it.copy(includes = IncludesUi()) }
            includesJob =
                viewModelScope.launch {
                    val reply = (source.requirements(category, "${form.title}. ${form.description}") as? NetworkResult.Success)?.data
                    if (reply == null && again) return@launch
                    includesOf = category.takeIf { reply != null }
                    updateContent { content ->
                        if (reply == null) return@updateContent content.copy(includes = IncludesUi(failed = true))
                        val list = IncludesUi(reply.items, reply.max)
                        val known = reply.items.map { it.key }.toSet()
                        val now = content.form.includes
                        // An edited task from before the list isn't given one unless its owner chooses it.
                        val picks =
                            when {
                                isEditMode -> now?.filterKeys { it in known }
                                choseIncludes -> now.orEmpty().following(list, ownRows)
                                else -> list.named
                            }
                        content.copy(includes = list, form = content.form.copy(includes = picks))
                    }
                }
        }

        fun updateIncludes(picks: Includes) {
            choseIncludes = true
            ownRows += picks.changedFrom((_state.value as? PostGigV1UiState.Content)?.form?.includes.orEmpty())
            updateForm { it.copy(includes = picks) }
        }

        // MARK: - The price step of a new task

        fun selectWay(way: GigEngagementMode) {
            updateForm { it.copy(chosenWay = way) }
        }

        fun selectLength(length: GigTaskLength) {
            updateForm { it.copy(length = length) }
            fetchTypicalPrice()
        }

        fun setHoldCard(card: GigHoldCard?) {
            updateForm { it.copy(holdCard = card) }
        }

        /** The range under the price, for this kind of job and length, near its address when it has one. */
        private fun fetchTypicalPrice() {
            typicalPriceJob?.cancel()
            updateContent { it.copy(typicalPrice = null) }
            val form = (_state.value as? PostGigV1UiState.Content)?.form ?: return
            if (isEditMode || form.length == null) return
            typicalPriceJob =
                viewModelScope.launch {
                    val category = GigComposeCategory.fromRawKey(form.category.key)
                    val text = repo.typicalPrice(category, form.length, form.place?.latitude, form.place?.longitude)
                    updateContent { it.copy(typicalPrice = text) }
                }
        }

        fun updateTitle(title: String) {
            updateForm { it.copy(title = title) }
        }

        /** The words are written: rows they name are ticked, but for those that somebody has tapped. */
        fun wordsWritten() {
            if (!isEditMode) loadIncludes()
        }

        fun updateDescription(description: String) {
            updateForm {
                it.copy(description = description.take(PostGigV1SampleData.DESCRIPTION_MAX_LENGTH))
            }
        }

        fun updatePrice(price: String) {
            updateForm {
                // P4 — the field is disabled for Free; guard against stray edits.
                if (it.priceType == PostGigV1PriceType.Free) {
                    it
                } else {
                    it.copy(price = price.filter { char -> char.isDigit() || char == '.' })
                }
            }
        }

        fun updatePriceType(type: PostGigV1PriceType) {
            updateForm {
                it.copy(priceType = type, price = if (type == PostGigV1PriceType.Free) "" else it.price)
            }
        }

        fun updateScheduledAt(date: LocalDateTime) {
            val span = original?.windowLength()
            updateForm { form ->
                // Move a deadline that closes this window. Leave any independently chosen deadline alone.
                val deadline =
                    if (span != null && form.deadline == form.scheduledAt.plusElapsed(span)) date.plusElapsed(span) else form.deadline
                form.copy(scheduledAt = date, deadline = deadline)
            }
        }

        /**
         * Typing replaces the picked address, so the task needs a suggestion
         * again. Searches as Add Home does: 3+ characters after a 300 ms
         * pause, since every lookup is a billed geocoding call.
         */
        fun updateLocation(location: String) {
            val current = _state.value as? PostGigV1UiState.Content ?: return
            if (location == current.form.location) return
            val restored = loadedForm?.place?.takeIf { it.address == location }
            updateForm { it.copy(location = location, place = restored) }
            if (restored != null) cancelAddressSearch() else searchAddresses(location)
        }

        fun retryAddressSearch() {
            val current = _state.value as? PostGigV1UiState.Content ?: return
            searchAddresses(current.form.location)
        }

        /**
         * Resolve a picked suggestion (`POST /api/geo/resolve`) into the
         * point and city/state/zip the task is saved with.
         */
        fun selectAddress(suggestion: GeoSuggestion) {
            val current = _state.value as? PostGigV1UiState.Content ?: return
            if (current.addressSuggestions.none { it.suggestionId == suggestion.suggestionId }) return
            cancelAddressSearch(keepSuggestions = true)
            val revision = addressRevision
            updateContent { it.copy(isFindingAddress = true) }
            addressJob =
                viewModelScope.launch {
                    val result = safeApiCall { geoApi.resolve(GeoResolveRequest(suggestion.suggestionId)) }
                    if (revision != addressRevision) return@launch
                    val place = (result as? NetworkResult.Success)?.data?.normalized?.toPlace(fallbackAddress = suggestion.label)
                    if (place == null) {
                        updateContent {
                            it.copy(isFindingAddress = false, addressSearchError = "Couldn't load that address. Try again.")
                        }
                        return@launch
                    }
                    updateContent { content ->
                        content.copy(
                            form = content.form.copy(location = suggestion.label, place = place),
                            validationErrors = content.validationErrors.filterNot { it.field == PostGigV1Field.Location },
                            addressSuggestions = emptyList(),
                            isFindingAddress = false,
                        )
                    }
                    fetchTypicalPrice()
                }
        }

        /**
         * Favors addresses near this point (the person's home, to about a kilometer; latitude to longitude), set by the
         * screen (FASTVERIFY section 11). Null searches as before.
         */
        var addressSearchArea: Pair<Double, Double>? = null

        private fun searchAddresses(text: String) {
            val query = text.trim()
            // The addresses for the letters before stay until the new ones come, so the list doesn't blink.
            cancelAddressSearch(keepSuggestions = query.length >= MIN_ADDRESS_QUERY_LENGTH)
            if (query.length < MIN_ADDRESS_QUERY_LENGTH) return
            val revision = addressRevision
            updateContent { it.copy(isFindingAddress = true) }
            addressJob =
                viewModelScope.launch {
                    delay(ADDRESS_SEARCH_DEBOUNCE_MILLIS)
                    val area = addressSearchArea
                    val result = safeApiCall { geoApi.autocomplete(query, lat = area?.first, lng = area?.second, kind = "address") }
                    if (revision != addressRevision) return@launch
                    updateContent { content ->
                        when (result) {
                            is NetworkResult.Success ->
                                content.copy(
                                    isFindingAddress = false,
                                    addressSuggestions = result.data.suggestions,
                                    addressSearchError =
                                        "No matching addresses. Try a more complete address."
                                            .takeIf { result.data.suggestions.isEmpty() },
                                )
                            is NetworkResult.Failure ->
                                content.copy(
                                    isFindingAddress = false,
                                    addressSuggestions = emptyList(),
                                    addressSearchError = "Address search is unavailable. Try again.",
                                )
                        }
                    }
                }
        }

        private fun cancelAddressSearch(keepSuggestions: Boolean = false) {
            addressRevision += 1
            addressJob?.cancel()
            addressJob = null
            updateContent {
                it.copy(
                    isFindingAddress = false,
                    addressSearchError = null,
                    addressSuggestions = if (keepSuggestions) it.addressSuggestions else emptyList(),
                )
            }
        }

        // MARK: - A13.8 P5 — the rest of RN's editable field set

        fun updateCancellationPolicy(policy: PostGigV1CancellationPolicy) {
            updateForm { it.copy(cancellationPolicy = policy) }
        }

        fun updateIsUrgent(isUrgent: Boolean) {
            updateForm { it.copy(isUrgent = isUrgent) }
        }

        fun updateTags(tags: String) {
            updateForm { it.copy(tags = tags) }
        }

        fun updateDeadline(deadline: LocalDateTime?) {
            updateForm { it.copy(deadline = deadline) }
        }

        fun updateEstimatedDuration(hours: String) {
            updateForm { it.copy(estimatedDuration = hours.filter { c -> c.isDigit() || c == '.' }) }
        }

        fun addItem() {
            updateForm { form ->
                if (form.items.size >= PostGigV1SampleData.MAX_ITEMS) form else form.copy(items = form.items + PostGigV1Item())
            }
        }

        fun updateItem(
            id: String,
            transform: (PostGigV1Item) -> PostGigV1Item,
        ) {
            updateForm { form ->
                form.copy(items = form.items.map { if (it.id == id) transform(it) else it })
            }
        }

        fun removeItem(id: String) {
            updateForm { form -> form.copy(items = form.items.filterNot { it.id == id }) }
        }

        /**
         * P0.2 — accept a picked photo and upload it immediately via
         * `POST /api/files/upload` (`FilesRepository`). The tile tracks
         * uploading / failed (tap-to-retry) / uploaded-URL states.
         */
        fun addPickedPhoto(picked: PostGigV1PickedPhoto) {
            // A picker uploads publicly before Save. Only the guarded PATCH may change a quiet task.
            if (quietEdit || !sameSession()) return
            val content = _state.value as? PostGigV1UiState.Content ?: return
            if (content.form.photos.size >= PostGigV1SampleData.MAX_PHOTOS) return
            val id = "photo-${UUID.randomUUID()}"
            pendingPhotoBytes[id] = picked
            updateForm { form ->
                form.copy(
                    photos =
                        form.photos +
                            PostGigV1Photo(
                                id = id,
                                tone = PostGigV1PhotoTone.Neutral,
                                status = PostGigV1PhotoStatus.Uploading,
                            ),
                )
            }
            startUpload(id)
        }

        /** P0.2 — retry a failed upload tile (bytes are still held). */
        fun retryPhotoUpload(id: String) {
            if (quietEdit || !sameSession() || pendingPhotoBytes[id] == null) return
            updatePhoto(id) { it.copy(status = PostGigV1PhotoStatus.Uploading) }
            startUpload(id)
        }

        fun removePhoto(id: String) {
            uploadJobs.remove(id)?.cancel()
            pendingPhotoBytes.remove(id)
            updateForm { it.copy(photos = it.photos.filterNot { photo -> photo.id == id }) }
        }

        private fun startUpload(id: String) {
            val picked = pendingPhotoBytes[id] ?: return
            uploadJobs[id] =
                viewModelScope.launch {
                    val result =
                        filesRepo.uploadFile(
                            filename = picked.filename,
                            mimeType = picked.mimeType,
                            bytes = picked.bytes,
                            fileType = GIG_PHOTO_FILE_TYPE,
                            visibility = "public",
                        )
                    when (result) {
                        is NetworkResult.Success -> {
                            pendingPhotoBytes.remove(id)
                            uploadJobs.remove(id)
                            updatePhoto(id) {
                                it.copy(status = PostGigV1PhotoStatus.Uploaded, url = result.data.file.url)
                            }
                        }
                        is NetworkResult.Failure ->
                            updatePhoto(id) { it.copy(status = PostGigV1PhotoStatus.Failed) }
                    }
                }
        }

        private fun updatePhoto(
            id: String,
            transform: (PostGigV1Photo) -> PostGigV1Photo,
        ) {
            updateForm { form ->
                form.copy(photos = form.photos.map { if (it.id == id) transform(it) else it })
            }
        }

        /**
         * P4 — edit mode. Prefill the form from `GET /api/gigs/{id}`
         * (`GigsRepository.detail`); attachments become already-uploaded
         * photo tiles. A load failure flips to FatalError and retry
         * re-fetches.
         */
        private fun loadForEdit(gigId: String) {
            viewModelScope.launch {
                val gig = readOpenTask(gigId) ?: return@launch
                val form = formFrom(gig)
                val latitude = gig.location?.latitude ?: gig.latitude
                val longitude = gig.location?.longitude ?: gig.longitude
                // A task stored at (0, 0) has no real point: its editor asks for an address.
                val place =
                    if (latitude != null && longitude != null) {
                        PostGigV1Place(address = form.location, latitude = latitude, longitude = longitude)
                            .takeUnless { latitude == 0.0 && longitude == 0.0 }
                    } else {
                        null
                    }
                val loaded = form.copy(place = place)
                original = gig
                loadedForm = loaded
                _state.value = PostGigV1UiState.Content(form = loaded)
                loadIncludes()
            }
        }

        fun hasUnsavedChanges(content: PostGigV1UiState.Content): Boolean =
            if (quietEdit) content.form != loadedForm else content.isPostEnabled

        private suspend fun readOpenTask(
            gigId: String,
            draft: PostGigV1Form? = null,
        ): GigDto? =
            repo.readForEdit(gigId, identities, ::sameSession, original.takeIf { draft != null }, quietEdit) { message, canRetry ->
                lastForm = draft.takeIf { canRetry }
                _state.value = PostGigV1UiState.FatalError(message)
            }

        /**
         * Validate, then create the gig via `POST /api/gigs`
         * (`GigsRepository.create`) — the same create path the V2 composer
         * and gigs feed use — or, in edit mode, `PATCH /api/gigs/{id}`
         * (`GigsRepository.update`, same body fields). On success the
         * backend-issued id drives the Posted event; on failure we flip to
         * FatalError (the form is stashed so retry restores it).
         */
        fun submit(now: LocalDateTime = LocalDateTime.now()) {
            val current = _state.value as? PostGigV1UiState.Content ?: return
            // P0.2 — never race a half-done upload; the Post CTA is also
            // disabled while uploads are in flight.
            if (!current.canAttemptSubmit) return
            val errors = validate(current.form, now)
            if (errors.isNotEmpty()) {
                _state.value = current.copy(validationErrors = errors)
                return
            }
            val body = buildCreateBody(current.form, forEdit = isEditMode)
            // Compare the same editor projection on both sides. Formatting a stored
            // price or duration must never turn an unrelated edit into a price change.
            val before = if (quietEdit) loadedForm?.let { buildCreateBody(it, forEdit = true) } else null
            if (quietEdit && (before == null || before == body)) {
                _pendingEvent.value = PostGigV1Event.CloseEditor
                return
            }
            _state.value = current.copy(validationErrors = emptyList(), isSubmitting = true)
            viewModelScope.launch { saveTask(current, body, before) }
        }

        private suspend fun saveTask(
            current: PostGigV1UiState.Content,
            body: CreateGigBody,
            before: CreateGigBody?,
        ) {
            if (editGigId != null && (original == null || readOpenTask(editGigId, current.form) == null)) return
            val result =
                when {
                    editGigId == null -> repo.create(body)
                    before != null -> repo.updateQuiet(editGigId, before, body.forEdit(original, quiet = true))
                    else -> repo.update(editGigId, body.forEdit(original, quiet = false))
                }
            if (!sameSession()) return
            when (result) {
                is NetworkResult.Success -> {
                    val gigId = result.data.gig.id
                    if (editGigId != null && gigId != editGigId) {
                        lastForm = null
                        _state.value = PostGigV1UiState.FatalError("Reopen the task to check your changes.")
                        return
                    }
                    _state.value = current.copy(isSubmitting = false, postedGigId = gigId)
                    _pendingEvent.value = PostGigV1Event.Posted(gigId)
                }
                is NetworkResult.Failure -> {
                    lastForm = current.form.takeUnless { isEditMode && (result.error.refusesStoredCopy || result.error.code == 409) }
                    _state.value = PostGigV1UiState.FatalError(result.error.message)
                }
            }
        }

        /**
         * Map the V1 form onto the `POST /api/gigs` body (also reused as the
         * `PATCH /api/gigs/{id}` body — the route strips fields the update
         * schema doesn't take). The location is the picked suggestion's point,
         * so neighbors near that address see the task; an edit sends it only
         * when a new address was picked, so an unchanged one keeps its stored
         * point, city, state and zip. A new task's price comes from its
         * [PostGigV1Form.way]; an edit's from its pay-type: Flat→`fixed`,
         * Hourly→`hourly`, Free→`offers`. A legacy offer can have an existing budget.
         */
        private fun buildCreateBody(
            form: PostGigV1Form,
            forEdit: Boolean = false,
        ): CreateGigBody {
            val (payType, price) = if (forEdit) editedPrice(form) else postedPrice(form)
            val needNow = !forEdit && form.way == GigEngagementMode.InstantAccept
            val moved = loadedForm?.scheduledAt != form.scheduledAt
            val start = form.scheduledAt.atZone(ZoneId.systemDefault()).toInstant().takeIf { moved && !needNow }
            val end = original?.windowLength()?.let { start?.plus(it) }
            val deadline = form.deadline?.takeUnless { !quietEdit && it == loadedForm?.deadline }
            val tags = form.parsedTags
            val items = form.validItems.map { it.toDto() }
            return CreateGigBody(
                title = form.title.trim(),
                description = form.description.trim(),
                category = form.categoryForBody(),
                price = price,
                payType = payType,
                // Need now starts when someone accepts it, and tells people nearby at once.
                scheduleType = if (needNow) "asap" else "scheduled".takeIf { moved },
                scheduledStart = start?.toString(),
                timeWindowStart = start?.toString()?.takeIf { end != null },
                timeWindowEnd = end?.toString(),
                startsAsap = true.takeIf { needNow },
                engagementMode = if (forEdit) null else form.way.wireValue,
                holdPaymentMethodId = form.holdCard?.id.takeIf { needNow },
                taskFormat = null,
                // P0.2 — uploaded photo URLs ride as attachments. P4 — edit
                // sends `[]` (not omission) so removing every photo persists.
                attachments =
                    form.photos.mapNotNull { it.url }.let { urls ->
                        if (forEdit) urls else urls.ifEmpty { null }
                    },
                // The quiet edit compares both forms before encoding intentional clears.
                // Creates and ordinary edits still omit empty optional values.
                deadline = deadline?.atZone(ZoneId.systemDefault())?.toInstant()?.toString(),
                cancellationPolicy = form.cancellationPolicy.wire,
                isUrgent = if (forEdit) form.isUrgent else form.isUrgent.takeIf { it },
                tags = if (forEdit) tags else tags.ifEmpty { null },
                estimatedDuration =
                    if (forEdit) form.estimatedDuration.trim().toDoubleOrNull()?.takeIf { it > 0.0 } else form.length?.hours,
                items = if (forEdit) items else items.ifEmpty { null },
                requirements = form.includes.takeUnless { forEdit && !choseIncludes }?.toPicks(),
                location =
                    form.place?.takeUnless { forEdit && it == loadedForm?.place }?.let { place ->
                        CreateGigLocation(
                            mode = "custom",
                            latitude = place.latitude,
                            longitude = place.longitude,
                            address = place.address,
                            city = place.city,
                            state = place.state,
                            zip = place.zip,
                        )
                    },
            )
        }

        private fun enteredPrice(form: PostGigV1Form): Double = form.price.trim().toDoubleOrNull()?.takeIf { it > 0.0 } ?: 1.0

        /** `pay_type` and price of a new task. */
        private fun postedPrice(form: PostGigV1Form): Pair<String, Double> =
            form.way.payType to (if (form.way.asksPrice) enteredPrice(form) else 0.0)

        /** `pay_type` and price of an edited task, which keeps the way it was posted. */
        private fun editedPrice(form: PostGigV1Form): Pair<String, Double> =
            when (form.priceType) {
                PostGigV1PriceType.Flat -> "fixed" to enteredPrice(form)
                PostGigV1PriceType.Hourly -> "hourly" to enteredPrice(form)
                PostGigV1PriceType.Free -> "offers" to (original?.takeIf { it.payType == "offers" }?.price ?: 0.0)
            }

        private fun PostGigV1Item.toDto(): GigItemDto =
            GigItemDto(
                name = name.trim().takeIf { it.isNotEmpty() },
                notes = notes.trim().takeIf { it.isNotEmpty() },
                budgetCap = budgetCap.trim().takeIf { it.isNotEmpty() },
                preferredStore = preferredStore.trim().takeIf { it.isNotEmpty() },
            )

        private fun updateForm(transform: (PostGigV1Form) -> PostGigV1Form) {
            updateContent { content -> content.copy(form = transform(content.form)) }
        }

        private fun updateContent(transform: (PostGigV1UiState.Content) -> PostGigV1UiState.Content) {
            val current = _state.value as? PostGigV1UiState.Content ?: return
            _state.value = transform(current)
        }

        private fun validate(
            form: PostGigV1Form,
            now: LocalDateTime,
        ): List<PostGigV1ValidationError> {
            val errors = mutableListOf<PostGigV1ValidationError>()
            if (form.category == GigsCategory.All && form.storedCategory == null) {
                errors += PostGigV1ValidationError(PostGigV1Field.Category, "Choose a category.")
            }
            if (form.title.isBlank()) {
                errors += PostGigV1ValidationError(PostGigV1Field.Title, "Title is required.")
            }
            val keepDescription = quietEdit && form.description.trim() == loadedForm?.description?.trim()
            if (!keepDescription && form.description.trim().length < PostGigV1SampleData.DESCRIPTION_MIN_LENGTH) {
                errors +=
                    PostGigV1ValidationError(
                        PostGigV1Field.Description,
                        "Description must be at least ${PostGigV1SampleData.DESCRIPTION_MIN_LENGTH} characters.",
                    )
            }
            priceError(form)?.let { errors += PostGigV1ValidationError(PostGigV1Field.Price, it) }
            val needNow = !isEditMode && form.way == GigEngagementMode.InstantAccept
            if (!needNow && !form.scheduledAt.isAfter(now)) {
                errors += PostGigV1ValidationError(PostGigV1Field.DateTime, "Date is in the past. Pick a future time.")
            }
            if (form.location.isBlank()) {
                errors += PostGigV1ValidationError(PostGigV1Field.Location, "Add a pickup or meetup location.")
            } else if (form.place == null) {
                errors += PostGigV1ValidationError(PostGigV1Field.Location, "Pick an address from the suggestions.")
            }
            // RN's exact rule (`useGigForm.ts:290`).
            val duration = form.estimatedDuration.trim()
            if (duration.isNotEmpty() && (duration.toDoubleOrNull() ?: 0.0) <= 0.0) {
                errors +=
                    PostGigV1ValidationError(
                        PostGigV1Field.EstimatedDuration,
                        "Estimated duration must be a positive number.",
                    )
            }
            return errors
        }

        private fun priceError(form: PostGigV1Form): String? {
            val asksPrice = if (isEditMode) form.priceType != PostGigV1PriceType.Free else form.way.asksPrice
            val entered = form.price.trim()
            val olderBidding = isEditMode && form.keepsBidding
            return when {
                !asksPrice -> null
                entered.isEmpty() -> if (olderBidding) "Enter a price, or pick Open to offers." else "Set a price first."
                (entered.toDoubleOrNull() ?: 0.0) <= 0.0 -> "Price must be greater than zero."
                !isEditMode && form.way == GigEngagementMode.InstantAccept && form.holdCard == null ->
                    "Choose the card to hold the money on."
                else -> null
            }
        }

        companion object {
            /** P0.2 — `file_type` form field on `POST /api/files/upload`. */
            private const val GIG_PHOTO_FILE_TYPE = "gig_photo"

            /** P4 — nav arg carrying the gig id when opened as an editor. */
            const val EDIT_GIG_ID_KEY = "editGigId"

            /** Only the Insights action for a task without waiting offers sets this. */
            const val QUIET_EDIT_KEY = "quiet"

            /** Add Home's address search: 3+ characters after a 300 ms pause. */
            private const val MIN_ADDRESS_QUERY_LENGTH = 3
            private const val ADDRESS_SEARCH_DEBOUNCE_MILLIS = 300L
            private const val MINUTES_IN_HOUR = 60.0
        }
    }

/** Keep the original editor fields so a quiet edit can send only what changed. */
private fun formFrom(gig: GigDto): PostGigV1Form {
    val priceType =
        when (gig.payType) {
            "hourly" -> PostGigV1PriceType.Hourly
            "offers" -> PostGigV1PriceType.Free
            else -> PostGigV1PriceType.Flat
        }
    return PostGigV1Form(
        category = GigsCategory.fromBackendKeyOrNull(gig.category) ?: GigsCategory.All,
        storedCategory = gig.category?.takeIf { it.isNotBlank() },
        title = gig.title,
        description = gig.description.orEmpty(),
        price = if (priceType == PostGigV1PriceType.Free) "" else editableNumber(gig.price),
        priceType = priceType,
        priceStyle = gig.priceStyle,
        includes = gig.requirements?.associate { it.key to it.by },
        scheduledAt =
            parseScheduledStart(gig.timeWindowStart)
                ?: parseScheduledStart(gig.scheduledStart)
                ?: PostGigV1Form().scheduledAt,
        location = gig.exactAddress ?: gig.pickupAddress ?: "",
        photos =
            gig.attachments.orEmpty().mapIndexed { index, url ->
                PostGigV1Photo(
                    id = "existing-$index",
                    tone = PostGigV1PhotoTone.Neutral,
                    status = PostGigV1PhotoStatus.Uploaded,
                    url = url,
                )
            },
        // A13.8 P5 — the rest of RN's prefill (`useGigForm.ts:90-116`).
        cancellationPolicy = PostGigV1CancellationPolicy.fromWire(gig.cancellationPolicy),
        isUrgent = gig.isUrgent == true,
        tags = gig.tags.orEmpty().joinToString(", "),
        deadline = parseScheduledStart(gig.deadline),
        estimatedDuration = editableNumber(gig.estimatedDuration),
        items =
            gig.items
                .orEmpty()
                .map {
                    PostGigV1Item(
                        name = it.name.orEmpty(),
                        notes = it.notes.orEmpty(),
                        budgetCap = it.budgetCapText.orEmpty(),
                        preferredStore = it.preferredStore.orEmpty(),
                    )
                }.filterNot { it.isEmpty },
    )
}

/** Backend timestamps ride ISO offsets; Supabase can also emit naive stamps. */
private fun parseScheduledStart(iso: String?): LocalDateTime? {
    if (iso.isNullOrBlank()) return null
    return runCatching {
        OffsetDateTime.parse(iso).atZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime()
    }.recoverCatching { LocalDateTime.parse(iso) }.getOrNull()
}

/** Do not save over an intervening change or a newly accepted offer. */
private suspend fun GigsRepository.readForEdit(
    gigId: String,
    identities: GigPaymentIdentitySource,
    sameSession: () -> Boolean,
    original: GigDto?,
    quiet: Boolean,
    onError: (String, Boolean) -> Unit,
): GigDto? {
    if (!sameSession()) return null
    val reply = detail(gigId)
    val poster = identities.paymentIdentity()?.userId
    if (!sameSession()) return null
    val gig =
        when (reply) {
            is NetworkResult.Success -> reply.data.gig
            is NetworkResult.Failure -> {
                onError(reply.error.message, !reply.error.refusesStoredCopy)
                return null
            }
        }
    val reason = editRefusal(gig, gigId, poster, original)
    return when {
        reason != null -> {
            onError(reason, false)
            null
        }
        !quiet && gig.userId == poster -> gig
        else -> confirmEdit(gig, quiet, sameSession, onError)
    }
}

/** The poster-only offer list also verifies a business teammate’s right to edit. */
private suspend fun GigsRepository.confirmEdit(
    gig: GigDto,
    quiet: Boolean,
    sameSession: () -> Boolean,
    onError: (String, Boolean) -> Unit,
): GigDto? {
    val reply = bids(gig.id)
    if (!sameSession()) return null
    return when (reply) {
        is NetworkResult.Failure -> {
            onError(reply.error.message, !reply.error.refusesStoredCopy)
            null
        }
        is NetworkResult.Success -> {
            val issue = if (quiet) quietEditRefusal(gig, reply.data.bids) else null
            if (issue != null) onError(issue, true)
            gig.takeIf { issue == null }
        }
    }
}

private fun editRefusal(
    gig: GigDto,
    gigId: String,
    poster: String?,
    original: GigDto?,
): String? {
    val changed =
        gig.updatedAt != original?.updatedAt || gig.scopeVersion != original?.scopeVersion ||
            gig.userId != original?.userId || gig.priceStyle != original?.priceStyle
    return when {
        gig.id != gigId || poster == null || gig.userId.isNullOrBlank() -> "Open the task from the account that posted it."
        gig.status != "open" || gig.acceptedBy != null -> "This task is no longer open for edits."
        original != null && changed -> "This task changed. Retry to load the latest task and discard your edits."
        else -> null
    }
}

/** Only a PATCH carries the snapshot from opening the editor. */
private fun CreateGigBody.forEdit(
    original: GigDto?,
    quiet: Boolean,
) = copy(expectedUpdatedAt = original?.updatedAt?.takeIf { gigInstant(it) != null }, quietEdit = true.takeIf { quiet })

/** Check the actual offers at entry and again before Save. The PATCH rechecks them under the task lock. */
private fun quietEditRefusal(
    gig: GigDto,
    offers: List<GigBidDto>,
): String? {
    val closed = gig.deadline != null && gigInstant(gig.deadline)?.isAfter(Instant.now()) != true
    return when {
        closed || gig.priceStyle == GigPriceStyle.NEED_NOW || gigInstant(gig.updatedAt) == null ->
            "Reopen this task to check whether it can still be edited."
        offers.any { it.gigId != gig.id || it.id.isBlank() || it.status.isNullOrBlank() } ->
            "We couldn’t check the latest offers. Try again."
        // bid_count also includes withdrawn offers. Check whether any offer still needs an answer.
        offers.any { it.status !in setOf("withdrawn", "expired", "rejected") } ->
            "Open the task and review the latest offers first."
        else -> null
    }
}

private fun editableNumber(value: Double?): String =
    when {
        value == null || value <= 0.0 -> ""
        value % 1.0 == 0.0 -> value.toLong().toString()
        else -> value.toString()
    }

/** A window is elapsed time. Keep its duration even when a move crosses a clock change. */
private fun GigDto.windowLength(): Duration? {
    val start = gigInstant(timeWindowStart) ?: return null
    val end = gigInstant(timeWindowEnd)?.takeIf { it > start } ?: return null
    return Duration.between(start, end)
}

private fun LocalDateTime.plusElapsed(span: Duration): LocalDateTime = atZone(ZoneId.systemDefault()).plus(span).toLocalDateTime()

/** Edit only: the task was posted under the older bidding and keeps its price types. */
internal val PostGigV1Form.keepsBidding: Boolean
    get() = priceStyle !in setOf(GigPriceStyle.SET_PRICE, GigPriceStyle.NEED_NOW, GigPriceStyle.QUOTES)

/** A resolved suggestion as the task's place, or null when it has no usable point. */
private fun NormalizedAddress.toPlace(fallbackAddress: String): PostGigV1Place? {
    val lat = latitude ?: return null
    val lng = longitude ?: return null
    return PostGigV1Place(
        address = address?.trim().orEmpty().ifEmpty { fallbackAddress },
        latitude = lat,
        longitude = lng,
        city = city,
        state = state,
        zip = zipcode,
    ).takeUnless { lat == 0.0 && lng == 0.0 }
}

/**
 * P0.2 — raw bytes of a picked photo, held by the view-model for upload +
 * retry. Not a data class — [bytes] is an array, so structural equality
 * would be misleading.
 */
class PostGigV1PickedPhoto(
    val filename: String,
    val mimeType: String,
    val bytes: ByteArray,
)

/**
 * The category to send: a newly picked chip, otherwise the stored value as
 * it was (so an edit never rewrites "Pet Care" to "petcare" or "Other" to
 * "handyman").
 */
internal fun PostGigV1Form.categoryForBody(): String? =
    when {
        category == GigsCategory.All -> storedCategory
        storedCategory != null && GigsCategory.fromBackendKeyOrNull(storedCategory) == category -> storedCategory
        else -> category.key
    }
