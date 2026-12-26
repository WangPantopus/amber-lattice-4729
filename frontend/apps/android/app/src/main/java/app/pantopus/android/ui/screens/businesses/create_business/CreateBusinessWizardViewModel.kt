@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.create_business

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.api.models.businesses.CreateBusinessFullRequest
import app.pantopus.android.data.api.models.businesses.CreateBusinessHoursPayload
import app.pantopus.android.data.api.models.businesses.CreateBusinessLocationPayload
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import app.pantopus.android.ui.screens.auth.AuthValidation
import app.pantopus.android.ui.screens.businesses.BusinessEntityType
import app.pantopus.android.ui.screens.shared.wizard.WizardChrome
import app.pantopus.android.ui.screens.shared.wizard.WizardLeadingControl
import app.pantopus.android.ui.screens.shared.wizard.WizardModel
import app.pantopus.android.ui.screens.shared.wizard.WizardProgressLabel
import app.pantopus.android.ui.screens.shared.wizard.WizardSecondaryCta
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.Normalizer
import javax.inject.Inject

/**
 * Shortest username `POST /api/businesses/create-full` accepts — the wizard
 * gates the username field and the availability check on it.
 */
internal const val MIN_BUSINESS_USERNAME_LENGTH = 3

/**
 * Field caps enforced by `createBusinessFullSchema`
 * (`backend/routes/businesses.js:527`). Mirrored client-side so an
 * over-length value is trimmed as it is typed instead of surfacing as a 400
 * after the last wizard step.
 */
internal const val MAX_BUSINESS_NAME_LENGTH = 100
internal const val MAX_BUSINESS_USERNAME_LENGTH = 40
internal const val MAX_BUSINESS_DESCRIPTION_LENGTH = 2000

/** Each `categories[]` entry is `Joi.string().max(50)`. */
internal const val MAX_BUSINESS_CATEGORY_LENGTH = 50

/**
 * Aggregate UI state for the A12.10 Create Business wizard.
 */
data class CreateBusinessUiState(
    val currentStep: CreateBusinessStep = CreateBusinessStep.PickCategory,
    val selectedCategory: BusinessCategory? = BusinessCategory.Home,
    /** The listed category picked in search, filed under [selectedCategory]. */
    val selectedListing: CategorySearchHit? = null,
    /** What the owner does, in their words, when "Something else" is picked. */
    val customCategory: String = "",
    val searchText: String = "",
    val isCreating: Boolean = false,
    val createdBusinessId: String? = null,
    val submitError: String? = null,
    // Basic info
    val businessName: String = "",
    val username: String = "",
    val email: String = "",
    val description: String = "",
    /** The business type the owner picked on Basic info, or null to follow the category tile. */
    val pickedEntityType: BusinessEntityType? = null,
    val usernameStatus: UsernameCheckStatus = UsernameCheckStatus.Idle,
    // Location + hours
    val address: String = "",
    /** Suite or unit: a building with several businesses in it needs one. */
    val suite: String = "",
    val city: String = "",
    val state: String = "",
    val zip: String = "",
    val locationSkipped: Boolean = false,
    val hoursSkipped: Boolean = false,
    val hours: List<BusinessHoursDay> = BusinessHoursDay.defaultWeek(),
    // Logo — uploaded after create-full, which is the first point a
    // business id exists (the upload route is keyed by it).
    val logoPick: CreateBusinessLogoPick? = null,
    val logoSkipped: Boolean = false,
    /**
     * Set when create succeeded but the logo upload didn't. RN swallows the
     * same failure ("Non-critical — user can upload from dashboard"); we
     * surface it as a banner instead of silently dropping the image.
     */
    val logoUploadWarning: String? = null,
    val logoUploaded: Boolean = false,
) {
    val isSearchActive: Boolean
        get() = searchText.trim().isNotEmpty()

    val searchHits: List<CategorySearchHit>
        get() = CreateBusinessCategoryCatalog.search(searchText)

    /**
     * The search's "Add "…" as a custom category" row, offered unless a
     * result already has exactly that name.
     */
    val offersCustomCategory: Boolean
        get() {
            val query = CreateBusinessCategoryCatalog.normalize(searchText)
            if (query.isEmpty()) return false
            return searchHits.none { CreateBusinessCategoryCatalog.normalize(it.name) == query }
        }

    /**
     * The one category create-full will save, or null while "Something
     * else" is picked and nothing has been typed yet.
     */
    val categoryName: String?
        get() {
            val selected = selectedCategory ?: return null
            selectedListing?.let { return it.name }
            selected.savedCategoryName?.let { return it }
            return customCategory.trim().ifEmpty { null }
        }

    /** "Something else" on its own asks the owner to type what they do. */
    val asksForCustomCategory: Boolean
        get() = selectedCategory == BusinessCategory.Other && selectedListing == null

    /**
     * Under the picked tile, the more specific choice in place of its usual
     * subline ("Plumbing", or what was typed under "Something else").
     */
    fun pickedDetail(category: BusinessCategory): String? {
        if (category != selectedCategory) return null
        selectedListing?.let { return it.name }
        if (category != BusinessCategory.Other) return null
        return customCategory.trim().ifEmpty { null }
    }

    fun isPicked(hit: CategorySearchHit): Boolean =
        if (hit.isTile) {
            selectedListing == null && selectedCategory == hit.category
        } else {
            selectedListing?.id == hit.id
        }

    val whatYouGetItems: List<WhatYouGetItem>
        get() =
            if (selectedCategory == BusinessCategory.Home) {
                CreateBusinessSampleData.homeServicesWhatYouGet
            } else {
                emptyList()
            }

    val cleanedUsername: String
        get() = username.trim().lowercase()

    /**
     * What create-full saves as `business_type`: the owner's pick, else the
     * tile's usual type (Home services → Home Service, others → For-Profit).
     */
    val entityType: BusinessEntityType
        get() =
            pickedEntityType
                ?: BusinessEntityType.from(selectedCategory?.entityType)
                ?: BusinessEntityType.ForProfit

    val hasLocation: Boolean
        get() =
            !locationSkipped &&
                address.trim().isNotEmpty() &&
                city.trim().isNotEmpty()

    val isBasicInfoValid: Boolean
        get() {
            val nameOk = businessName.trim().isNotEmpty()
            val emailOk = AuthValidation.email(email) == null
            val usernameOk =
                cleanedUsername.length >= MIN_BUSINESS_USERNAME_LENGTH &&
                    usernameStatus !is UsernameCheckStatus.Checking &&
                    usernameStatus !is UsernameCheckStatus.Unavailable
            return nameOk && emailOk && usernameOk
        }
}

/**
 * Drives the A12.10 Create Business wizard. Step 1 uses the designed
 * category picker; steps 2–4 collect basic info / location+hours /
 * confirm and POST create-full.
 *
 * Step 1 settles one category name: a listed category found by search, a
 * tile on its own, or, under "Something else", what the owner types. A
 * custom name needs no endpoint of its own: create-full's `categories` is
 * free text (`backend/routes/businesses.js:650`), as on the web wizard.
 */
@HiltViewModel
open class CreateBusinessWizardViewModel
    @Inject
    constructor(
        private val businessesRepository: BusinessesRepository,
        private val uploadRepository: UploadRepository,
    ) : ViewModel(),
        WizardModel {
        private val _state = MutableStateFlow(CreateBusinessUiState())
        val state: StateFlow<CreateBusinessUiState> = _state.asStateFlow()

        /** One-shot navigation events the screen reacts to. */
        val pendingEvent = MutableStateFlow<CreateBusinessOutboundEvent?>(null)

        private var usernameCheckJob: Job? = null

        /** The page name made from the business's; the field follows it while it still holds this. */
        private var suggestedUsername = ""

        // MARK: - WizardModel

        override val chrome: WizardChrome
            get() = computeChrome(_state.value)

        override fun onLeading() {
            if (_state.value.isCreating) return
            _state.value.createdBusinessId?.let {
                pendingEvent.value = CreateBusinessOutboundEvent.OpenBusinessDashboard(it)
                return
            }
            when (_state.value.currentStep) {
                CreateBusinessStep.PickCategory ->
                    pendingEvent.value = CreateBusinessOutboundEvent.Dismiss
                CreateBusinessStep.LegalInfo -> transitionTo(CreateBusinessStep.PickCategory)
                CreateBusinessStep.Profile -> transitionTo(CreateBusinessStep.LegalInfo)
                CreateBusinessStep.Confirm -> transitionTo(CreateBusinessStep.Profile)
            }
        }

        override fun onDiscard() {
            if (_state.value.isCreating) return
            pendingEvent.value = _state.value.createdBusinessId?.let {
                CreateBusinessOutboundEvent.OpenBusinessDashboard(it)
            } ?: CreateBusinessOutboundEvent.Dismiss
        }

        override fun onPrimary() {
            val current = _state.value
            when (current.currentStep) {
                CreateBusinessStep.PickCategory -> {
                    if (current.isSearchActive || current.categoryName == null) return
                    transitionTo(CreateBusinessStep.LegalInfo)
                }
                CreateBusinessStep.LegalInfo -> {
                    if (!validateBasicInfo()) return
                    transitionTo(CreateBusinessStep.Profile)
                }
                CreateBusinessStep.Profile -> {
                    if (!validateLocation()) return
                    transitionTo(CreateBusinessStep.Confirm)
                }
                CreateBusinessStep.Confirm -> createBusiness(publish = true)
            }
        }

        /**
         * Confirm step's ghost CTA — creates the business but leaves it
         * unpublished, matching RN's "Save as Draft"
         * (`src/app/businesses/new.tsx:273-320`).
         */
        override fun onSecondary() {
            if (_state.value.currentStep != CreateBusinessStep.Confirm) return
            createBusiness(publish = false)
        }

        // MARK: - Selection

        /**
         * A tile on its own. Under "Something else" the owner then types what
         * they do; any earlier typing is kept.
         */
        fun selectCategory(category: BusinessCategory) {
            _state.update {
                it.copy(selectedCategory = category, selectedListing = null, submitError = null)
            }
        }

        fun selectSearchHit(hit: CategorySearchHit) {
            _state.update {
                it.copy(
                    selectedCategory = hit.category,
                    selectedListing = if (hit.isTile) null else hit,
                    searchText = "",
                    submitError = null,
                )
            }
        }

        fun setSearchText(value: String) {
            _state.update { it.copy(searchText = value) }
        }

        /**
         * "Add "…" as a custom category": the search text becomes the owner's
         * own category under "Something else", where they can still edit it.
         */
        fun useSearchTextAsCustomCategory() {
            val typed = CreateBusinessCategoryCatalog.collapseSpaces(_state.value.searchText)
            if (typed.isEmpty()) return
            Analytics.track(AnalyticsEvent.CtaCreateBusinessCustomCategorySubmit(label = typed))
            _state.update {
                it.copy(
                    selectedCategory = BusinessCategory.Other,
                    selectedListing = null,
                    customCategory = customCategoryName(typed).take(MAX_BUSINESS_CATEGORY_LENGTH),
                    searchText = "",
                    submitError = null,
                )
            }
        }

        fun setCustomCategory(value: String) {
            _state.update {
                it.copy(customCategory = value.take(MAX_BUSINESS_CATEGORY_LENGTH), submitError = null)
            }
        }

        fun acknowledgeEvent() {
            pendingEvent.value = null
        }

        // MARK: - Field setters

        fun setBusinessName(value: String) {
            _state.update {
                it.copy(businessName = value.take(MAX_BUSINESS_NAME_LENGTH), submitError = null)
            }
            // The page's name follows the business's until the owner types one, as on the website.
            val current = _state.value.username
            if (current.isNotEmpty() && current != suggestedUsername) return
            suggestedUsername = pageNameFrom(value)
            _state.update { it.copy(username = suggestedUsername) }
            scheduleUsernameCheck(suggestedUsername)
        }

        /** "Joe's Pizza" -> "joes_pizza" (the website's `pageNameFrom`); empty when too little of it is letters and digits. */
        private fun pageNameFrom(name: String): String =
            Normalizer
                .normalize(name, Normalizer.Form.NFKD)
                .replace(Regex("[\\u0300-\\u036f'’]"), "")
                .lowercase()
                .replace(Regex("[^a-z0-9]+"), "_")
                .trim('_')
                .take(MAX_BUSINESS_USERNAME_LENGTH)
                .trimEnd('_')
                .takeIf { it.length >= MIN_BUSINESS_USERNAME_LENGTH }
                .orEmpty()

        fun setUsername(value: String) {
            val cleaned =
                value
                    .lowercase()
                    .replace(Regex("[^a-z0-9_]"), "")
                    .take(MAX_BUSINESS_USERNAME_LENGTH)
            _state.update { it.copy(username = cleaned, submitError = null) }
            scheduleUsernameCheck(cleaned)
        }

        fun setEmail(value: String) {
            _state.update { it.copy(email = value, submitError = null) }
        }

        fun setDescription(value: String) {
            _state.update { it.copy(description = value.take(MAX_BUSINESS_DESCRIPTION_LENGTH)) }
        }

        fun setEntityType(value: BusinessEntityType) {
            _state.update { it.copy(pickedEntityType = value, submitError = null) }
        }

        fun setAddress(value: String) {
            _state.update { it.copy(address = value, submitError = null) }
        }

        fun setSuite(value: String) {
            _state.update { it.copy(suite = value, submitError = null) }
        }

        fun setCity(value: String) {
            _state.update { it.copy(city = value, submitError = null) }
        }

        fun setState(value: String) {
            _state.update { it.copy(state = value) }
        }

        fun setZip(value: String) {
            _state.update { it.copy(zip = value) }
        }

        fun skipLocation() {
            _state.update {
                it.copy(locationSkipped = true, hoursSkipped = true, submitError = null)
            }
        }

        fun unskipLocation() {
            _state.update {
                it.copy(locationSkipped = false, hoursSkipped = false)
            }
        }

        fun skipHours() {
            _state.update { it.copy(hoursSkipped = true) }
        }

        fun unskipHours() {
            _state.update { it.copy(hoursSkipped = false) }
        }

        // MARK: - Logo

        /**
         * Stash a picked logo. It can only be uploaded once the business
         * exists (the route is keyed by business id), so it rides along until
         * create-full returns — same ordering as RN
         * (`src/app/businesses/new.tsx:223-230`).
         */
        fun setLogoPick(pick: CreateBusinessLogoPick) {
            _state.update {
                it.copy(logoPick = pick, logoSkipped = false, logoUploadWarning = null)
            }
        }

        fun clearLogoPick() {
            _state.update { it.copy(logoPick = null) }
        }

        fun skipLogo() {
            _state.update { it.copy(logoSkipped = true, logoPick = null) }
        }

        fun unskipLogo() {
            _state.update { it.copy(logoSkipped = false) }
        }

        fun setHoursDay(value: BusinessHoursDay) {
            _state.update { state -> state.copy(hours = state.hours.map { if (it.dayOfWeek == value.dayOfWeek) value else it }) }
        }

        fun toggleDayClosed(dayOfWeek: Int) {
            _state.update { state ->
                state.copy(
                    hours =
                        state.hours.map { day ->
                            if (day.dayOfWeek != dayOfWeek) {
                                day
                            } else {
                                val closed = !day.isClosed
                                day.copy(
                                    isClosed = closed,
                                    openTime =
                                        if (!closed && day.openTime.isBlank()) {
                                            "09:00"
                                        } else {
                                            day.openTime
                                        },
                                    closeTime =
                                        if (!closed && day.closeTime.isBlank()) {
                                            "17:00"
                                        } else {
                                            day.closeTime
                                        },
                                )
                            }
                        },
                )
            }
        }

        // MARK: - Step transitions

        private fun transitionTo(step: CreateBusinessStep) {
            _state.update { it.copy(currentStep = step, submitError = null) }
            Analytics.track(
                AnalyticsEvent.ScreenCreateBusinessStepViewed(
                    stepNumber = step.stepNumber,
                    stepName = step.name.lowercase(),
                ),
            )
        }

        // MARK: - Validation / create

        private fun validateBasicInfo(): Boolean {
            val error = basicInfoError(_state.value)
            _state.update { it.copy(submitError = error) }
            return error == null
        }

        /** First blocking problem with step 2's fields, or `null` when it is valid. */
        private fun basicInfoError(state: CreateBusinessUiState): String? {
            val unavailable = state.usernameStatus as? UsernameCheckStatus.Unavailable
            return when {
                state.businessName.trim().isEmpty() -> REQUIRED_FIELDS_MESSAGE
                state.cleanedUsername.length < MIN_BUSINESS_USERNAME_LENGTH ->
                    "Username must be at least $MIN_BUSINESS_USERNAME_LENGTH characters."
                unavailable != null -> usernameUnavailableMessage(unavailable.reason)
                AuthValidation.email(state.email) != null -> REQUIRED_FIELDS_MESSAGE
                else -> null
            }
        }

        private fun validateLocation(): Boolean {
            val state = _state.value
            if (state.locationSkipped) {
                _state.update { it.copy(submitError = null) }
                return true
            }
            if (state.address.trim().isNotEmpty() && state.city.trim().isEmpty()) {
                _state.update {
                    it.copy(submitError = "City is required when adding an address.")
                }
                return false
            }
            _state.update { it.copy(submitError = null) }
            return true
        }

        private fun createBusiness(publish: Boolean) {
            if (_state.value.isCreating) return
            _state.value.createdBusinessId?.let { businessId ->
                viewModelScope.launch {
                    _state.update { it.copy(isCreating = true, submitError = null) }
                    if (publish && !uploadLogoIfNeeded(businessId)) {
                        _state.update { it.copy(isCreating = false) }
                        return@launch
                    }
                    finishCreation(businessId, publish)
                }
                return
            }
            if (!validateBasicInfo()) return
            val category = _state.value.selectedCategory
            val categoryName = _state.value.categoryName
            if (category == null || categoryName == null) {
                _state.update {
                    it.copy(submitError = "Pick a category before creating your business.")
                }
                return
            }

            viewModelScope.launch {
                _state.update { it.copy(isCreating = true, submitError = null, logoUploadWarning = null) }
                val state = _state.value
                val location =
                    if (state.hasLocation) {
                        CreateBusinessLocationPayload(
                            address = state.address.trim(),
                            address2 = state.suite.trim(),
                            city = state.city.trim(),
                            state = state.state.trim().ifEmpty { null },
                            zipcode = state.zip.trim().ifEmpty { null },
                            country = "US",
                        )
                    } else {
                        null
                    }
                val hours =
                    if (state.hasLocation && !state.hoursSkipped) {
                        state.hours.map { day ->
                            CreateBusinessHoursPayload(
                                dayOfWeek = day.dayOfWeek,
                                openTime = if (day.isClosed) null else day.openTime.ifEmpty { null },
                                closeTime = if (day.isClosed) null else day.closeTime.ifEmpty { null },
                                isClosed = day.isClosed,
                            )
                        }
                    } else {
                        null
                    }
                val body =
                    CreateBusinessFullRequest(
                        name = state.businessName.trim(),
                        username = state.cleanedUsername,
                        email = state.email.trim(),
                        businessType = state.entityType.wire,
                        categories = listOf(categoryName),
                        description = state.description.trim().ifEmpty { null },
                        location = location,
                        hours = hours,
                    )
                when (val result = businessesRepository.createBusinessFull(body)) {
                    is NetworkResult.Success -> {
                        val businessId = result.data.business.id
                        _state.update { it.copy(createdBusinessId = businessId) }
                        if (!uploadLogoIfNeeded(businessId)) {
                            _state.update { it.copy(isCreating = false) }
                            return@launch
                        }
                        finishCreation(businessId, publish)
                    }
                    is NetworkResult.Failure -> applyCreateFailure(result.error)
                }
            }
        }

        private fun applyCreateFailure(error: NetworkError) {
            // A username taken after its availability check must not still read "Available" on Basic info.
            val unavailable =
                when (createErrorCode(error)) {
                    "USERNAME_TAKEN" -> UsernameCheckStatus.Unavailable("taken")
                    "USERNAME_RESERVED" -> UsernameCheckStatus.Unavailable("reserved")
                    else -> null
                }
            // A refusal about the email or the username is fixed on Basic info, so it's said there, under its fields.
            val code = createErrorCode(error)
            val backToBasicInfo = code != null && (code.startsWith("EMAIL_") || code.startsWith("USERNAME_"))
            _state.update {
                it.copy(
                    isCreating = false,
                    currentStep = if (backToBasicInfo) CreateBusinessStep.LegalInfo else it.currentStep,
                    submitError = createErrorMessage(error),
                    usernameStatus = unavailable ?: it.usernameStatus,
                )
            }
        }

        private suspend fun finishCreation(
            businessId: String,
            publish: Boolean,
        ) {
            if (publish) {
                val result = businessesRepository.publishBusiness(businessId)
                if (result is NetworkResult.Failure) {
                    _state.update {
                        it.copy(
                            isCreating = false,
                            submitError =
                                "Your draft was saved, but publishing failed. " +
                                    result.error.displayMessage("Please try again."),
                        )
                    }
                    return
                }
            }
            pendingEvent.value = CreateBusinessOutboundEvent.OpenBusinessDashboard(businessId)
        }

        /**
         * Keep the saved draft on review if its logo failed, so the warning
         * can be read and the owner can retry or explicitly open the draft.
         */
        private suspend fun uploadLogoIfNeeded(businessId: String): Boolean {
            val current = _state.value
            val pick = current.logoPick?.takeIf { !current.logoSkipped } ?: return true
            val result =
                uploadRepository.uploadBusinessMedia(
                    businessId = businessId,
                    type = "logo",
                    file = UploadFile(pick.fileName, pick.mimeType, pick.bytes),
                )
            return when (result) {
                is NetworkResult.Success -> {
                    _state.update { it.copy(logoPick = null, logoUploadWarning = null, logoUploaded = true) }
                    true
                }
                is NetworkResult.Failure ->
                    {
                        _state.update {
                            it.copy(
                                logoUploadWarning =
                                    "Your draft was saved, but the logo didn't upload. " +
                                        "Retry, or open the draft to add it later.",
                            )
                        }
                        false
                    }
            }
        }

        private fun scheduleUsernameCheck(username: String) {
            usernameCheckJob?.cancel()
            if (username.length < MIN_BUSINESS_USERNAME_LENGTH) {
                _state.update { it.copy(usernameStatus = UsernameCheckStatus.Idle) }
                return
            }
            _state.update { it.copy(usernameStatus = UsernameCheckStatus.Checking) }
            usernameCheckJob =
                viewModelScope.launch {
                    delay(USERNAME_CHECK_DEBOUNCE_MS)
                    when (val result = businessesRepository.checkUsername(username)) {
                        is NetworkResult.Success -> {
                            if (_state.value.cleanedUsername != username) return@launch
                            _state.update {
                                it.copy(
                                    usernameStatus =
                                        if (result.data.available) {
                                            UsernameCheckStatus.Available
                                        } else {
                                            UsernameCheckStatus.Unavailable(result.data.reason)
                                        },
                                )
                            }
                        }
                        is NetworkResult.Failure -> {
                            if (_state.value.cleanedUsername != username) return@launch
                            _state.update { it.copy(usernameStatus = UsernameCheckStatus.Idle) }
                        }
                    }
                }
        }

        // MARK: - Chrome derivation

        private fun computeChrome(state: CreateBusinessUiState): WizardChrome {
            val label =
                WizardProgressLabel.StepOf(
                    current = state.currentStep.stepNumber,
                    total = CreateBusinessStep.TOTAL_STEPS,
                )
            val fraction =
                state.currentStep.stepNumber.toFloat() / CreateBusinessStep.TOTAL_STEPS.toFloat()
            return WizardChrome(
                title = "Create business",
                progressLabel = label,
                progressFraction = fraction,
                leading =
                    if (state.currentStep == CreateBusinessStep.PickCategory) {
                        WizardLeadingControl.Close
                    } else {
                        WizardLeadingControl.Back
                    },
                primaryCtaLabel = primaryLabel(state),
                primaryCtaEnabled = primaryEnabled(state),
                secondaryCta =
                    if (state.currentStep == CreateBusinessStep.Confirm) {
                        WizardSecondaryCta(
                            label = if (state.createdBusinessId != null) "Open draft" else "Save as draft",
                            testTag = "createBusiness_saveDraft",
                        )
                    } else {
                        null
                    },
                isSubmitting = state.isCreating,
                dirty = isDirty(state),
                showsProgressBar = true,
            )
        }

        private fun primaryLabel(state: CreateBusinessUiState): String =
            when (state.currentStep) {
                CreateBusinessStep.PickCategory -> "Continue"
                CreateBusinessStep.LegalInfo -> "Next"
                CreateBusinessStep.Profile -> if (state.locationSkipped) "Skip" else "Next"
                // RN's review step publishes ("Publish"), with Save as Draft as
                // the ghost — native previously created an unpublished business
                // and called it "Confirm", so nothing ever went live.
                CreateBusinessStep.Confirm ->
                    when {
                        state.logoUploadWarning != null -> "Retry logo and publish"
                        state.createdBusinessId != null -> "Retry publish"
                        else -> "Publish"
                    }
            }

        private fun primaryEnabled(state: CreateBusinessUiState): Boolean =
            when (state.currentStep) {
                // While searching, a result or the custom row is picked first, so
                // Continue never carries on with a tile the owner has moved past.
                CreateBusinessStep.PickCategory -> !state.isSearchActive && state.categoryName != null
                CreateBusinessStep.LegalInfo -> state.isBasicInfoValid && !state.isCreating
                CreateBusinessStep.Profile -> !state.isCreating
                CreateBusinessStep.Confirm -> state.isBasicInfoValid && !state.isCreating
            }

        /**
         * The wizard is pristine only while it still shows step 1 with the
         * default category, no active search, and no identity typed in — that
         * is the one state where closing needs no discard confirmation.
         */
        private fun isDirty(state: CreateBusinessUiState): Boolean {
            val untouchedCategoryStep =
                state.currentStep == CreateBusinessStep.PickCategory &&
                    state.selectedCategory == BusinessCategory.Home &&
                    state.selectedListing == null &&
                    state.customCategory.isEmpty() &&
                    !state.isSearchActive
            return !(untouchedCategoryStep && isIdentityEmpty(state))
        }

        private fun isIdentityEmpty(state: CreateBusinessUiState): Boolean =
            state.businessName.isEmpty() &&
                state.username.isEmpty() &&
                state.email.isEmpty()

        /**
         * Search is typed in lowercase, so "web design" is saved as "Web design";
         * anything with its own capitals ("iPhone repair", "DJ") stays as typed.
         */
        private fun customCategoryName(text: String): String =
            if (text == text.lowercase()) text.replaceFirstChar { it.uppercase() } else text

        private fun usernameUnavailableMessage(reason: String?): String =
            when (reason) {
                "reserved" -> "This username is reserved. Please choose a different one."
                "taken" -> "This username is already taken."
                else -> "Please choose a valid username."
            }

        private fun createErrorCode(error: NetworkError): String? =
            (error as? NetworkError.ClientError)?.body?.let { body ->
                runCatching { JSONObject(body).optString("code").takeIf { it.isNotBlank() } }
                    .getOrNull()
            }

        private fun createErrorMessage(error: NetworkError): String {
            val code = createErrorCode(error)
            return when (code) {
                // Servers since the December 2026 fix accept the owner's own email; an older one still refuses it.
                "EMAIL_IS_PERSONAL" ->
                    "This email is already used by your personal account. " +
                        "Try using a business-specific email."
                "EMAIL_TAKEN" ->
                    "This email belongs to another Pantopus account. Use a different email."
                "USERNAME_RESERVED" ->
                    "This username is reserved. Please choose a different one."
                "USERNAME_TAKEN" ->
                    "This username is already taken. Please choose a different one."
                "RATE_LIMITED" ->
                    "You've created too many businesses recently. Please try again tomorrow."
                else -> error.message
            }
        }

        companion object {
            private const val USERNAME_CHECK_DEBOUNCE_MS = 300L
            private const val REQUIRED_FIELDS_MESSAGE = "Name, username, and email are required."
        }
    }
