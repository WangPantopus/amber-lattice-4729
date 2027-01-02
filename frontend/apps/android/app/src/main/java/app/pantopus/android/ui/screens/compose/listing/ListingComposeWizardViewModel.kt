@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.listing

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.AIDraftRepository
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.api.models.ai.AIDraftListingVisionRequest
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.listings.CreateListingRequest
import app.pantopus.android.data.api.models.listings.ListingCategory
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.listings.UpdateListingRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.BidDraftStore
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.listings.ListingPlaces
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import app.pantopus.android.ui.screens.deals.items.ItemDraft
import app.pantopus.android.ui.screens.deals.items.SumOf
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.shared.wizard.WizardChrome
import app.pantopus.android.ui.screens.shared.wizard.WizardLeadingControl
import app.pantopus.android.ui.screens.shared.wizard.WizardModel
import app.pantopus.android.ui.screens.shared.wizard.WizardProgressLabel
import app.pantopus.android.ui.screens.shared.wizard.WizardSecondaryCta
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.util.Base64
import javax.inject.Inject

private const val PHOTO_TOKEN_SUFFIX_LENGTH = 6

/** Aggregate UI state for the Snap & Sell wizard. */
data class ListingComposeUiState(
    val form: ListingComposeFormState = ListingComposeFormState.EMPTY,
    val isSubmitting: Boolean = false,
    val createdListingId: String? = null,
    val errorMessage: String? = null,
    /** True while the edit-mode prefill fetch is in flight. Drives a
     *  shimmer in the wizard body so the user can't tap through stale
     *  fields. Always false in create mode. */
    val isLoadingExisting: Boolean = false,
    /** True while the Snap & Sell vision draft is in flight. Drives
     *  the `listingComposeAnalyzing` shimmer on the snap-review step. */
    val isAnalyzing: Boolean = false,
    /** True once a vision draft was applied to the form. */
    val aiDraftApplied: Boolean = false,
    /** What buyers can check about it, and when it changes hands (`deal_items`), is part of the form. */
    val asksItem: Boolean = false,
    /** What a seller of this category can confirm; null until it is read. */
    val factList: FactListDto? = null,
    val factListFailed: Boolean = false,
    val sell: ListingSell = ListingSell(),
    val privately: ListingPrivate = ListingPrivate(),
    /** How often the category was asked for from further down the page. */
    val showsCategory: Int = 0,
    val place: ListingPlaceUi = ListingPlaceUi(),
    /** Under the price: "You receive $187.50 after the card fee". */
    val leaves: SumOf? = null,
    /** The form was filled in from what was put aside: its photos are added again. */
    val fromDraft: Boolean = false,
)

/** As long as the server keeps a wish. */
private const val TRADE_WISH_MAX = 500

/**
 * Drives the six-step + success Snap & Sell wizard. Submits to
 * `POST /api/listings` (`backend/routes/listings.js:426`) via
 * [ListingsRepository], and exposes the [WizardChrome] for the shared
 * [app.pantopus.android.ui.screens.shared.wizard.WizardShell].
 *
 * Form state is mirrored into [SavedStateHandle] so the wizard
 * survives config changes and process death.
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LargeClass", "LongParameterList")
open class ListingComposeWizardViewModel
    @Suppress("LongParameterList")
    @Inject
    constructor(
        private val repository: ListingsRepository,
        private val savedStateHandle: SavedStateHandle,
        private val networkMonitor: NetworkMonitor,
        private val aiDraftRepository: AIDraftRepository,
        private val uploadRepository: UploadRepository,
        items: ItemsRepository,
        deals: DealsRepository,
        private val dealSwitches: DealSwitches,
        private val drafts: BidDraftStore,
        files: FilesRepository,
        // Nullable so tests can construct without it; Hilt always supplies the singleton.
        places: ListingPlaces? = null,
    ) : ViewModel(),
        WizardModel {
        /** Whether the wizard is creating or editing. Derived once from
         *  the nav-arg listing id at construction so the rest of the VM
         *  can branch on it without re-reading SavedStateHandle. */
        private val mode: ListingComposeMode = resolveMode(savedStateHandle)

        /** True when editing an existing listing. */
        val isEditMode: Boolean get() = mode.isEdit

        /** The step an edit was opened on, for its own part of it: "Add it" is about the facts, "Change facts and hours" the hours. */
        val opensOn: ListingComposeStep? get() = (mode as? ListingComposeMode.Edit)?.jumpToStep

        /** The listing id being edited, or null in create mode. */
        val editingListingId: String? get() = mode.editingListingId

        val isCameraCaptureStep: Boolean
            get() {
                val form = _state.value.form
                return !isEditMode &&
                    form.currentStep == ListingComposeStep.Photos &&
                    form.entryMode == ListingComposeEntryMode.Snap
            }

        val isSnapReviewStep: Boolean
            get() {
                val form = _state.value.form
                return !isEditMode &&
                    form.currentStep == ListingComposeStep.TitleCategory &&
                    form.entryMode == ListingComposeEntryMode.Snap
            }

        val snapCaptureProgressText: String
            get() {
                val captured = _state.value.form.photos.size.coerceAtMost(ListingComposeFormState.TARGET_CAPTURE_ANGLES)
                val remaining = (ListingComposeFormState.TARGET_CAPTURE_ANGLES - captured).coerceAtLeast(0)
                return if (remaining == 0) {
                    "$captured of 4 angles · ready to review"
                } else {
                    "$captured of 4 angles · add $remaining more"
                }
            }

        val snapCoachingText: String
            get() =
                when (_state.value.form.photos.size) {
                    0 -> "Center the whole item · step back a bit"
                    1 -> "Get a wider shot for scale"
                    2 -> "Move closer for fabric and wear"
                    else -> "Looks great — capture now"
                }

        private val formPersistence = ListingComposeFormPersistence(savedStateHandle)

        private val _state =
            MutableStateFlow(formPersistence.restore().let { ListingComposeUiState(form = it) })

        /** Combined UI state consumed by [ListingComposeWizardScreen]. */
        val state: StateFlow<ListingComposeUiState> = _state.asStateFlow()

        /** The facts and the hours of the item: read, asked for and saved beside the rest of the form. */
        private val item =
            ListingComposeItem(items, dealSwitches.itemsOn, _state, viewModelScope, isEditMode) { persist() }

        /** "Sell with Pantopus", written with the listing; only for a new one. */
        internal val sell = ListingComposeSell(items, deals, dealSwitches.itemDealsOn, _state, viewModelScope, savedStateHandle)

        /** "Who can see it"; only for a new one, while private matches are on. */
        internal val privately =
            ListingComposePrivate(
                items,
                files,
                if (isEditMode) MutableStateFlow(false) else dealSwitches.privateOn,
                _state,
                viewModelScope,
                savedStateHandle,
                drafts,
            ) { id ->
                drafts.remove(ListingComposeDraft.KEY)
                pendingEvent.value = ListingComposeOutboundEvent.OpenPrivate(id)
            }

        /** Back to the step that has what a private match still needs. After the camera one page has everything but the photos. */
        internal fun toStep(step: ListingComposeStep) =
            transitionTo(
                if (isSnapEntry && step != ListingComposeStep.Photos) ListingComposeStep.TitleCategory else step,
            )

        private val isSnapEntry: Boolean get() = !isEditMode && _state.value.form.entryMode == ListingComposeEntryMode.Snap

        /**
         * "Public listing", or "Review as a public listing". From a private match the whole form is gone through again as a public
         * one: its facts are proposed there, and only its own last button posts it.
         */
        internal fun chooseAudience(isPrivate: Boolean) {
            val now = _state.value
            if (now.isPrivate == isPrivate) return
            if (!isPrivate) _state.update { it.copy(form = it.form.copy(item = it.form.item.asPublic())) }
            // A pin on the map was said for the other one: it is chosen anew.
            _state.update { it.copy(form = it.form.copy(showsArea = false)) }
            privately.choose(isPrivate)
            persist()
            if (isPrivate) return
            val stuck = now.privately.blocked != null || now.privately.off || now.form.category?.canBePrivate == false
            when {
                stuck -> toStep(ListingComposeStep.TitleCategory)
                // What was confirmed is asked again, where it was.
                now.form.item.answers.isNotEmpty() -> toStep(ListingComposeStep.ConditionDescription)
            }
        }

        /** "Choose another category": on the page after the camera it is further up. */
        internal fun toCategory() {
            _state.update { it.copy(showsCategory = it.showsCategory + 1) }
            toStep(ListingComposeStep.TitleCategory)
        }

        /** The phone let go of the photos while the app was away: they are chosen again. */
        internal fun photosAgain() = transitionTo(ListingComposeStep.Photos)

        /**
         * They saw that photos are gone, and add some: that settles it. What a picker brings back that was open while the app was
         * ended doesn't: nobody has seen it by then.
         */
        private var addsAgain = false

        /** The photo library opens. */
        internal fun picksPhotos() {
            addsAgain = true
        }

        /** A listing that was sent and never confirmed: its title, and when. */
        private var maybePosted: Pair<String, Instant>? = null

        /** Where it changes hands. */
        internal val place = ListingComposePlace(places, _state, viewModelScope, isEditMode) { persist() }

        /** One-shot navigation events the screen reacts to. */
        val pendingEvent = MutableStateFlow<ListingComposeOutboundEvent?>(null)

        /** What buyers see of the place; nothing about the place of a listing that is up, until it is changed. */
        internal fun placeLine(
            state: ListingComposeUiState,
            kind: ListingComposeLocationKind,
        ): String? = state.placeLine(kind).takeIf { !isEditMode || state.form.placeChanged }

        init {
            if (!isEditMode) place.readHome()
            if (!isEditMode && dealSwitches.itemsOn.value && _state.value.form == ListingComposeFormState.EMPTY) {
                val put = drafts.read(ListingComposeDraft.KEY)
                ListingComposeDraft.read(put)?.let { kept ->
                    _state.update { it.copy(form = kept, fromDraft = true) }
                    persist()
                    // What was written for people it fits never opens as something for everybody.
                    ListingComposeDraft.privateAccess(put)?.let { privately.choose(true, it) }
                }
            }
            // The app was away while its review was open, or while it was being put up.
            if (_state.value.run { isPrivate && form.currentStep == ListingComposeStep.Review }) {
                privately.review()
            } else if (!isEditMode) {
                privately.lookUp()
            }
        }

        /** "Save draft": the form without its photos, for this account on this phone. The wizard closes. */
        fun saveDraft() {
            val access = _state.value.privately.run { access.takeIf { chosen } }
            drafts.save(ListingComposeDraft.KEY, ListingComposeDraft.write(_state.value.form, access))
            pendingEvent.value = ListingComposeOutboundEvent.Dismiss
        }

        fun startOver() {
            drafts.remove(ListingComposeDraft.KEY)
            _state.update { it.copy(form = ListingComposeFormState.EMPTY, fromDraft = false) }
            privately.startOver()
            persist()
        }

        // MARK: - WizardModel

        override val chrome: WizardChrome
            get() = computeChrome(_state.value)

        override fun onLeading() {
            val current = _state.value.form.currentStep
            when (leadingControl(current)) {
                WizardLeadingControl.Back -> goBack()
                WizardLeadingControl.Close -> pendingEvent.value = ListingComposeOutboundEvent.Dismiss
            }
        }

        override fun onDiscard() {
            pendingEvent.value = ListingComposeOutboundEvent.Dismiss
        }

        override fun onPrimary() {
            viewModelScope.launch { advance() }
        }

        override fun onSecondary() {
            if (isSnapReviewStep) {
                if (dealSwitches.itemsOn.value) saveDraft() else pendingEvent.value = ListingComposeOutboundEvent.Dismiss
                return
            }
            // Success step's "Back to Marketplace" (create) / "Done" (edit).
            if (_state.value.form.currentStep != ListingComposeStep.Success) return
            val listingId = _state.value.createdListingId
            pendingEvent.value =
                if (isEditMode && listingId != null) {
                    ListingComposeOutboundEvent.ListingUpdated(listingId)
                } else {
                    ListingComposeOutboundEvent.Dismiss
                }
        }

        fun acknowledgeEvent() {
            pendingEvent.value = null
        }

        /**
         * Fetch the existing listing and project it into the form.
         * No-op in create mode or once the form has been touched.
         * Idempotent — safe to call from `LaunchedEffect(Unit) { … }`.
         */
        suspend fun loadExistingIfNeeded() {
            val edit = mode as? ListingComposeMode.Edit ?: return
            if (_state.value.form != ListingComposeFormState.EMPTY) return
            _state.update { it.copy(isLoadingExisting = true) }
            when (val result = repository.detail(edit.listingId)) {
                is NetworkResult.Success -> {
                    val listing = result.data.listing
                    val projected = item.opened(project(listing, edit.jumpToStep), listing)
                    _state.update {
                        it.copy(form = projected, errorMessage = null, isLoadingExisting = false)
                    }
                    persist()
                }
                is NetworkResult.Failure -> {
                    _state.update {
                        it.copy(
                            errorMessage =
                                result.error.message
                                    ?: "Couldn't load the listing. Pull to retry.",
                            isLoadingExisting = false,
                        )
                    }
                }
            }
        }

        // MARK: - Photo step

        /** Append a processed camera capture (1600px JPEG, EXIF stripped). */
        fun captureSnapPhoto(imageData: ByteArray) {
            addsAgain = true
            val next = (_state.value.form.photos.size + 1).coerceAtMost(ListingComposeFormState.MAX_PHOTOS)
            addPhoto(token = "snap_angle_$next", localImageData = imageData)
        }

        /** Escape hatch from camera-first entry into the original photo-grid editor. */
        fun skipToManualPhotoEditor() {
            _state.update { it.copy(form = it.form.copy(entryMode = ListingComposeEntryMode.Manual)) }
            persist()
        }

        /** Append a batch of processed photo-library picks. */
        fun addLibraryPhotos(images: List<ByteArray>) {
            images.forEach { bytes ->
                val next = (_state.value.form.photos.size + 1).coerceAtMost(ListingComposeFormState.MAX_PHOTOS)
                addPhoto(token = "library_photo_$next", localImageData = bytes)
            }
        }

        /** Append a new photo to the grid. Captures up to [MAX_PHOTOS]. */
        fun addPhoto(
            token: String = "photo_${java.util.UUID.randomUUID().toString().take(PHOTO_TOKEN_SUFFIX_LENGTH)}",
            localImageData: ByteArray? = null,
        ) {
            _state.update { current ->
                if (current.form.photos.size >= ListingComposeFormState.MAX_PHOTOS) return@update current
                current.copy(
                    form =
                        current.form.copy(
                            photos = current.form.photos + ListingComposePhoto(token = token, localImageData = localImageData),
                            photosGone = current.form.photosGone && !addsAgain,
                        ),
                )
            }
            persist()
        }

        // MARK: - Vision draft (A12.9)

        /** One-shot guard — bouncing between capture and review doesn't re-bill. */
        private var hasRequestedAnalysis = false

        /**
         * `POST /api/ai/draft/listing-vision` with up to
         * [ListingComposeFormState.MAX_VISION_IMAGES] base64 data URLs.
         * Fills empty fields only; failure degrades to manual entry
         * with an inline notice.
         */
        suspend fun requestVisionAnalysisIfNeeded() {
            if (hasRequestedAnalysis) return
            val images =
                _state.value.form.photos
                    .mapNotNull { it.localImageData }
                    .take(ListingComposeFormState.MAX_VISION_IMAGES)
                    .map { "data:image/jpeg;base64,${Base64.getEncoder().encodeToString(it)}" }
            if (images.isEmpty()) return
            hasRequestedAnalysis = true
            _state.update { it.copy(isAnalyzing = true) }
            val result = aiDraftRepository.draftListingVision(AIDraftListingVisionRequest(images = images))
            when (result) {
                is NetworkResult.Success ->
                    _state.update {
                        it.copy(
                            form = ListingComposeVisionMapping.applyVision(it.form, result.data),
                            isAnalyzing = false,
                            aiDraftApplied = true,
                        )
                    }
                is NetworkResult.Failure ->
                    _state.update {
                        it.copy(
                            isAnalyzing = false,
                            errorMessage = "Couldn't generate suggestions from your photos. Fill in the details below.",
                        )
                    }
            }
            persist()
        }

        /** Remove the photo with the given id. */
        fun removePhoto(id: String) {
            _state.update { current ->
                current.copy(form = current.form.copy(photos = current.form.photos.filterNot { it.id == id }))
            }
            persist()
        }

        /** Move photo `from -> to`. First slot is the hero. */
        fun movePhoto(
            from: Int,
            to: Int,
        ) {
            _state.update { current ->
                val photos = current.form.photos.toMutableList()
                if (!canMovePhoto(from, to, photos)) return@update current
                val photo = photos.removeAt(from)
                val insertIndex = if (to > photos.size) photos.size else to
                photos.add(insertIndex, photo)
                current.copy(form = current.form.copy(photos = photos.toList()))
            }
            persist()
        }

        private fun canMovePhoto(
            from: Int,
            to: Int,
            photos: List<ListingComposePhoto>,
        ): Boolean {
            if (from == to) return false
            if (from !in photos.indices) return false
            if (to < 0) return false
            return to <= photos.size
        }

        /** Promote a photo to the hero slot (index 0). */
        fun makeHero(id: String) {
            _state.update { current ->
                val photos = current.form.photos.toMutableList()
                val index = photos.indexOfFirst { it.id == id }
                if (index <= 0) return@update current
                val photo = photos.removeAt(index)
                photos.add(0, photo)
                current.copy(form = current.form.copy(photos = photos.toList()))
            }
            persist()
        }

        // MARK: - Other step mutations

        fun setTitle(value: String) {
            _state.update { it.copy(form = it.form.copy(title = value)) }
            persist()
        }

        fun setCategory(category: ListingComposeCategory) {
            _state.update { current ->
                current.copy(form = ListingComposeVisionMapping.formWithCategory(current.form, category))
            }
            persist()
        }

        fun setItemKind(kind: ListingCategory) {
            _state.update { it.copy(form = it.form.copy(backendCategory = kind.key)) }
            persist()
        }

        fun setIngredients(value: String) {
            _state.update { it.copy(form = it.form.copy(ingredients = value)) }
            persist()
        }

        fun setBestByDay(day: LocalDate) {
            _state.update { it.copy(form = it.form.copy(bestByDay = day.toString())) }
            persist()
        }

        fun setItem(draft: ItemDraft) {
            _state.update { it.copy(form = it.form.copy(item = draft)) }
            persist()
        }

        fun readFactList() = item.readAgain()

        fun setCondition(condition: ListingComposeCondition) {
            _state.update { it.copy(form = it.form.copy(condition = condition)) }
            persist()
        }

        fun setBody(value: String) {
            _state.update { it.copy(form = it.form.copy(bodyText = value)) }
            persist()
        }

        fun setPriceKind(kind: ListingComposePriceKind) {
            _state.update { current ->
                val cleared = if (kind == ListingComposePriceKind.Free) "" else current.form.priceAmount
                current.copy(form = current.form.copy(priceKind = kind, priceAmount = cleared))
            }
            persist()
        }

        fun setPriceAmount(value: String) {
            val filtered = value.filter { it.isDigit() || it == '.' }
            val parts = filtered.split('.')
            // Reject input with more than one decimal separator.
            if (parts.size > 2) return
            _state.update { current ->
                var form = current.form.copy(priceAmount = filtered)
                // Typing an amount with no kind picked (vision-draft
                // failure path on the snap-review step) implies Fixed.
                if (form.priceKind == null && filtered.isNotEmpty()) {
                    form = form.copy(priceKind = ListingComposePriceKind.Fixed)
                }
                current.copy(form = form)
            }
            persist()
        }

        fun setOpenToTrades(on: Boolean) {
            _state.update { it.copy(form = it.form.copy(openToTrades = on)) }
            persist()
        }

        fun setTradeWish(words: String) {
            _state.update { it.copy(form = it.form.copy(tradeWish = words.take(TRADE_WISH_MAX))) }
            persist()
        }

        fun setFulfillment(value: ListingComposeFulfillment) {
            _state.update { it.copy(form = it.form.copy(fulfillment = value)) }
            persist()
        }

        fun setDeliveryEnabled(value: Boolean) {
            _state.update { it.copy(form = it.form.copy(deliveryEnabled = value)) }
            persist()
        }

        fun setLocationKind(kind: ListingComposeLocationKind) {
            place.choose(kind)
        }

        fun setLocationLabel(value: String) {
            place.name(value)
        }

        // MARK: - State machine

        private suspend fun advance() {
            val current = _state.value.form.currentStep
            when (current) {
                ListingComposeStep.Photos -> {
                    val snapEntry = isCameraCaptureStep
                    // It was said on this step: they go on with the photos that are there.
                    _state.update { it.copy(form = it.form.copy(photosGone = false)) }
                    if (snapEntry) {
                        // The snap-review panel has no location picker —
                        // default to the saved address like the iOS flow.
                        _state.update { state ->
                            val kind = state.form.locationKind ?: ListingComposeLocationKind.SavedAddress
                            state.copy(form = state.form.copy(locationKind = kind))
                        }
                    }
                    transitionTo(ListingComposeStep.TitleCategory)
                    if (snapEntry) requestVisionAnalysisIfNeeded()
                }
                ListingComposeStep.TitleCategory ->
                    if (isSnapReviewStep) {
                        // A private match has a review of its own, also after the camera.
                        if (_state.value.isPrivate) transitionTo(ListingComposeStep.Review) else submit()
                    } else {
                        transitionTo(ListingComposeStep.ConditionDescription)
                    }
                ListingComposeStep.ConditionDescription -> transitionTo(ListingComposeStep.Price)
                // A private match is collected at its owner's verified home: there is no place to choose.
                ListingComposeStep.Price ->
                    transitionTo(if (_state.value.isPrivate) ListingComposeStep.Review else ListingComposeStep.Location)
                ListingComposeStep.Location -> transitionTo(ListingComposeStep.Review)
                ListingComposeStep.Review -> if (_state.value.isPrivate) putUpPrivately() else submit()
                ListingComposeStep.Success -> {
                    val listingId = _state.value.createdListingId ?: return
                    pendingEvent.value =
                        if (isEditMode) {
                            ListingComposeOutboundEvent.ListingUpdated(listingId)
                        } else {
                            ListingComposeOutboundEvent.OpenListingDetail(listingId)
                        }
                }
            }
        }

        private fun goBack() {
            val now = _state.value
            val previous =
                if (now.isPrivate && now.form.currentStep == ListingComposeStep.Review) {
                    if (isSnapEntry) ListingComposeStep.TitleCategory else ListingComposeStep.Price
                } else {
                    ListingComposeStep.fromOrdinal(now.form.step - 1)
                }
            transitionTo(previous)
        }

        private fun transitionTo(step: ListingComposeStep) {
            _state.update {
                it.copy(form = it.form.copy(step = step.ordinal0), errorMessage = null, privately = it.privately.copy(alsoUp = null))
            }
            persist()
            if (step == ListingComposeStep.Review) {
                if (_state.value.isPrivate) {
                    privately.review()
                } else {
                    sell.reviewed()
                }
            }
            step.stepNumber?.let { number ->
                Analytics.track(
                    AnalyticsEvent.ScreenListingComposeWizardStepViewed(
                        stepNumber = number,
                        stepName = step.name,
                    ),
                )
            }
        }

        // MARK: - Submit

        private suspend fun submit() {
            val form = _state.value.form
            val category = form.category ?: return
            if (!isPriceValid(form)) return
            Analytics.track(AnalyticsEvent.CtaListingComposeSubmit)
            if (!networkMonitor.isOnline.value) {
                _state.update {
                    it.copy(
                        errorMessage = OFFLINE,
                    )
                }
                return
            }
            _state.update { it.copy(isSubmitting = true, errorMessage = null) }

            val asksItem = _state.value.asksItem
            if (!isEditMode || form.placeChanged) place.ready()
            val point = _state.value.placePoint
            when (val m = mode) {
                is ListingComposeMode.Create -> {
                    if (!isStillToPost() || !hasRoom()) return
                    val request = form.createRequest(category, asksItem, item.facts(), item.handoff(), point)
                    create(request.copy(audience = _state.value.sentAudience), asksItem)
                }
                is ListingComposeMode.Edit -> {
                    // Only what was changed goes out, and only over the facts this form was opened with.
                    when (val saved = item.save(m.listingId, form.submittedCategory(category))) {
                        is ListingComposeItem.Saved.Refused -> applyFailure(saved.words)
                        is ListingComposeItem.Saved.WithTheRest ->
                            update(
                                m.listingId,
                                form.updateRequest(category, asksItem, saved.change, point),
                            )
                        ListingComposeItem.Saved.Done -> update(m.listingId, form.updateRequest(category, asksItem, null, point))
                    }
                }
            }
        }

        /** "Put it up privately": the server's own steps, and only for exactly what its review showed. */
        private suspend fun putUpPrivately() {
            if (!networkMonitor.isOnline.value) return applyFailure(OFFLINE)
            _state.update { it.copy(isSubmitting = true, errorMessage = null) }
            if (isStillToPost()) privately.putUp()?.let(::applyFailure)
        }

        /** The same thing is never up twice: a private match nobody could confirm is looked up before its listing is posted. */
        private suspend fun hasRoom(): Boolean {
            if (privately.leavesRoom()) return true
            _state.update { it.copy(isSubmitting = false, errorMessage = it.privately.takeIf { one -> one.unsure }?.let(::maybePrivate)) }
            return false
        }

        private fun maybePrivate(press: ListingPrivate): String {
            val what = press.unsureOf?.let { "“$it”" } ?: "this"
            return "I couldn’t confirm whether $what went up as a private match. Until I know, nothing else is sent."
        }

        /** The other way round: a listing nobody could confirm is looked for before anything else goes up. */
        private suspend fun isStillToPost(): Boolean {
            val (title, sentAt) = maybePosted ?: return true
            lookForPosted(title, sentAt)
            if (maybePosted != null || _state.value.createdListingId != null) return false
            _state.update { it.copy(isSubmitting = true, errorMessage = null) }
            return true
        }

        private suspend fun create(
            request: CreateListingRequest,
            asksItem: Boolean,
        ) {
            val sentAt = Instant.now()
            when (val result = repository.create(request)) {
                is NetworkResult.Success -> finishSubmit(result.data.listing.id)
                is NetworkResult.Failure ->
                    if (asksItem && result.error.isUnheard) {
                        lookForPosted(request.title, sentAt)
                    } else {
                        applyFailure(result.error.message ?: COULDNT_LIST)
                    }
            }
        }

        private suspend fun update(
            listingId: String,
            request: UpdateListingRequest,
        ) {
            // A listing that is up is a public one: said each time private matches could be meant too.
            val audience = "public".takeIf { dealSwitches.privateOn.value }
            when (val result = repository.update(listingId, request.copy(audience = audience))) {
                is NetworkResult.Success -> finishSubmit(result.data.listing.id)
                is NetworkResult.Failure ->
                    applyFailure(result.error.message ?: "Couldn't save your changes. Please try again.")
            }
        }

        /** Only the answer may have been lost: a listing of theirs that has just come in says so, and nothing is posted twice. */
        private suspend fun lookForPosted(
            title: String,
            sentAt: Instant,
        ) {
            when (val mine = repository.myListings(limit = JUST_NOW)) {
                is NetworkResult.Failure -> {
                    maybePosted = title to sentAt
                    applyFailure("I couldn’t confirm that. Look at Your listings before you try again.")
                }
                is NetworkResult.Success -> {
                    maybePosted = null
                    val since = sentAt.minusSeconds(CLOCK_SLACK_SECONDS)
                    val there = mine.data.listings.firstOrNull { it.title == title && gigInstant(it.createdAt)?.isAfter(since) == true }
                    if (there == null) applyFailure(COULDNT_LIST) else finishSubmit(there.id)
                }
            }
        }

        /** Shared create/PATCH success tail — upload local photos, then land on Success. */
        private suspend fun finishSubmit(listingId: String) {
            val photosUploaded = uploadLocalPhotos(listingId)
            if (!isEditMode) {
                sell.start(listingId)
                drafts.remove(ListingComposeDraft.KEY)
            }
            applySuccess(listingId, photosUploaded)
        }

        /**
         * Multipart `POST /api/upload/listing-media/:listingId`, field
         * `files`. Returns false on failure — non-blocking, the listing
         * is already live.
         */
        private suspend fun uploadLocalPhotos(listingId: String): Boolean {
            val files =
                _state.value.form.photos.mapIndexedNotNull { index, photo ->
                    photo.localImageData?.let { bytes ->
                        UploadFile(
                            filename = "listing-${index + 1}.jpg",
                            mimeType = "image/jpeg",
                            bytes = bytes,
                        )
                    }
                }
            if (files.isEmpty()) return true
            return when (uploadRepository.uploadListingMedia(listingId, files)) {
                is NetworkResult.Success -> true
                is NetworkResult.Failure -> false
            }
        }

        private fun applySuccess(
            listingId: String,
            photosUploaded: Boolean = true,
        ) {
            _state.update {
                it.copy(
                    createdListingId = listingId,
                    isSubmitting = false,
                    form = it.form.copy(step = ListingComposeStep.Success.ordinal0),
                    errorMessage =
                        if (photosUploaded) {
                            null
                        } else {
                            "Your listing is live, but some photos didn't upload. Edit the listing to add them."
                        },
                )
            }
            persist()
        }

        private fun applyFailure(message: String) {
            _state.update {
                it.copy(isSubmitting = false, errorMessage = message)
            }
        }

        // MARK: - Validation helpers

        /** True when the title trims to between min and max length. */
        fun isTitleValid(form: ListingComposeFormState): Boolean {
            val length = form.title.trim().length
            return length in ListingComposeFormState.TITLE_MIN_LENGTH..ListingComposeFormState.TITLE_MAX_LENGTH
        }

        /** True when the description trims to between min and max length. */
        fun isDescriptionValid(form: ListingComposeFormState): Boolean {
            val length = form.bodyText.trim().length
            return length in ListingComposeFormState.DESCRIPTION_MIN_LENGTH..ListingComposeFormState.DESCRIPTION_MAX_LENGTH
        }

        /** The title-and-category step is filled in, with the food details when it offers food. */
        private fun isTitleCategoryValid(form: ListingComposeFormState): Boolean =
            isTitleValid(form) && form.category != null && form.foodDetailsSatisfied

        /** Condition is mandatory unless the category is Wanted. */
        fun conditionSatisfied(form: ListingComposeFormState): Boolean {
            val category = form.category ?: return false
            return !category.requiresCondition || form.condition != null
        }

        /** Free is always valid; Fixed/Negotiable need a positive amount. A budget needn't be said. */
        fun isPriceValid(form: ListingComposeFormState): Boolean =
            when {
                form.asksBudget -> form.isBudgetRight
                form.priceKind == ListingComposePriceKind.Free -> true
                else -> form.priceKind != null && (form.priceAmount.toDoubleOrNull() ?: 0.0) > 0.0
            }

        private fun isItemRight(
            state: ListingComposeUiState,
            hours: Boolean = true,
        ): Boolean =
            !state.asksItem ||
                (state.form.item.factsRight(state.factList) && (!hours || state.form.item.handoffRight(state.form.isFree)))

        // MARK: - Persistence

        private fun persist() {
            formPersistence.persist(_state.value.form)
            if (_state.value.isPrivate) privately.follow()
        }

        // MARK: - Chrome derivation

        private fun computeChrome(state: ListingComposeUiState): WizardChrome {
            val step = state.form.currentStep
            return WizardChrome(
                title = if (isEditMode) "Edit listing" else "List an item",
                progressLabel = progressLabel(step),
                progressFraction = progressFraction(step),
                leading = leadingControl(step),
                primaryCtaLabel =
                    when {
                        state.isPrivate && step == ListingComposeStep.Review -> state.privately.button
                        // Nothing goes up before its review (38).
                        state.isPrivate && (isSnapReviewStep || step == ListingComposeStep.Price) -> "Review it"
                        else -> primaryCtaLabel(step)
                    },
                primaryCtaEnabled =
                    primaryEnabled(state) && !state.isSubmitting && !state.isLoadingExisting && !state.isAnalyzing,
                secondaryCta = secondaryCta(step),
                isSubmitting = state.isSubmitting,
                dirty = dirtyForCloseConfirm(state),
                showsProgressBar = step != ListingComposeStep.Success,
            )
        }

        private fun leadingControl(step: ListingComposeStep): WizardLeadingControl =
            when (step) {
                ListingComposeStep.Photos, ListingComposeStep.Success -> WizardLeadingControl.Close
                else -> WizardLeadingControl.Back
            }

        private fun primaryCtaLabel(step: ListingComposeStep): String =
            when (step) {
                ListingComposeStep.Photos -> if (isCameraCaptureStep) "Review suggestions" else "Continue"
                ListingComposeStep.TitleCategory -> if (isSnapReviewStep) "Post listing" else "Continue"
                ListingComposeStep.ConditionDescription,
                ListingComposeStep.Price,
                ListingComposeStep.Location,
                -> "Continue"
                ListingComposeStep.Review -> if (isEditMode) "Save changes" else "List it"
                ListingComposeStep.Success -> if (isEditMode) "Back to listing" else "View listing"
            }

        private fun secondaryCta(step: ListingComposeStep): WizardSecondaryCta? {
            if (isSnapReviewStep) {
                return WizardSecondaryCta(
                    label = "Save draft",
                    testTag = "listingComposeSaveDraft",
                )
            }
            if (step != ListingComposeStep.Success) return null
            return if (isEditMode) {
                WizardSecondaryCta(
                    label = "Done",
                    testTag = "listingComposeEditDone",
                )
            } else {
                WizardSecondaryCta(
                    label = "Back to Marketplace",
                    testTag = "listingComposeBackToMarketplace",
                )
            }
        }

        private fun isSnapProgressStep(step: ListingComposeStep): Boolean =
            !isEditMode &&
                _state.value.form.entryMode == ListingComposeEntryMode.Snap &&
                (step == ListingComposeStep.Photos || step == ListingComposeStep.TitleCategory)

        private fun progressLabel(step: ListingComposeStep): WizardProgressLabel {
            if (isSnapProgressStep(step)) {
                return WizardProgressLabel.StepOf(current = 1, total = SNAP_PROGRESS_TOTAL)
            }
            val number = step.stepNumber ?: return WizardProgressLabel.Hidden
            return WizardProgressLabel.StepOf(
                current = number,
                total = ListingComposeStep.PROGRESS_TOTAL,
            )
        }

        private fun progressFraction(step: ListingComposeStep): Float? {
            if (isSnapProgressStep(step)) {
                return 1f / SNAP_PROGRESS_TOTAL.toFloat()
            }
            val number = step.stepNumber ?: return null
            return number.toFloat() / ListingComposeStep.PROGRESS_TOTAL
        }

        /** The one page of the camera's way has everything on it. */
        private fun isSnapRight(state: ListingComposeUiState): Boolean {
            val form = state.form
            return form.photos.isNotEmpty() &&
                isTitleCategoryValid(form) &&
                conditionSatisfied(form) &&
                isPriceValid(form) &&
                if (state.isPrivate) {
                    isItemRight(state, hours = false) && state.privately.isPriced(form)
                } else {
                    form.locationKind != null && isItemRight(state)
                }
        }

        private fun primaryEnabled(state: ListingComposeUiState): Boolean {
            val form = state.form
            return when (form.currentStep) {
                ListingComposeStep.Photos -> form.photos.isNotEmpty()
                ListingComposeStep.TitleCategory ->
                    if (isSnapReviewStep) isSnapRight(state) else isTitleCategoryValid(form)
                ListingComposeStep.ConditionDescription ->
                    isDescriptionValid(form) && form.bodyText.trim().length <= state.descriptionMost &&
                        conditionSatisfied(form) && isItemRight(state, hours = false)
                ListingComposeStep.Price ->
                    isPriceValid(form) && if (state.isPrivate) state.privately.isPriced(form) else isItemRight(state)
                ListingComposeStep.Location -> form.locationKind != null
                // Something new has a photo: they can be gone by now, and nothing goes up without what the first step asked for.
                ListingComposeStep.Review ->
                    (isEditMode || form.photos.isNotEmpty()) && if (state.isPrivate) state.privately.isReady else isItemRight(state)
                ListingComposeStep.Success -> state.createdListingId != null
            }
        }

        private fun dirtyForCloseConfirm(state: ListingComposeUiState): Boolean {
            if (state.form.currentStep == ListingComposeStep.Success) return false
            // Edit mode is always dirty pre-success — user came in
            // intentionally so warn before discarding.
            if (isEditMode) return true
            return state.form.photos.isNotEmpty() ||
                state.form.title.isNotEmpty() ||
                state.form.bodyText.isNotEmpty()
        }

        companion object {
            private const val OFFLINE = "You're offline. Try again when you're back online."
            private const val SNAP_PROGRESS_TOTAL = 3
            private const val JUST_NOW = 10
            private const val COULDNT_LIST = "Couldn't list your item. Please try again."

            /** The server's clock and the phone's needn't agree to the second. */
            private const val CLOCK_SLACK_SECONDS = 60L

            /** Nav-arg key for the listing being edited. Present when the
             *  wizard is reached via the EDIT_LISTING route. */
            const val EDIT_LISTING_ID_KEY = "editListingId"

            /** Nav-arg key for the optional jump-to-step. Empty string
             *  means "default landing (review)". */
            const val EDIT_JUMP_TO_STEP_KEY = "editJumpToStep"

            /** Resolve the mode from the nav-arg listing id. Null /
             *  empty id falls back to `Create`. */
            internal fun resolveMode(handle: SavedStateHandle): ListingComposeMode {
                val listingId: String? = handle[EDIT_LISTING_ID_KEY]
                if (listingId.isNullOrEmpty()) return ListingComposeMode.Create
                val jumpRaw: String? = handle[EDIT_JUMP_TO_STEP_KEY]
                val jumpStep =
                    jumpRaw
                        ?.takeIf { it.isNotEmpty() }
                        ?.let { name -> ListingComposeStep.entries.firstOrNull { it.name == name } }
                return ListingComposeMode.Edit(listingId = listingId, jumpToStep = jumpStep)
            }

            /** The form of a listing that is edited; [ListingComposeProjection] has how. */
            fun project(
                listing: ListingDto,
                jumpToStep: ListingComposeStep? = null,
            ): ListingComposeFormState = ListingComposeProjection.project(listing, jumpToStep)
        }
    }
