@file:Suppress("PackageNaming", "TooManyFunctions", "LargeClass")

package app.pantopus.android.ui.screens.compose.gig

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPlaceDto
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealSubjectDto
import app.pantopus.android.data.api.models.deals.DealTermsDto
import app.pantopus.android.data.api.models.deals.RequirementPickDto
import app.pantopus.android.data.api.models.geo.GeoResolveRequest
import app.pantopus.android.data.api.models.geo.GeoSuggestion
import app.pantopus.android.data.api.models.geo.NormalizedAddress
import app.pantopus.android.data.api.models.gigs.CareDetailsDto
import app.pantopus.android.data.api.models.gigs.EventDetailsDto
import app.pantopus.android.data.api.models.gigs.LogisticsDetailsDto
import app.pantopus.android.data.api.models.gigs.MagicDraftDto
import app.pantopus.android.data.api.models.gigs.MagicDraftRequest
import app.pantopus.android.data.api.models.gigs.MagicDraftResponse
import app.pantopus.android.data.api.models.gigs.MagicPostBody
import app.pantopus.android.data.api.models.gigs.MagicPostLocation
import app.pantopus.android.data.api.models.gigs.MagicPostResponse
import app.pantopus.android.data.api.models.gigs.MagicTaskItemDto
import app.pantopus.android.data.api.models.gigs.RemoteDetailsDto
import app.pantopus.android.data.api.models.gigs.UrgentDetailsDto
import app.pantopus.android.data.api.models.homedashboard.HireSeasonalChecklistItemRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.mayHaveArrived
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GeoApi
import app.pantopus.android.data.api.services.HomesApi
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.gigs.GigDraftQueue
import app.pantopus.android.data.gigs.GigFormReply
import app.pantopus.android.data.gigs.GigFound
import app.pantopus.android.data.gigs.GigQueuedDraft
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.AskedInChat
import app.pantopus.android.ui.screens.deals.DealSaved
import app.pantopus.android.ui.screens.deals.DealSaver
import app.pantopus.android.ui.screens.deals.LiveDeal
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.Reading
import app.pantopus.android.ui.screens.deals.goesFirst
import app.pantopus.android.ui.screens.deals.handle.DealPriority
import app.pantopus.android.ui.screens.deals.handle.HandleItTerms
import app.pantopus.android.ui.screens.deals.handle.MustRow
import app.pantopus.android.ui.screens.deals.handle.NegotiateTerms
import app.pantopus.android.ui.screens.deals.permission
import app.pantopus.android.ui.screens.deals.without
import app.pantopus.android.ui.screens.shared.wizard.WizardChrome
import app.pantopus.android.ui.screens.shared.wizard.WizardLeadingControl
import app.pantopus.android.ui.screens.shared.wizard.WizardModel
import app.pantopus.android.ui.screens.shared.wizard.WizardProgressLabel
import app.pantopus.android.ui.screens.shared.wizard.WizardSecondaryCta
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeParseException
import java.util.UUID
import javax.inject.Inject

/**
 * Aggregate UI state for the Post-a-Task wizard. Combined into a single
 * [StateFlow] so the screen can derive [WizardChrome] off of it without
 * reading several separate flows.
 */
data class GigComposeUiState(
    val form: GigComposeFormState = GigComposeFormState.EMPTY,
    val isSubmitting: Boolean = false,
    val createdGigId: String? = null,
    val errorMessage: String? = null,
    /** A quiet note, e.g. a posted task that couldn't be linked to its checklist item. */
    val infoMessage: String? = null,
    /**
     * E.1 — the composer picker sheet currently presented over the wizard,
     * or null. Transient UI state — never persisted to [SavedStateHandle]
     * (a half-open sheet shouldn't survive process death).
     */
    val activeSheet: GigPickerSheet? = null,
    /** P0.1 — true while the magic-draft parse call is in flight. */
    val isParsingDraft: Boolean = false,
    /** P0.1 — backend follow-up question shown under the describe field. */
    val clarifyingQuestion: String? = null,
    /** P0.2 — in-flight / failed photo uploads (uploaded URLs live in [form.photoIds]). */
    val photoUploads: List<GigComposePhotoUpload> = emptyList(),
    /** "Typical: $35 to $55 for about an hour. …" under the price; null when there is no range to show. */
    val typicalPrice: GigTypicalPrice? = null,
    /** A12.8 — smart-template chips for the empty describe state. */
    val templates: List<GigComposeTemplate> = emptyList(),
    /** A12.8 — magic-post result driving the success step (undo + counts). */
    val postResult: GigComposePostResult? = null,
    /** A12.8 — true right after a successful undo ("Task undone" toast). */
    val showUndoneToast: Boolean = false,
    /**
     * P6c — businesses the user can post on behalf of. Empty (no
     * businesses or fetch failed) keeps the identity chip static.
     */
    val identityOptions: List<GigComposeIdentityOption> = emptyList(),
    /** Address suggestions under the "A place" Street field (`GET /api/geo/autocomplete`). */
    val addressSuggestions: List<GeoSuggestion> = emptyList(),
    val isFindingAddress: Boolean = false,
    val addressSearchError: String? = null,
    /** `YourAddress` — true while the primary Home loads, and why it can't be used. */
    val isLoadingHome: Boolean = false,
    val homeAddressError: String? = null,
    /** What a job of this kind can include (`gig_scope`); null while the switch is off. */
    val includes: IncludesUi? = null,
    /** "Let Pantopus handle it" is offered (`deal_agent`). */
    val offersHandleIt: Boolean = false,
    /** The one sheet, open with what is typed in it; it counts only after "Use these instructions". */
    val handleItSheet: HandleItTerms? = null,
    /** "Negotiate for me" (`deal_negotiation`), on a task that takes bids. */
    val canNegotiate: Boolean = false,
    /** What Pantopus could do with the sheet's terms, once the task is posted. */
    val reading: Reading = Reading(),
    val handleItTries: Int = 0,
    /** The fields of the sheet that still have what they said in the chat. */
    val said: List<String> = emptyList(),
    /** What goes first at the same price, as it was read with the instructions: "Morning first". */
    val goesFirst: String? = null,
    /** Until when bids are compared, as it was read with the instructions of a task without a day. */
    val agreedUntil: String? = null,
    /** What became of the instructions once the task was up. */
    val instructions: PostedInstructions = PostedInstructions.None,
    /** Why they aren't on, in the server's words. */
    val instructionsWhy: String? = null,
)

internal val GigComposeFormState.hasDay: Boolean get() = scheduleType == GigComposeScheduleType.OneTime && scheduledStartISO != null

/** Only a task that takes bids has something to negotiate. */
internal val GigComposeUiState.takesBids: Boolean get() = form.way == GigEngagementMode.Quotes

/** Whether the chosen level counts for this task as it is now. Somebody can be reserved at a set price too. */
internal fun GigComposeUiState.counts(terms: HandleItTerms): Boolean =
    canNegotiate &&
        when (terms.negotiate.level) {
            DealLevelDto.HANDLE -> form.way != GigEngagementMode.InstantAccept
            DealLevelDto.NEGOTIATE -> takesBids
            else -> false
        }

/** What is read and turned on: the terms with the level that counts. */
private fun GigComposeUiState.toDto(terms: HandleItTerms): DealTermsDto {
    val asIs = if (counts(terms)) terms else terms.copy(negotiate = terms.negotiate.at(DealLevelDto.ASSIST))
    return asIs.toDto(askedOfHelpers(), bids = takesBids)
}

/** What the helper is asked for, as the one sheet lists it; by its keys alone while the list isn't here yet. */
internal fun GigComposeUiState.askedOfHelpers(): List<MustRow> =
    includes?.asked(form.includes).orEmpty().ifEmpty {
        form.includes.orEmpty().filterValues { it == RequirementPickDto.BY_HELPER }.keys.map { MustRow(it, it) }
    }

/** The instructions of a task that has just been posted. [Changed]: they mean something else by now, and have to be read once more. */
enum class PostedInstructions { None, Saving, Saved, Changed, Failed }

/** The server said that nothing came of the last try: the same form is safe to send. */
private val GigComposeUiState.mayTryAgain: Boolean get() = form.reply == GigFormReply.NotThere && errorMessage != null

/** The task was posted before this form was sent again, and it can still be changed. */
private val GigComposeUiState.editsPosted: Boolean get() = postResult?.alreadyPosted?.canEdit == true

private val DealSaved.asInstructions: PostedInstructions
    get() =
        when (this) {
            is DealSaved.Done -> PostedInstructions.Saved
            is DealSaved.Problems -> PostedInstructions.Changed
            is DealSaved.Refused -> if (changed) PostedInstructions.Changed else PostedInstructions.Failed
            is DealSaved.Exists -> PostedInstructions.Failed
        }

private val DealSaved.why: String?
    get() =
        when (this) {
            is DealSaved.Done -> null
            is DealSaved.Problems -> list.firstOrNull()?.line
            is DealSaved.Refused -> words
            is DealSaved.Exists -> words
        }

/**
 * A12.8 — drives the describe-first 4-step + success Post-a-Task wizard.
 * Both paths submit through `POST /api/gigs/magic-post` via
 * [GigsRepository.magicPost] and expose [WizardChrome] for the shared
 * [app.pantopus.android.ui.screens.shared.wizard.WizardShell].
 *
 * Scalar form state is mirrored into [SavedStateHandle] (new
 * `composeGig2.*` keys, so stale 6-step snapshots are ignored). Module
 * objects + items are kept in-memory only — they don't survive process
 * death (config changes keep the VM alive, so rotation is safe).
 */
@HiltViewModel
@Suppress("LongParameterList")
open class GigComposeViewModel
    @Inject
    constructor(
        private val repository: GigsRepository,
        private val savedStateHandle: SavedStateHandle,
        private val networkMonitor: NetworkMonitor,
        private val filesRepository: FilesRepository,
        private val draftQueue: GigDraftQueue,
        private val businessesRepository: BusinessesRepository,
        private val geoApi: GeoApi,
        private val homesApi: HomesApi,
        private val deals: DealsRepository? = null,
        private val switches: DealSwitches? = null,
    ) : ViewModel(),
        WizardModel {
        /** The draft this form was opened from; saving it again replaces it, and posting takes it off the list. */
        private val opened: GigQueuedDraft? =
            savedStateHandle.get<String>(DRAFT_KEY)?.let { id -> draftQueue.drafts.value.firstOrNull { it.id == id } }

        private val _state =
            MutableStateFlow(GigComposeUiState(form = restoreFormState()))

        /** Combined UI state consumed by [GigComposeWizardScreen]. */
        val state: StateFlow<GigComposeUiState> = _state.asStateFlow()

        /** One-shot navigation events the screen reacts to. */
        val pendingEvent = MutableStateFlow<GigComposeOutboundEvent?>(null)

        /**
         * Set by a Home seasonal-checklist "Hire" (nav args [CHECKLIST_HOME_KEY]
         * / [CHECKLIST_ITEM_KEY]): the posted task is linked back to that item once.
         */
        private val checklistLink: GigChecklistLink? =
            GigChecklistLink.from(
                savedStateHandle.get<String>(CHECKLIST_HOME_KEY),
                savedStateHandle.get<String>(CHECKLIST_ITEM_KEY),
            )

        /**
         * P0.1 — in-flight debounce + magic-draft call for the Magic Task
         * parse. Cancelled (which also aborts the HTTP call) whenever new
         * describe input arrives.
         */
        private var detectionJob: Job? = null

        /**
         * P0.1 — field keys the user has manually edited. The magic-draft
         * prefill skips these so a backend parse never stomps explicit
         * input. Persisted alongside the form so restore keeps the rule, and
         * kept in a draft, so opening one again never undoes a choice.
         */
        private val touchedFields: MutableSet<String> =
            (savedStateHandle.get<ArrayList<String>>(KEY_TOUCHED) ?: draftToRestore()?.let(::touchedIn).orEmpty()).toMutableSet()

        /** P0.2 — picked-photo bytes held for upload + tap-to-retry. */
        private val pendingPhotoBytes = mutableMapOf<String, GigComposePickedPhoto>()

        /** P0.2 — per-tile upload jobs so remove can cancel in flight. */
        private val uploadJobs = mutableMapOf<String, Job>()

        /** A12.8 — last backend draft, echoed as `ai_draft_json` + module fallbacks. */
        private var lastDraft: MagicDraftDto? = null

        /** A12.8 — confidence of [lastDraft], forwarded as `ai_confidence`. */
        private var lastConfidence: Double? = null

        /** A12.8 — templates fetched once per VM (silent failure). */
        private var templatesLoaded = false

        /** P6c — my-businesses fetched once per VM (silent failure). */
        private var identitiesLoaded = false

        /**
         * P6c — id of the draft this session already parked in the
         * offline queue, so repeated failed submits replace instead of
         * stacking duplicates.
         */
        private var queuedDraftId: String? = opened?.id

        /** The person was told that this form's task may be there already: the next press sends it all the same. */
        private var saidMaybeThere = false

        /** The typical price being read; a newer length or place supersedes it. */
        private var typicalPriceJob: Job? = null

        /** The in-flight "A place" address lookup; a newer one supersedes it. */
        private var addressJob: Job? = null
        private var addressRevision = 0

        private var includesJob: Job? = null

        /** The category and the words the list on show was read for. */
        private var includesFor: Pair<GigComposeCategory, String>? = null
        private val saver = deals?.let(::DealSaver)
        private val readBack =
            deals?.let { repo ->
                ReadBack<DealTermsDto, DealPreviewResponse>(viewModelScope, { it.level to it.auto }) {
                    repo.preview(DealRole.Poster, it, draft = draftSubject(), asksAge = false, said = _state.value.said.ifEmpty { null })
                }
            }

        /** The deal that was made for the task just posted: an undo takes it along. */
        internal var postedDeal: String? = null
            private set

        init {
            // What came with a draft counts from now on as if it was set here.
            if (touchedFields.isNotEmpty()) savedStateHandle[KEY_TOUCHED] = ArrayList(touchedFields)
            savedStateHandle.get<ArrayList<String>>(KEY_AGREED)?.let { read ->
                _state.update { it.copy(goesFirst = read.goesFirst(), agreedUntil = savedStateHandle[KEY_AGREED_UNTIL]) }
            }
            // Words brought from another screen ([WORDS_KEY]), unless this form already has its own.
            val words = savedStateHandle.get<String>(WORDS_KEY)
            if (!words.isNullOrBlank() && _state.value.form.describeText.isBlank()) setDescribeText(words)
            AskedInChat.task()?.takeIf { !_state.value.form.hasAnyData }?.let(::startFrom)
            HandleItTerms.fromWords(savedStateHandle.get<ArrayList<String>>(KEY_SHEET))?.let(::showHandleIt)
            followSwitches()
        }

        /**
         * A task that was said in the chat ("Review task"; docs/product/deal-agent/19-short-sheet-contract.md, section 3): it opens
         * where something is still missing, and is posted by its own button like any other.
         */
        private fun startFrom(asked: AskedInChat.Task) {
            val task = asked.task
            val start = task.start
            listOf(FIELD_CATEGORY, FIELD_TITLE, FIELD_DESCRIPTION, FIELD_SCHEDULE, FIELD_LENGTH, FIELD_INCLUDES).forEach(::markTouched)
            // What nobody said stays the server's to fill in.
            val terms = HandleItTerms.from(asked.terms).copy(until = null)
            agree(asked.agreed)
            _state.update {
                it.copy(
                    said = asked.said.without(HandleItTerms.UNTIL to true),
                    form =
                        it.form.copy(
                            step = GigComposeStep.FillGaps.ordinal0,
                            describeText = task.description ?: task.title.orEmpty(),
                            title = task.title.orEmpty(),
                            description = task.description.orEmpty(),
                            category = GigComposeCategory.fromBackendCategory(task.category),
                            length = GigTaskLength.nearest(task.hours),
                            scheduleType = if (start == null) GigComposeScheduleType.Flexible else GigComposeScheduleType.OneTime,
                            scheduledStartISO = start,
                            deadlineISO = task.end,
                            includes = task.requirements.associate { one -> one.key to one.by },
                            engagementOverride = GigEngagementMode.Quotes,
                            handleIt = terms,
                        ),
                )
            }
            if (asked.opensSheet) savedStateHandle[KEY_SHEET] = terms.toWords()
            persist()
        }

        // MARK: - What the job includes, and "Let Pantopus handle it" (docs/product/deal-agent)

        private fun followSwitches() {
            val now = switches ?: return
            viewModelScope.launch {
                now.scopeOn.collect { on ->
                    _state.update { it.copy(includes = if (on) it.includes ?: IncludesUi() else null) }
                    // Off again while the app was open: back to the steps as they were.
                    if (!on && _state.value.form.currentStep == GigComposeStep.Includes) transitionTo(GigComposeStep.BudgetMode)
                    if (on) loadIncludes()
                }
            }
            viewModelScope.launch { now.dealsOn.collect { on -> _state.update { it.copy(offersHandleIt = on) } } }
            viewModelScope.launch { now.talksOn.collect { on -> _state.update { it.copy(canNegotiate = on) } } }
            viewModelScope.launch {
                readBack?.reading?.collect { read ->
                    _state.update { it.copy(reading = read) }
                    val terms = _state.value.handleItSheet ?: return@collect
                    val filled = terms.copy(negotiate = terms.negotiate.withFirst(read))
                    if (filled != terms) showHandleIt(filled)
                }
            }
        }

        /** The category's list, with the rows the task's words name. What the person tapped themself stays. */
        fun loadIncludes(again: Boolean = false) {
            val repo = deals ?: return
            val form = _state.value.form
            val category = form.category
            if (_state.value.includes == null || category == null) return
            val text = listOf(form.title, form.description, form.describeText).filter { it.isNotBlank() }.joinToString(". ")
            if (!again && includesFor == category to text) return
            includesFor = category to text
            includesJob?.cancel()
            includesJob =
                viewModelScope.launch {
                    val reply = (repo.requirements(category.backendLabel, text) as? NetworkResult.Success)?.data
                    if (reply == null) includesFor = null
                    _state.update { state ->
                        if (state.includes == null) return@update state
                        val list =
                            reply?.let { IncludesUi(it.items, it.max, suggestion = it.suggestion) } ?: IncludesUi(failed = true)
                        val picks = if (FIELD_INCLUDES in touchedFields) followed(state.form.includes.orEmpty(), list) else list.named
                        state.copy(includes = list, form = if (reply == null) state.form else state.form.copy(includes = picks))
                    }
                    persist()
                    // A kind of job without a list has no such step.
                    if (reply?.items?.isEmpty() == true && _state.value.form.currentStep == GigComposeStep.Includes) {
                        transitionTo(GigComposeStep.BudgetMode)
                    }
                }
        }

        /** Rows that were tapped here stay as they are; without a record of them every row is theirs. */
        private fun followed(
            mine: Includes,
            list: IncludesUi,
        ): Includes {
            val own = savedStateHandle.get<ArrayList<String>>(KEY_OWN_ROWS)?.toSet() ?: list.offers.orEmpty().map { it.key }.toSet()
            return mine.following(list, own)
        }

        fun setIncludes(picks: Includes) {
            val before = _state.value.form.includes.orEmpty()
            val known = savedStateHandle.get<ArrayList<String>>(KEY_OWN_ROWS)
            // The first tap begins the record. Rows that came with a draft or a card are theirs already.
            if (known != null || FIELD_INCLUDES !in touchedFields) {
                savedStateHandle[KEY_OWN_ROWS] = ArrayList((known.orEmpty() + picks.changedFrom(before)).distinct())
            }
            markTouched(FIELD_INCLUDES)
            _state.update { state ->
                val order = state.includes?.offers.orEmpty().map { it.key }
                state.copy(form = state.form.copy(includes = picks.toSortedMap(compareBy { order.indexOf(it) })))
            }
            persist()
        }

        /** "Skip this": the job includes nothing in particular, and helpers aren't asked. */
        private fun skipIncludes() {
            setIncludes(emptyMap())
            // Nothing is ticked later either.
            savedStateHandle.remove<ArrayList<String>>(KEY_OWN_ROWS)
            transitionTo(GigComposeStep.BudgetMode)
        }

        fun openHandleIt() = showHandleIt(_state.value.form.handleIt ?: HandleItTerms())

        fun changeHandleIt(terms: HandleItTerms) {
            _state.update { ui -> ui.copy(said = ui.handleItSheet?.let { terms.still(ui.said, it) } ?: ui.said) }
            showHandleIt(terms)
        }

        fun closeHandleIt() = showHandleIt(null)

        /** Open or not, the sheet is as it was after the app was put away. */
        private fun showHandleIt(terms: HandleItTerms?) {
            savedStateHandle[KEY_SHEET] = terms?.toWords()
            _state.update { it.copy(handleItSheet = terms, handleItTries = if (terms == null) 0 else it.handleItTries) }
            val state = _state.value
            readBack?.follow(terms?.let(state::toDto))
        }

        fun readInstructionsAgain() {
            readBack?.again()
        }

        /** The task as it stands here, for what an instruction would mean: nothing of it is stored. */
        private fun draftSubject(): DealSubjectDto {
            val form = _state.value.form
            val timed = form.hasDay
            return DealSubjectDto(
                type = DealSubjectDto.DRAFT,
                category = form.category?.backendLabel ?: "Other",
                requirements = form.includes.toPicks(),
                estimatedDuration = form.length?.hours,
                scheduleType = if (timed) "scheduled" else "flexible",
                scheduledStart = form.scheduledStartISO.takeIf { timed },
                timeWindowStart = form.scheduledStartISO.takeIf { timed },
                timeWindowEnd = form.deadlineISO.takeIf { timed },
                deadline = form.deadlineISO,
                engagementMode = form.way.wireValue,
                payType = form.way.payType,
                price = form.priceValue.takeIf { form.way.asksPrice },
                location = form.locationMode?.let { composedLocation(it, form) }?.let { place -> placeOf(place.latitude, place.longitude) },
            )
        }

        private fun placeOf(
            latitude: Double?,
            longitude: Double?,
        ): DealPlaceDto? = if (latitude == null || longitude == null) null else DealPlaceDto(latitude, longitude)

        /** Kept with the draft: nothing is looked at, sent or started before "Post task". */
        fun useHandleIt() {
            val state = _state.value
            val terms = state.handleItSheet
            if (terms != null) {
                val offers = state.takesBids && state.counts(terms)
                val wrong = if (offers) terms.negotiate.problems(state.askedOfHelpers(), terms.must, terms.limitCents) else emptyList()
                val read = state.reading.read?.takeIf { state.reading.settled && it.problems.isEmpty() }
                if (wrong.isNotEmpty() || read == null) {
                    _state.update { it.copy(handleItTries = it.handleItTries + 1) }
                    return
                }
                agree(read.permission)
                // A task without a day is compared for two days from now: from the moment that was read, not from every later look.
                val until = read.terms.until.takeIf { terms.until == null && !state.form.hasDay }
                savedStateHandle[KEY_AGREED_UNTIL] = until
                _state.update { it.copy(agreedUntil = until) }
            }
            _state.update { it.copy(form = it.form.copy(handleIt = it.handleItSheet)) }
            closeHandleIt()
            persist()
        }

        /** What was read on the sheet, word for word: only that is turned on once the task is up. */
        private fun agree(permission: List<String>) {
            savedStateHandle[KEY_AGREED] = ArrayList(permission)
            _state.update { it.copy(goesFirst = permission.goesFirst()) }
        }

        fun keepManual() {
            _state.update { it.copy(form = it.form.copy(handleIt = null)) }
            closeHandleIt()
            persist()
        }

        /** The task is up: now its instructions. When they can't be saved the task stays, and the app says so. */
        fun saveInstructions() {
            val state = _state.value
            val gigId = state.createdGigId ?: return
            val terms = state.form.handleIt ?: return
            val by = saver?.takeIf { state.offersHandleIt && state.form.way != GigEngagementMode.InstantAccept } ?: return
            if (state.instructions == PostedInstructions.Saving) return
            _state.update { it.copy(instructions = PostedInstructions.Saving) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    if (state.postResult?.alreadyPosted != null && !areMissing(gigId)) return@withContext
                    val until = savedStateHandle.get<String>(KEY_AGREED_UNTIL).takeIf { !state.form.hasDay }
                    val asIs = state.toDto(terms.copy(until = terms.until ?: until))
                    // What was read on the sheet, word for word: anything else is read once more first.
                    val agreed = savedStateHandle.get<ArrayList<String>>(KEY_AGREED)?.toList()
                    val saved = by.save(DealRole.Poster, asIs, gigId, agreed = agreed)
                    val deal = (saved as? DealSaved.Done)?.dealId
                    // Taken back while they were being saved: they go with their task.
                    if (deal != null && _state.value.createdGigId != gigId) {
                        deals?.delete(deal)
                        return@withContext
                    }
                    postedDeal = deal
                    _state.update { it.copy(instructions = saved.asInstructions, instructionsWhy = saved.why) }
                }
            }
        }

        /** A task that was up before this form was sent again: instructions that are on already stay as they are. */
        private suspend fun areMissing(gigId: String): Boolean {
            val live = saver?.liveOn(gigId)
            if (live is LiveDeal.None) return true
            // An undo of the post still takes them along.
            postedDeal = (live as? LiveDeal.On)?.id
            val shows = if (live is LiveDeal.On) PostedInstructions.None else PostedInstructions.Failed
            _state.update { it.copy(instructions = shows, instructionsWhy = null) }
            return false
        }

        /** The sheet of the posted task, with what was chosen here: there it is read as it stands now, and turned on by its own button. */
        fun readPostedInstructions() {
            val state = _state.value
            val gigId = state.createdGigId ?: return
            val terms = state.form.handleIt ?: return
            AskedInChat.give(
                AskedInChat.handleIt(gigId),
                AskedInChat.Work(state.toDto(terms), state.said, keepsUntil = terms.until != null),
            )
            DeepLinkRouter.handleOver("pantopus://deals/new?role=poster&about=$gigId")
        }

        /** Back from that sheet: whether they were turned on there, and which. */
        fun checkPostedInstructions() {
            val state = _state.value
            val gigId = state.createdGigId ?: return
            val repo = deals?.takeIf { state.instructions == PostedInstructions.Changed } ?: return
            viewModelScope.launch {
                val opening = (repo.preview(DealRole.Poster, DealTermsDto(), gigId, asksAge = false) as? NetworkResult.Success)?.data
                val ruleId = opening?.ruleId ?: return@launch
                val page = (repo.page(ruleId) as? NetworkResult.Success)?.data?.takeIf { it.state == DealPageResponse.ON } ?: return@launch
                if (_state.value.createdGigId != gigId) return@launch
                // An undo of the post takes them along.
                postedDeal = ruleId
                _state.update {
                    it.copy(form = it.form.copy(handleIt = HandleItTerms.from(page.terms)), instructions = PostedInstructions.Saved)
                }
            }
        }

        private fun String?.local() = this?.let { runCatching { Instant.parse(it).atZone(ZoneId.systemDefault()) }.getOrNull() }

        /** The hour it has to be done by, when that is on the day it starts. */
        private fun windowEnd(): LocalTime? {
            val form = _state.value.form
            val end = form.deadlineISO.local() ?: return null
            return end.toLocalTime().takeIf { end.toLocalDate() == form.scheduledStartISO.local()?.toLocalDate() }
        }

        /** When the job has to be done on its day; null leaves it open. */
        fun setWindowEnd(time: LocalTime?) {
            val start = _state.value.form.scheduledStartISO?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return
            val zone = ZoneId.systemDefault()
            val end = time?.let { start.atZone(zone).toLocalDate().atTime(it).atZone(zone).toInstant() }
            setDeadline(end?.takeIf { it.isAfter(start) }?.toString())
        }

        /** The steps this task goes through, in order. */
        private fun stepsOf(state: GigComposeUiState): List<GigComposeStep> =
            listOfNotNull(
                GigComposeStep.Describe,
                GigComposeStep.FillGaps,
                GigComposeStep.Includes.takeIf { state.includes?.applies == true },
                GigComposeStep.BudgetMode,
                GigComposeStep.Review,
            )

        // MARK: - WizardModel

        override val chrome: WizardChrome
            get() = computeChrome(_state.value)

        override fun onLeading() {
            val current = _state.value.form.currentStep
            when (leadingControl(current)) {
                WizardLeadingControl.Back -> goBack()
                WizardLeadingControl.Close -> pendingEvent.value = GigComposeOutboundEvent.Dismiss
            }
        }

        override fun onDiscard() {
            pendingEvent.value = GigComposeOutboundEvent.Dismiss
        }

        /**
         * P6c — "Save draft" on the close confirm: park the scalar form
         * snapshot in the offline queue, then dismiss. The Gigs feed
         * surfaces the pending draft with Post now / Discard.
         */
        override fun onSaveDraft() {
            enqueueDraft()
            pendingEvent.value = if (_state.value.includes != null) GigComposeOutboundEvent.DraftSaved else GigComposeOutboundEvent.Dismiss
        }

        override fun onPrimary() {
            viewModelScope.launch { advance() }
        }

        override fun onSecondary() {
            val form = _state.value.form
            when {
                form.currentStep == GigComposeStep.Success ->
                    pendingEvent.value = GigComposeOutboundEvent.Dismiss
                form.currentStep == GigComposeStep.Includes -> skipIncludes()
                form.currentStep in SAVES_A_DRAFT && _state.value.includes != null -> onSaveDraft()
                form.currentStep == GigComposeStep.Describe && form.composeMode == ComposeMode.Magic ->
                    setComposeMode(ComposeMode.Manual)
            }
        }

        fun acknowledgeEvent() {
            pendingEvent.value = null
        }

        /**
         * Seed the form's category once on entry (e.g. when the user
         * arrives from the Gigs feed with `handyman` selected). No-op
         * if a category is already set or the form was restored from
         * SavedStateHandle.
         */
        fun preselectCategoryIfNeeded(category: GigComposeCategory?) {
            if (category == null) return
            val current = _state.value.form
            if (current.category != null || current.hasAnyData) return
            // A preselected category means the user already chose one, so
            // land on the manual picker (tile pre-selected) rather than Magic.
            _state.update { it.copy(form = it.form.copy(composeMode = ComposeMode.Manual, category = category)) }
            persist()
        }

        // MARK: - A12.8 Magic Task

        /** Switch the step-1 entry mode (Magic describe ⇄ manual picker). */
        fun setComposeMode(mode: ComposeMode) {
            _state.update { it.copy(form = it.form.copy(composeMode = mode)) }
            persist()
        }

        /**
         * Update the plain-English describe text and (re)schedule a
         * debounced parse. P0.1 — the parse is the real backend
         * `POST /api/gigs/magic-draft` call; the [detectArchetype] keyword
         * matcher remains the offline / short-input fallback. Cancelling
         * [detectionJob] also cancels any magic-draft call still in flight.
         */
        fun setDescribeText(text: String) {
            val clamped = text.take(GigComposeLimits.DESCRIBE_MAX)
            _state.update { it.copy(form = it.form.copy(describeText = clamped)) }
            persist()
            detectionJob?.cancel()
            detectionJob =
                viewModelScope.launch {
                    delay(DETECTION_DEBOUNCE_MS)
                    parseDescribe(clamped)
                }
        }

        /**
         * A12.8 — fetch the smart-template chip row once. Failures are
         * silent — the describe step renders fine without templates.
         */
        fun loadTemplatesIfNeeded() {
            if (templatesLoaded) return
            templatesLoaded = true
            viewModelScope.launch {
                when (val result = repository.templatesLibrary()) {
                    is NetworkResult.Success ->
                        _state.update { state ->
                            state.copy(
                                templates =
                                    result.data.templates.map { dto ->
                                        GigComposeTemplate(
                                            id = dto.id,
                                            label = dto.label,
                                            icon = dto.icon.orEmpty(),
                                            seedText = dto.template?.title ?: dto.label,
                                        )
                                    },
                            )
                        }
                    is NetworkResult.Failure -> Unit
                }
            }
        }

        /** A12.8 — a template chip seeds the describe text + parse. */
        fun applyTemplate(template: GigComposeTemplate) {
            setDescribeText(template.seedText)
        }

        /**
         * P0.1 — parse the describe text. Input of ≥ [MIN_DRAFT_WORDS]
         * words goes to the backend magic-draft endpoint; shorter input —
         * and any network failure — falls back to the deterministic
         * keyword matcher so the step still works offline.
         */
        suspend fun parseDescribe(text: String) {
            if (_state.value.form.describeText != text) return
            if (wordCount(text) < MIN_DRAFT_WORDS) {
                // Too short for the backend — drop any stale follow-up
                // question and fall back to the keyword matcher.
                _state.update { it.copy(clarifyingQuestion = null) }
                applyDetection(text)
                return
            }
            _state.update { it.copy(isParsingDraft = true) }
            val request =
                MagicDraftRequest(
                    text = text.trim(),
                    attachmentUrls = _state.value.form.photoIds.ifEmpty { null },
                )
            val result = repository.magicDraft(request)
            if (_state.value.form.describeText != text) {
                // Stale — newer input arrived while the call was in flight.
                _state.update { it.copy(isParsingDraft = false) }
                return
            }
            when (result) {
                is NetworkResult.Success -> applyMagicDraft(result.data)
                is NetworkResult.Failure -> {
                    _state.update { it.copy(isParsingDraft = false, clarifyingQuestion = null) }
                    applyDetection(text)
                }
            }
        }

        /**
         * Apply the keyword-matched archetype if the text hasn't changed
         * since the debounce fired. Mirrors the detected category into
         * [form.category]. Kept as the magic-draft fallback (offline etc.).
         */
        fun applyDetection(text: String) {
            if (_state.value.form.describeText != text) return
            val detected = detectArchetype(text)
            _state.update {
                it.copy(
                    form =
                        it.form.copy(
                            detectedArchetype = detected,
                            category = detected ?: it.form.category,
                            taskArchetype = it.form.taskArchetype ?: detected?.let(::archetypeForCategory),
                        ),
                )
            }
            persist()
        }

        /**
         * P0.1 — map a magic-draft response onto the form. The draft is
         * applied the moment it arrives, but only into fields the user
         * hasn't manually edited ([touchedFields]).
         */
        private fun applyMagicDraft(response: MagicDraftResponse) {
            val draft = response.draft
            lastDraft = draft
            lastConfidence = response.confidence
            _state.update { state ->
                state.copy(
                    isParsingDraft = false,
                    clarifyingQuestion = response.clarifyingQuestionText?.takeIf { it.isNotBlank() },
                    form = prefillFormFromDraft(state.form, draft),
                )
            }
            persist()
        }

        @Suppress("CyclomaticComplexMethod")
        private fun prefillFormFromDraft(
            form: GigComposeFormState,
            draft: MagicDraftDto,
        ): GigComposeFormState {
            val category =
                GigComposeCategory.fromBackendCategory(draft.category)
                    ?: GigComposeCategory.fromRawKey(draft.taskArchetype)
                    ?: detectArchetype(form.describeText)
            val draftTags =
                draft.tags
                    .orEmpty()
                    .mapNotNull { normalizeTag(it) }
                    .distinct()
                    .take(GigComposeLimits.MAX_TAGS)
                    .ifEmpty { null }
            val draftItems =
                draft.items
                    ?.take(GigComposeLimits.MAX_ITEMS)
                    ?.ifEmpty { null }
            return form.copy(
                detectedArchetype = category ?: form.detectedArchetype,
                taskArchetype = draft.taskArchetype ?: form.taskArchetype ?: category?.let(::archetypeForCategory),
                category = prefill(FIELD_CATEGORY, category, form.category),
                title = prefill(FIELD_TITLE, draft.title?.take(GigComposeLimits.TITLE_MAX), form.title),
                description =
                    prefill(
                        FIELD_DESCRIPTION,
                        draft.description?.take(GigComposeLimits.DESCRIPTION_MAX),
                        form.description,
                    ),
                // Only a price the person wrote themself; a suggested range or an hourly rate never fills it in.
                price = prefill(FIELD_PRICE, formatPriceValue(draft.budgetFixed), form.price),
                length = prefill(FIELD_LENGTH, GigTaskLength.nearest(draft.estimatedHours), form.length),
                scheduleType = prefill(FIELD_SCHEDULE, scheduleTypeFromDraft(draft.scheduleType), form.scheduleType),
                scheduledStartISO = prefill(FIELD_SCHEDULE, draft.timeWindowStart, form.scheduledStartISO),
                tags = prefill(FIELD_TAGS, draftTags, form.tags),
                isUrgent = prefill(FIELD_URGENT, draft.isUrgent, form.isUrgent),
                // Module objects — prefill wholesale when the user hasn't
                // edited that module's fields yet.
                careDetails = prefill(FIELD_MODULES, draft.careDetails, form.careDetails),
                logisticsDetails = prefill(FIELD_MODULES, draft.logisticsDetails, form.logisticsDetails),
                remoteDetails = prefill(FIELD_MODULES, draft.remoteDetails, form.remoteDetails),
                eventDetails = prefill(FIELD_MODULES, draft.eventDetails, form.eventDetails),
                items = prefill(FIELD_MODULES, draftItems, form.items),
                // Flat delivery / pro-service suggestions (RN
                // `gig-v2/new.tsx:231-251`).
                deliveryDetails = prefill(FIELD_MODULES, deliveryFromDraft(draft), form.deliveryDetails),
                proServiceDetails = prefill(FIELD_MODULES, proServiceFromDraft(draft), form.proServiceDetails),
            )
        }

        /** Delivery editor seed, or null when the parse carried none. */
        private fun deliveryFromDraft(draft: MagicDraftDto): GigDeliveryDetails? {
            val hasAny =
                draft.pickupAddress != null || draft.pickupNotes != null ||
                    draft.dropoffAddress != null || draft.dropoffNotes != null ||
                    draft.deliveryProofRequired != null
            if (!hasAny) return null
            return GigDeliveryDetails(
                pickupAddress = draft.pickupAddress.orEmpty(),
                pickupNotes = draft.pickupNotes.orEmpty(),
                dropoffAddress = draft.dropoffAddress.orEmpty(),
                dropoffNotes = draft.dropoffNotes.orEmpty(),
                proofRequired = draft.deliveryProofRequired == true,
            )
        }

        /** Pro-service editor seed, or null when the parse carried none. */
        private fun proServiceFromDraft(draft: MagicDraftDto): GigProServiceDetails? {
            val hasAny =
                draft.requiresLicense != null || draft.licenseType != null ||
                    draft.requiresInsurance != null || draft.scopeDescription != null ||
                    draft.depositRequired != null || draft.depositAmount != null
            if (!hasAny) return null
            return GigProServiceDetails(
                requiresLicense = draft.requiresLicense == true,
                licenseType = draft.licenseType.orEmpty(),
                requiresInsurance = draft.requiresInsurance == true,
                scopeDescription = draft.scopeDescription.orEmpty(),
                depositRequired = draft.depositRequired == true,
                depositAmount = formatPriceValue(draft.depositAmount).orEmpty(),
            )
        }

        /** Draft value wins only when present and the field is untouched. */
        private fun <T> prefill(
            field: String,
            draftValue: T?,
            current: T,
        ): T = if (draftValue != null && field !in touchedFields) draftValue else current

        private fun markTouched(field: String) {
            touchedFields.add(field)
            savedStateHandle[KEY_TOUCHED] = ArrayList(touchedFields)
        }

        // MARK: - Field updates

        fun selectCategory(category: GigComposeCategory) {
            markTouched(FIELD_CATEGORY)
            _state.update {
                it.copy(
                    form =
                        it.form.copy(
                            category = category,
                            taskArchetype = archetypeForCategory(category),
                        ),
                )
            }
            persist()
        }

        /**
         * A12.8 — describe-step engagement tile. Prefills the schedule:
         * One-time keeps/expects a date, Recurring repeats, Open-ended
         * maps to the flexible schedule.
         */
        fun selectEngagementMode(mode: GigComposeEngagementMode) {
            markTouched(FIELD_SCHEDULE)
            val scheduleType =
                when (mode) {
                    GigComposeEngagementMode.OneTime -> GigComposeScheduleType.OneTime
                    GigComposeEngagementMode.Recurring -> GigComposeScheduleType.Recurring
                    GigComposeEngagementMode.OpenEnded -> GigComposeScheduleType.Flexible
                }
            applyScheduleType(scheduleType)
        }

        /** The price step: how the task is posted. */
        fun selectWay(way: GigEngagementMode) {
            _state.update { it.copy(form = it.form.copy(engagementOverride = way)) }
            persist()
        }

        /** The price step: the saved card a Need now task is held on. */
        fun setHoldCard(card: GigHoldCard?) {
            _state.update { it.copy(form = it.form.copy(holdCard = card)) }
            persist()
        }

        fun setTitle(title: String) {
            markTouched(FIELD_TITLE)
            val clamped = title.take(GigComposeLimits.TITLE_MAX)
            _state.update { it.copy(form = it.form.copy(title = clamped)) }
            persist()
        }

        fun setDescription(description: String) {
            markTouched(FIELD_DESCRIPTION)
            val clamped = description.take(GigComposeLimits.DESCRIPTION_MAX)
            _state.update { it.copy(form = it.form.copy(description = clamped)) }
            persist()
        }

        /** The price step: how long it will take, which also asks for the typical price of that length. */
        fun selectLength(length: GigTaskLength) {
            markTouched(FIELD_LENGTH)
            _state.update { it.copy(form = it.form.copy(length = length)) }
            persist()
            fetchTypicalPrice()
        }

        // MARK: - A12.8 Module field updates (in-memory only)

        fun updateCareDetails(details: CareDetailsDto?) {
            markTouched(FIELD_MODULES)
            _state.update { it.copy(form = it.form.copy(careDetails = details)) }
        }

        fun updateLogisticsDetails(details: LogisticsDetailsDto?) {
            markTouched(FIELD_MODULES)
            _state.update { it.copy(form = it.form.copy(logisticsDetails = details)) }
        }

        fun updateRemoteDetails(details: RemoteDetailsDto?) {
            markTouched(FIELD_MODULES)
            _state.update { it.copy(form = it.form.copy(remoteDetails = details)) }
        }

        fun updateEventDetails(details: EventDetailsDto?) {
            markTouched(FIELD_MODULES)
            _state.update { it.copy(form = it.form.copy(eventDetails = details)) }
        }

        /** delivery_errand — pickup / drop-off route + proof toggle. */
        fun updateDeliveryDetails(details: GigDeliveryDetails) {
            markTouched(FIELD_MODULES)
            _state.update { it.copy(form = it.form.copy(deliveryDetails = details)) }
        }

        /** pro_service_quote — licence / insurance / scope / deposit. */
        fun updateProServiceDetails(details: GigProServiceDetails) {
            markTouched(FIELD_MODULES)
            _state.update { it.copy(form = it.form.copy(proServiceDetails = details)) }
        }

        /** delivery_errand — add an empty item row (≤[GigComposeLimits.MAX_ITEMS]). */
        fun addItem() {
            markTouched(FIELD_MODULES)
            val items = _state.value.form.items
            if (items.size >= GigComposeLimits.MAX_ITEMS) return
            _state.update { it.copy(form = it.form.copy(items = items + MagicTaskItemDto(name = ""))) }
        }

        fun updateItemName(
            index: Int,
            name: String,
        ) {
            markTouched(FIELD_MODULES)
            val items = _state.value.form.items.toMutableList()
            if (index !in items.indices) return
            items[index] = items[index].copy(name = name)
            _state.update { it.copy(form = it.form.copy(items = items)) }
        }

        fun removeItem(index: Int) {
            markTouched(FIELD_MODULES)
            val items = _state.value.form.items.toMutableList()
            if (index !in items.indices) return
            items.removeAt(index)
            _state.update { it.copy(form = it.form.copy(items = items)) }
        }

        // MARK: - P0.2 Photo upload pipeline

        /**
         * P0.2 — accept a picked attachment and upload it immediately via
         * `POST /api/files/upload`. The tile is tracked as uploading /
         * failed (tap-to-retry) until the URL lands in [form.photoIds].
         */
        fun addPickedPhoto(photo: GigComposePickedPhoto) {
            val current = _state.value
            if (current.form.photoIds.size + current.photoUploads.size >= GigComposeLimits.MAX_PHOTOS) return
            val id = UUID.randomUUID().toString()
            pendingPhotoBytes[id] = photo
            _state.update { it.copy(photoUploads = it.photoUploads + GigComposePhotoUpload(id = id)) }
            startUpload(id)
        }

        /** P0.2 — retry a failed upload tile (bytes are still held). */
        fun retryPhotoUpload(id: String) {
            if (pendingPhotoBytes[id] == null) return
            _state.update {
                it.copy(photoUploads = it.photoUploads.map { tile -> if (tile.id == id) tile.copy(failed = false) else tile })
            }
            startUpload(id)
        }

        /** P0.2 — drop an uploading / failed tile, cancelling its call. */
        fun removePhotoUpload(id: String) {
            uploadJobs.remove(id)?.cancel()
            pendingPhotoBytes.remove(id)
            _state.update { it.copy(photoUploads = it.photoUploads.filterNot { tile -> tile.id == id }) }
        }

        private fun startUpload(id: String) {
            val photo = pendingPhotoBytes[id] ?: return
            uploadJobs[id] =
                viewModelScope.launch {
                    val result =
                        filesRepository.uploadFile(
                            filename = photo.filename,
                            mimeType = photo.mimeType,
                            bytes = photo.bytes,
                            fileType = GIG_PHOTO_FILE_TYPE,
                            visibility = "public",
                        )
                    when (result) {
                        is NetworkResult.Success -> {
                            pendingPhotoBytes.remove(id)
                            uploadJobs.remove(id)
                            _state.update {
                                it.copy(
                                    form = it.form.copy(photoIds = it.form.photoIds + result.data.file.url),
                                    photoUploads = it.photoUploads.filterNot { tile -> tile.id == id },
                                )
                            }
                            persist()
                        }
                        is NetworkResult.Failure ->
                            _state.update {
                                it.copy(
                                    photoUploads =
                                        it.photoUploads.map { tile ->
                                            if (tile.id == id) tile.copy(failed = true) else tile
                                        },
                                )
                            }
                    }
                }
        }

        /** Remove an already-uploaded photo URL by its slot index. */
        fun removePhoto(index: Int) {
            val current = _state.value.form.photoIds
            if (index !in current.indices) return
            _state.update {
                it.copy(
                    form = it.form.copy(photoIds = current.toMutableList().also { list -> list.removeAt(index) }),
                )
            }
            persist()
        }

        fun setPrice(value: String) {
            markTouched(FIELD_PRICE)
            _state.update { it.copy(form = it.form.copy(price = sanitizePrice(value))) }
            persist()
        }

        fun selectScheduleType(type: GigComposeScheduleType) {
            markTouched(FIELD_SCHEDULE)
            applyScheduleType(type)
        }

        private fun applyScheduleType(type: GigComposeScheduleType) {
            _state.update {
                it.copy(
                    form =
                        it.form.copy(
                            scheduleType = type,
                            // Drop the date when leaving "one-time" so it can't bleed past.
                            scheduledStartISO = if (type == GigComposeScheduleType.OneTime) it.form.scheduledStartISO else null,
                        ),
                )
            }
            persist()
        }

        /** Need now starts when someone accepts it, so choosing a later time puts a set price back. */
        fun setScheduledStart(iso: String?) {
            markTouched(FIELD_SCHEDULE)
            // "Done by" is an hour of the start's own day and moves with it; a deadline on another day is another thing.
            val end = windowEnd().takeIf { _state.value.includes != null }
            _state.update {
                val chosen = it.form.engagementOverride
                val way = if (iso != null && chosen == GigEngagementMode.InstantAccept) null else chosen
                it.copy(form = it.form.copy(scheduledStartISO = iso, engagementOverride = way))
            }
            end?.let { setWindowEnd(it) }
            persist()
        }

        fun selectLocationMode(mode: GigComposeLocationMode) {
            _state.update { it.copy(form = it.form.copy(locationMode = mode)) }
            persist()
            if (mode == GigComposeLocationMode.YourAddress && _state.value.form.homeAddress == null) loadHomeAddress()
        }

        /**
         * `YourAddress` posts at the primary Home's saved point
         * (`GET /api/homes/primary`), as the web composer does.
         */
        fun loadHomeAddress() {
            if (_state.value.isLoadingHome) return
            _state.update { it.copy(isLoadingHome = true, homeAddressError = null) }
            viewModelScope.launch {
                val result = safeApiCall { homesApi.primaryHome() }
                val home = (result as? NetworkResult.Success)?.data?.home
                val point = home?.location?.takeUnless { it.latitude == 0.0 && it.longitude == 0.0 }
                val place =
                    if (home != null && point != null) {
                        GigComposePlaceAddress(
                            line1 = listOfNotNull(home.address, home.address2).joinToString(" ").trim(),
                            city = home.city.orEmpty(),
                            state = home.state.orEmpty(),
                            zip = home.zipcode.orEmpty(),
                            latitude = point.latitude,
                            longitude = point.longitude,
                            homeId = home.id,
                        )
                    } else {
                        null
                    }
                val error =
                    when {
                        place != null -> null
                        result is NetworkResult.Failure -> "Couldn't load your home address. Try again."
                        home != null -> "Your home's location isn't on file yet. Use \"A place\" for this task."
                        else -> "There's no home on your account yet. Use \"A place\" for this task."
                    }
                _state.update { it.copy(isLoadingHome = false, homeAddressError = error, form = it.form.copy(homeAddress = place)) }
                persist()
            }
        }

        /**
         * A new Street needs a new pick: search as Add Home does (3+
         * characters after a 300 ms pause; every lookup is billed).
         * City/State/ZIP stay editable and keep the picked point.
         */
        fun updatePlaceAddress(
            line1: String? = null,
            city: String? = null,
            state: String? = null,
            zip: String? = null,
        ) {
            val streetChanged = line1 != null && line1 != _state.value.form.placeAddress.line1
            _state.update {
                val current = it.form.placeAddress
                it.copy(
                    form =
                        it.form.copy(
                            placeAddress =
                                current.copy(
                                    line1 = line1 ?: current.line1,
                                    city = city ?: current.city,
                                    state = state ?: current.state,
                                    zip = zip ?: current.zip,
                                    latitude = if (streetChanged) null else current.latitude,
                                    longitude = if (streetChanged) null else current.longitude,
                                ),
                        ),
                )
            }
            persist()
            if (streetChanged) searchPlaces(line1.orEmpty())
        }

        fun retryPlaceSearch() = searchPlaces(_state.value.form.placeAddress.line1)

        /** Resolve a picked suggestion (`POST /api/geo/resolve`) into the Street, City, State, ZIP and point. */
        fun selectPlaceSuggestion(suggestion: GeoSuggestion) {
            if (_state.value.addressSuggestions.none { it.suggestionId == suggestion.suggestionId }) return
            cancelPlaceSearch(keepSuggestions = true)
            val revision = addressRevision
            _state.update { it.copy(isFindingAddress = true) }
            addressJob =
                viewModelScope.launch {
                    val result = safeApiCall { geoApi.resolve(GeoResolveRequest(suggestion.suggestionId)) }
                    if (revision != addressRevision) return@launch
                    val place = (result as? NetworkResult.Success)?.data?.normalized?.toComposePlace(suggestion)
                    if (place == null) {
                        _state.update { it.copy(isFindingAddress = false, addressSearchError = "Couldn't load that address. Try again.") }
                        return@launch
                    }
                    _state.update {
                        it.copy(form = it.form.copy(placeAddress = place), addressSuggestions = emptyList(), isFindingAddress = false)
                    }
                    persist()
                }
        }

        /**
         * Favors addresses near this point (the person's home, to about a kilometer; latitude to longitude), set by the
         * screen (FASTVERIFY section 11). Null searches as before.
         */
        var addressSearchArea: Pair<Double, Double>? = null

        private fun searchPlaces(text: String) {
            val query = text.trim()
            // The addresses for the letters before stay until the new ones come, so the list doesn't blink.
            cancelPlaceSearch(keepSuggestions = query.length >= MIN_ADDRESS_QUERY_LENGTH)
            if (query.length < MIN_ADDRESS_QUERY_LENGTH) return
            val revision = addressRevision
            _state.update { it.copy(isFindingAddress = true) }
            addressJob =
                viewModelScope.launch {
                    delay(ADDRESS_SEARCH_DEBOUNCE_MILLIS)
                    val area = addressSearchArea
                    val result = safeApiCall { geoApi.autocomplete(query, lat = area?.first, lng = area?.second, kind = "address") }
                    if (revision != addressRevision) return@launch
                    val suggestions = (result as? NetworkResult.Success)?.data?.suggestions
                    val error =
                        when {
                            suggestions == null -> "Address search is unavailable. Try again."
                            suggestions.isEmpty() -> "No matching addresses. Try a more complete address."
                            else -> null
                        }
                    _state.update {
                        it.copy(isFindingAddress = false, addressSuggestions = suggestions.orEmpty(), addressSearchError = error)
                    }
                }
        }

        private fun cancelPlaceSearch(keepSuggestions: Boolean = false) {
            addressRevision += 1
            addressJob?.cancel()
            addressJob = null
            _state.update {
                it.copy(
                    isFindingAddress = false,
                    addressSearchError = null,
                    addressSuggestions = if (keepSuggestions) it.addressSuggestions else emptyList(),
                )
            }
        }

        // MARK: - E.1 Composer picker sheets

        /** Present one of the composer's bottom-sheet pickers. */
        fun presentPicker(sheet: GigPickerSheet) {
            _state.update { it.copy(activeSheet = sheet) }
        }

        /** Dismiss whichever picker sheet is open. */
        fun dismissPicker() {
            _state.update { it.copy(activeSheet = null) }
        }

        // MARK: - P6c Persona switching (identity chip)

        /**
         * P6c — fetch the caller's businesses once so the identity chip
         * can become a picker. `GET /api/businesses/my-businesses`
         * (`backend/routes/businesses.js:680`) returns membership rows
         * whose `business_user_id` is the business's postable User id —
         * rows without one are hidden. Failures are silent: the chip
         * stays the static "Personal · You".
         */
        fun loadIdentitiesIfNeeded() {
            if (identitiesLoaded) return
            identitiesLoaded = true
            viewModelScope.launch {
                when (val result = businessesRepository.myBusinesses()) {
                    is NetworkResult.Success ->
                        _state.update { state ->
                            state.copy(
                                identityOptions =
                                    result.data.businesses
                                        .mapNotNull { membership ->
                                            val postableId = membership.businessUserId.takeIf { it.isNotBlank() }
                                            postableId?.let {
                                                GigComposeIdentityOption(
                                                    id = it,
                                                    name =
                                                        membership.business.name
                                                            ?: membership.business.username
                                                            ?: "Business",
                                                )
                                            }
                                        }.distinctBy { it.id },
                            )
                        }
                    is NetworkResult.Failure -> Unit
                }
            }
        }

        /**
         * P6c — pick the posting identity. `null` returns to Personal;
         * a business id rides the submission as `beneficiary_user_id`.
         * Persisted with the rest of the scalar form state. Need now is held
         * on the person's own card, so posting for a business puts it back.
         */
        fun selectIdentity(option: GigComposeIdentityOption?) {
            _state.update {
                val chosen = it.form.engagementOverride
                val way = if (option != null && chosen == GigEngagementMode.InstantAccept) null else chosen
                it.copy(
                    form = it.form.copy(beneficiaryUserId = option?.id, beneficiaryLabel = option?.name, engagementOverride = way),
                    activeSheet = null,
                )
            }
            persist()
        }

        /** E.1 — set (or clear) the optional deadline. null ⇒ flexible. */
        fun setDeadline(iso: String?) {
            _state.update { it.copy(form = it.form.copy(deadlineISO = iso)) }
            persist()
        }

        /** E.1 — choose the cancellation-policy tier. */
        fun setCancellationPolicy(policy: GigCancellationPolicy) {
            _state.update { it.copy(form = it.form.copy(cancellationPolicy = policy)) }
            persist()
        }

        /** E.1 — toggle the urgent boost flag. */
        fun setUrgent(isUrgent: Boolean) {
            markTouched(FIELD_URGENT)
            _state.update { it.copy(form = it.form.copy(isUrgent = isUrgent)) }
            persist()
        }

        /** E.1 — add a tag if there's room ([GigComposeLimits.MAX_TAGS]). */
        fun addTag(raw: String) {
            val tag = normalizeTag(raw) ?: return
            markTouched(FIELD_TAGS)
            val current = _state.value.form.tags
            if (current.size >= GigComposeLimits.MAX_TAGS || current.contains(tag)) return
            _state.update { it.copy(form = it.form.copy(tags = current + tag)) }
            persist()
        }

        /** E.1 — remove a tag by its normalised value. */
        fun removeTag(tag: String) {
            markTouched(FIELD_TAGS)
            _state.update {
                it.copy(form = it.form.copy(tags = it.form.tags.filterNot { existing -> existing == tag }))
            }
            persist()
        }

        /** E.1 — add a suggested tag if absent, remove it if already chosen. */
        fun toggleTag(raw: String) {
            val tag = normalizeTag(raw) ?: return
            if (_state.value.form.tags.contains(tag)) removeTag(tag) else addTag(tag)
        }

        // MARK: - State machine

        private suspend fun advance() {
            when (_state.value.form.currentStep) {
                GigComposeStep.Describe,
                GigComposeStep.FillGaps,
                GigComposeStep.Includes,
                GigComposeStep.BudgetMode,
                -> {
                    val steps = stepsOf(_state.value)
                    transitionTo(steps[steps.indexOf(_state.value.form.currentStep) + 1])
                }
                GigComposeStep.Review -> submit()
                GigComposeStep.Success -> {
                    val gigId = _state.value.createdGigId ?: return
                    pendingEvent.value =
                        if (_state.value.editsPosted) {
                            GigComposeOutboundEvent.EditGig(gigId)
                        } else {
                            GigComposeOutboundEvent.OpenGigDetail(gigId)
                        }
                }
            }
        }

        private fun goBack() {
            val steps = stepsOf(_state.value)
            transitionTo(steps[(steps.indexOf(_state.value.form.currentStep) - 1).coerceAtLeast(0)])
        }

        /**
         * A12.8 — module-prompt rows jump straight to the step that owns
         * the missing detail (When/Where/Photos → Fill gaps; Effort/Price
         * → the price step).
         */
        fun jumpToStep(step: GigComposeStep) {
            if (step == GigComposeStep.Success) return
            transitionTo(step)
        }

        private fun transitionTo(step: GigComposeStep) {
            _state.update {
                it.copy(form = it.form.copy(step = step.ordinal0), errorMessage = null)
            }
            persist()
            if (step == GigComposeStep.BudgetMode) fetchTypicalPrice()
            if (step in listOf(GigComposeStep.FillGaps, GigComposeStep.Includes, GigComposeStep.BudgetMode)) loadIncludes()
            step.stepNumber?.let { number ->
                Analytics.track(
                    AnalyticsEvent.ScreenComposeGigWizardStepViewed(
                        stepNumber = number,
                        stepName = step.name,
                    ),
                )
            }
        }

        // MARK: - Typical price

        /**
         * The range under the price, for the form's category and length, near its address when it has one. A failed read
         * is silent: the price stands on its own.
         */
        fun fetchTypicalPrice() {
            typicalPriceJob?.cancel()
            _state.update { it.copy(typicalPrice = null) }
            val form = _state.value.form
            val address =
                when (form.locationMode) {
                    GigComposeLocationMode.YourAddress -> form.homeAddress
                    GigComposeLocationMode.APlace -> form.placeAddress
                    else -> null
                }
            typicalPriceJob =
                viewModelScope.launch {
                    val text = repository.typicalPrice(form.category, form.length, address?.latitude, address?.longitude)
                    _state.update { it.copy(typicalPrice = text) }
                }
        }

        /** A checklist "Hire": link the posted task once; a failure keeps the task and leaves a quiet note. */
        private suspend fun linkChecklistItem(
            link: GigChecklistLink,
            gigId: String,
        ) {
            val result =
                safeApiCall {
                    homesApi.hireSeasonalChecklistItem(link.homeId, link.itemId, HireSeasonalChecklistItemRequest(gigId))
                }
            if (result is NetworkResult.Failure) _state.update { it.copy(infoMessage = CHECKLIST_LINK_FAILED_MESSAGE) }
        }

        // MARK: - A12.8 Submit via magic-post

        private suspend fun submit() {
            Analytics.track(AnalyticsEvent.CtaComposeGigSubmit)
            if (!networkMonitor.isOnline.value) {
                // P6c — connectivity-class failure: park the form in the
                // offline queue instead of just bouncing the user.
                enqueueDraft()
                _state.update { it.copy(errorMessage = DRAFT_SAVED_OFFLINE_MESSAGE) }
                return
            }
            keepRequestId()
            val body =
                buildMagicPostBody() ?: run {
                    _state.update { it.copy(errorMessage = "Please complete each step before posting.") }
                    return
                }
            _state.update { it.copy(isSubmitting = true, errorMessage = null) }
            if (holdsBack()) return
            // Kept before it goes out: the app may be closed before the answer is here.
            val before = _state.value.form.reply
            keepReply(before ?: GigFormReply.Waiting)
            when (val result = repository.magicPost(body)) {
                is NetworkResult.Success -> posted(result.data)
                is NetworkResult.Failure ->
                    if (result.error.mayHaveArrived) {
                        gotNoAnswer(result.error)
                    } else {
                        keepReply(before)
                        stopWith(result.error.message)
                    }
            }
        }

        /** True when it mustn't simply be sent: it got no answer before, and its task is there, or might be and wasn't said yet. */
        private suspend fun holdsBack(): Boolean {
            val reply = _state.value.form.reply
            if (reply == null || reply == GigFormReply.NotThere) return false
            val found = if (reply == GigFormReply.Waiting) askPosted() else GigFound.Unknown
            val stays = found is GigFound.Posted || (found is GigFound.Unknown && !saidMaybeThere)
            if (found is GigFound.Posted) {
                posted(MagicPostResponse(gig = found.gig, alreadyPosted = found.before))
            } else if (stays) {
                saidMaybeThere = true
                stopWith(MAYBE_POSTED_MESSAGE)
            }
            return stays
        }

        private suspend fun gotNoAnswer(error: NetworkError) {
            // P6c — an IO-layer failure (offline mid-flight, timeout, DNS) also parks the draft for later.
            if (error is NetworkError.Transport) enqueueDraft()
            when (val found = askPosted()) {
                is GigFound.Posted -> posted(MagicPostResponse(gig = found.gig, alreadyPosted = found.before))
                GigFound.SafeToSend -> stopWith(POST_NOT_THERE_MESSAGE)
                GigFound.Unknown -> {
                    saidMaybeThere = true
                    stopWith(POST_UNCONFIRMED_MESSAGE)
                }
            }
        }

        /** Asks whether this form's task is there, and keeps what was said with the form and its draft. */
        private suspend fun askPosted(): GigFound {
            val form = _state.value.form
            val check = repository.askPosted(form.requestId ?: return GigFound.Unknown, form.reply)
            keepReply(check.reply)
            return check.found
        }

        private fun keepReply(reply: GigFormReply?) {
            _state.update { it.copy(form = it.form.copy(reply = reply)) }
            persist()
            draftQueue.drafts.value.firstOrNull { it.id == queuedDraftId }?.let {
                draftQueue.update(it.copy(form = it.form + (GigDraftQueue.REPLY to reply?.name)))
            }
        }

        private fun stopWith(message: String) {
            _state.update { it.copy(isSubmitting = false, errorMessage = message) }
        }

        private suspend fun posted(answer: MagicPostResponse) {
            val gig = answer.gig
            forgetQueuedDraft()
            saidMaybeThere = false
            _state.update {
                it.copy(
                    createdGigId = gig.id,
                    postResult =
                        GigComposePostResult(
                            gigId = gig.id,
                            undoDeadlineEpochMs = undoDeadline(answer),
                            nearbyHelpers = answer.nearbyHelpers ?: 0,
                            notifiedCount = answer.notifiedCount ?: 0,
                            alreadyPosted = answer.alreadyPosted,
                        ),
                    isSubmitting = false,
                    showUndoneToast = false,
                    form = it.form.copy(step = GigComposeStep.Success.ordinal0, reply = null),
                )
            }
            persist()
            // For a task that was up already: only what is still missing, and only while it is open.
            if (answer.alreadyPosted != null && gig.status != GIG_OPEN) return
            saveInstructions()
            // The server leaves an item that is linked to this task as it is.
            checklistLink?.let { linkChecklistItem(it, gig.id) }
        }

        /** A task that was up already can be taken back only while the server says so. */
        private fun undoDeadline(answer: MagicPostResponse): Long =
            if (answer.alreadyPosted != null && answer.gig.canUndo != true) {
                0L
            } else {
                System.currentTimeMillis() + (answer.gig.undoWindowMs ?: DEFAULT_UNDO_WINDOW_MS)
            }

        /** The form's own id, before it is sent or put aside: the one its draft already has, else a new one. */
        private fun keepRequestId() {
            if (_state.value.form.requestId != null) return
            val waiting = draftQueue.drafts.value.firstOrNull { it.id == queuedDraftId }
            val id = waiting?.form?.get(GigDraftQueue.REQUEST_ID) as? String ?: UUID.randomUUID().toString()
            _state.update { it.copy(form = it.form.copy(requestId = id)) }
            persist()
        }

        /** Posted, or posted before: the copies of this form that waited here are done. */
        private fun forgetQueuedDraft() {
            val form = _state.value.form.requestId
            draftQueue.drafts.value
                .filter { it.id == queuedDraftId || (form != null && it.form[GigDraftQueue.REQUEST_ID] == form) }
                .forEach { draftQueue.remove(it.id) }
            queuedDraftId = null
        }

        /**
         * P6c — snapshot the scalar form into the offline queue (same
         * `composeGig2.*` encoding as [SavedStateHandle]). Re-enqueueing
         * within one session replaces the earlier copy.
         */
        private fun enqueueDraft() {
            keepRequestId()
            // With a limit in it, it is this account's alone.
            val whose = switches?.takeIf { it.scopeOn.value }?.account
            val draft =
                queuedDraftOf(_state.value.form, id = queuedDraftId, touched = touchedFields).let {
                    if (whose == null) it else it.copy(form = it.form + (KEY_ACCOUNT to whose))
                }
            queuedDraftId = draft.id
            draftQueue.enqueue(draft)
        }

        /**
         * A12.8 — undo a just-posted gig within its window
         * (`POST /api/gigs/:gigId/undo`). Success returns to the Review
         * step with the form intact + a "Task undone" toast.
         */
        fun undoPost() {
            val result = _state.value.postResult ?: return
            if (System.currentTimeMillis() > result.undoDeadlineEpochMs) return
            viewModelScope.launch {
                when (repository.undoMagicPost(result.gigId)) {
                    is NetworkResult.Success -> {
                        // Its instructions go with it: they were for this task alone.
                        postedDeal?.let { deals?.delete(it) }
                        postedDeal = null
                        _state.update {
                            it.copy(
                                instructions = PostedInstructions.None,
                                createdGigId = null,
                                postResult = null,
                                showUndoneToast = true,
                                // The id stays with the task that was taken back: posting again is a new one.
                                form = it.form.copy(step = GigComposeStep.Review.ordinal0, requestId = null),
                            )
                        }
                        persist()
                    }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(errorMessage = "Couldn't undo — the task may already be live.")
                        }
                }
            }
        }

        /** Clear the post-undo toast once the screen has shown it. */
        fun acknowledgeUndoneToast() {
            _state.update { it.copy(showUndoneToast = false) }
        }

        /**
         * Assemble the [MagicPostBody] from the form. Returns null if any
         * required field is missing — [primaryEnabled] should have caught
         * it but we double-check before sending. Delegates to the pure
         * companion [bodyFromForm] so the Gigs feed can rebuild the same
         * body when re-submitting a queued offline draft.
         */
        fun buildMagicPostBody(): MagicPostBody? = bodyFromForm(_state.value.form, aiConfidence = lastConfidence, aiDraft = lastDraft)

        // MARK: - Chrome derivation

        private fun computeChrome(state: GigComposeUiState): WizardChrome {
            val step = state.form.currentStep
            return WizardChrome(
                title = "Post a task",
                progressLabel = progressLabel(state),
                progressFraction = progressFraction(state),
                leading = leadingControl(step),
                primaryCtaLabel = primaryCtaLabel(state),
                primaryCtaEnabled = primaryEnabled(state) && !state.isSubmitting,
                secondaryCta = secondaryCta(state),
                isSubmitting = state.isSubmitting,
                dirty = step != GigComposeStep.Success && state.form.hasAnyData,
                showsProgressBar = step != GigComposeStep.Success,
                primaryCtaTestTag = primaryCtaTestTag(state.form),
                // P6c — dirty close also offers "Save draft" → offline queue.
                saveDraftLabel = "Save draft".takeIf { step != GigComposeStep.Success && state.form.hasAnyData },
            )
        }

        private fun leadingControl(step: GigComposeStep): WizardLeadingControl =
            when (step) {
                GigComposeStep.Describe, GigComposeStep.Success -> WizardLeadingControl.Close
                GigComposeStep.FillGaps,
                GigComposeStep.Includes,
                GigComposeStep.BudgetMode,
                GigComposeStep.Review,
                -> WizardLeadingControl.Back
            }

        private fun primaryCtaLabel(state: GigComposeUiState): String =
            when (state.form.currentStep) {
                GigComposeStep.Describe ->
                    if (state.form.composeMode == ComposeMode.Magic) "Review & post →" else "Pick a category to continue"
                GigComposeStep.FillGaps -> "Continue"
                GigComposeStep.Includes -> "Next"
                GigComposeStep.BudgetMode -> if (state.includes != null) "Review task" else "Continue"
                GigComposeStep.Review -> if (state.mayTryAgain) "Try again" else "Post task"
                GigComposeStep.Success -> if (state.editsPosted) "Edit task" else "View task"
            }

        /** A12.8 — canonical cross-platform tag for the describe primary. */
        private fun primaryCtaTestTag(form: GigComposeFormState): String? =
            if (form.currentStep == GigComposeStep.Describe && form.composeMode == ComposeMode.Magic) {
                "gigCompose.cta.reviewPost"
            } else {
                null
            }

        private fun secondaryCta(state: GigComposeUiState): WizardSecondaryCta? {
            val form = state.form
            return when {
                form.currentStep == GigComposeStep.Success ->
                    WizardSecondaryCta(label = "Done", testTag = "composeGigDone")
                form.currentStep == GigComposeStep.Describe && form.composeMode == ComposeMode.Magic ->
                    // Ghost link beside the primary CTA → manual picker.
                    WizardSecondaryCta(label = "Pick category", testTag = "gigCompose.cta.pickCategory")
                form.currentStep == GigComposeStep.Includes ->
                    WizardSecondaryCta(
                        label = "Skip this",
                        testTag = "gigCompose.cta.skipIncludes",
                    )
                form.currentStep in SAVES_A_DRAFT && state.includes != null ->
                    WizardSecondaryCta(label = "Save draft", testTag = "gigCompose.cta.saveDraft")
                else -> null
            }
        }

        private fun progressLabel(state: GigComposeUiState): WizardProgressLabel {
            val steps = stepsOf(state)
            val at = steps.indexOf(state.form.currentStep)
            return if (at < 0) WizardProgressLabel.Hidden else WizardProgressLabel.StepOf(current = at + 1, total = steps.size)
        }

        private fun progressFraction(state: GigComposeUiState): Float? {
            val steps = stepsOf(state)
            val at = steps.indexOf(state.form.currentStep)
            return if (at < 0) null else (at + 1f) / steps.size
        }

        private fun primaryEnabled(state: GigComposeUiState): Boolean {
            val form = state.form
            return when (form.currentStep) {
                GigComposeStep.Describe ->
                    // Magic: enabled once an archetype is detected. Manual:
                    // enabled once a category tile is selected.
                    if (form.composeMode == ComposeMode.Magic) form.detectedArchetype != null else form.category != null
                // P0.2 — photo uploads in flight gate Continue / Post so a
                // submit never races a half-done upload.
                GigComposeStep.FillGaps ->
                    hasValidBasics(state) && hasValidSchedule(form) && hasValidLocation(form) && hasValidModules(form)
                GigComposeStep.Includes -> state.includes?.offers != null
                GigComposeStep.BudgetMode -> form.hasValidPrice
                GigComposeStep.Review -> buildMagicPostBody() != null && !hasUploadsInFlight(state)
                GigComposeStep.Success -> state.createdGigId != null
            }
        }

        private fun hasUploadsInFlight(state: GigComposeUiState): Boolean = state.photoUploads.any { !it.failed }

        private fun hasValidBasics(state: GigComposeUiState): Boolean =
            hasValidTitleAndDescription(state.form.title.trim(), state.form.description.trim()) &&
                state.form.photoIds.size + state.photoUploads.size <= GigComposeLimits.MAX_PHOTOS &&
                !hasUploadsInFlight(state)

        private fun hasValidSchedule(form: GigComposeFormState): Boolean =
            when (form.scheduleType) {
                null -> false
                GigComposeScheduleType.OneTime -> isFutureInstant(form.scheduledStartISO)
                GigComposeScheduleType.Recurring, GigComposeScheduleType.Flexible -> true
            }

        /**
         * Module-level gate. Only the pro-service deposit is conditional
         * today: toggling "Require deposit" on demands a positive amount
         * (mirrors RN's deposit validation).
         */
        private fun hasValidModules(form: GigComposeFormState): Boolean {
            val archetype = form.taskArchetype ?: form.category?.let(::archetypeForCategory)
            if (archetype != ARCHETYPE_PRO_SERVICE) return true
            return form.proServiceDetails?.isDepositAmountMissing != true
        }

        private fun hasValidLocation(form: GigComposeFormState): Boolean =
            when (form.locationMode) {
                null -> false
                GigComposeLocationMode.Virtual -> true
                GigComposeLocationMode.YourAddress -> form.homeAddress?.hasPoint == true
                GigComposeLocationMode.APlace -> form.placeAddress.isComplete && form.placeAddress.hasPoint
            }

        // MARK: - Persistence

        /** Mirror the scalar form into [SavedStateHandle] (`composeGig2.*`). */
        private fun persist() {
            formSnapshot(_state.value.form).forEach { (key, value) -> savedStateHandle[key] = value }
        }

        /** What was typed here before the app was put away, else the draft that was opened. */
        private fun restoreFormState(): GigComposeFormState {
            val draft = draftToRestore()
            return formFromSnapshot { key -> if (draft != null) draft[key] else savedStateHandle.get<Any>(key) }
        }

        /** The draft that was opened, until something is typed over it here. */
        private fun draftToRestore(): Map<String, Any?>? = opened?.form?.takeUnless { savedStateHandle.contains(KEY_STEP) }

        companion object {
            // A12.8 — `composeGig2.*` prefix so stale 6-step snapshots
            // (the old `composeGig.*` keys) are ignored on restore.
            private const val KEY_STEP = "composeGig2.step"
            private const val KEY_COMPOSE_MODE = "composeGig2.composeMode"
            private const val KEY_DESCRIBE = "composeGig2.describeText"
            private const val KEY_DETECTED = "composeGig2.detectedArchetype"
            private const val KEY_ARCHETYPE = "composeGig2.taskArchetype"
            private const val KEY_CATEGORY = "composeGig2.category"
            private const val KEY_TITLE = "composeGig2.title"
            private const val KEY_DESCRIPTION = "composeGig2.description"
            private const val KEY_PHOTOS = "composeGig2.photos"
            private const val KEY_PRICE = "composeGig2.price"
            private const val KEY_LENGTH = "composeGig2.length"
            private const val KEY_HOLD_CARD_ID = "composeGig2.holdCardId"
            private const val KEY_HOLD_CARD_LABEL = "composeGig2.holdCardLabel"
            private const val KEY_SCHEDULE_TYPE = "composeGig2.scheduleType"
            private const val KEY_SCHEDULED_START = "composeGig2.scheduledStart"
            private const val KEY_LOCATION_MODE = "composeGig2.locationMode"
            private const val KEY_PLACE_LINE1 = "composeGig2.placeLine1"
            private const val KEY_PLACE_CITY = "composeGig2.placeCity"
            private const val KEY_PLACE_STATE = "composeGig2.placeState"
            private const val KEY_PLACE_ZIP = "composeGig2.placeZip"
            private const val KEY_PLACE_LAT = "composeGig2.placeLatitude"
            private const val KEY_PLACE_LNG = "composeGig2.placeLongitude"
            private const val KEY_HOME_LINE1 = "composeGig2.homeLine1"
            private const val KEY_HOME_CITY = "composeGig2.homeCity"
            private const val KEY_HOME_STATE = "composeGig2.homeState"
            private const val KEY_HOME_ZIP = "composeGig2.homeZip"
            private const val KEY_HOME_LAT = "composeGig2.homeLatitude"
            private const val KEY_HOME_LNG = "composeGig2.homeLongitude"
            private const val KEY_HOME_ID = "composeGig2.homeId"

            /** Add Home's address search: 3+ characters after a 300 ms pause. */
            private const val MIN_ADDRESS_QUERY_LENGTH = 3
            private const val ADDRESS_SEARCH_DEBOUNCE_MILLIS = 300L
            private const val KEY_DEADLINE = "composeGig2.deadline"
            private const val KEY_CANCELLATION = "composeGig2.cancellationPolicy"
            private const val KEY_IS_URGENT = "composeGig2.isUrgent"
            private const val KEY_TAGS = "composeGig2.tags"
            private const val KEY_ENGAGEMENT = "composeGig2.engagementMode"
            private const val KEY_TOUCHED = "composeGig2.touchedFields"

            // What the job includes and the poster's own instructions (docs/product/deal-agent): they stay with the draft.
            private const val KEY_INCLUDES = "composeGig2.includes"
            private const val KEY_SHEET = "composeGig2.handleItSheet"
            private const val KEY_HANDLE_IT = "composeGig2.handleIt"
            private const val KEY_HANDLE_MUST = "composeGig2.handleItMust"
            private const val KEY_HANDLE_UNTIL = "composeGig2.handleItUntil"
            private const val KEY_HANDLE_PRIORITY = "composeGig2.handleItPriority"
            private const val KEY_HANDLE_NEGOTIATE = "composeGig2.handleItNegotiate"
            private const val KEY_HANDLE_PREFER = "composeGig2.handleItPreferTime"
            private const val KEY_OWN_ROWS = "composeGig2.includesOwn"
            private const val NOTHING_FIRST = "none"
            private const val KEY_AGREED = "composeGig2.handleItAgreed"
            private const val KEY_AGREED_UNTIL = "composeGig2.handleItAgreedUntil"
            private const val FIELD_INCLUDES = "includes"
            private const val KEY_ACCOUNT = "composeGig2.account"
            private val SAVES_A_DRAFT = setOf(GigComposeStep.BudgetMode, GigComposeStep.Review)

            /** What a parked draft asks Pantopus to do once it is posted, or null. */
            internal fun instructionsFrom(draft: GigQueuedDraft): DealTermsDto? {
                val form = formFromSnapshot { draft.form[it] }
                if (form.way == GigEngagementMode.InstantAccept) return null
                val asked = form.includes.orEmpty().filterValues { it == RequirementPickDto.BY_HELPER }.keys.map { MustRow(it, it) }
                return form.handleIt?.toDto(asked)
            }

            // P6c — persona switching (beneficiary business identity).
            private const val KEY_BENEFICIARY_ID = "composeGig2.beneficiaryUserId"
            private const val KEY_BENEFICIARY_LABEL = "composeGig2.beneficiaryLabel"

            /** P0.1 — debounce ahead of the backend magic-draft call. */
            private const val DETECTION_DEBOUNCE_MS = 700L

            /** P0.1 — minimum word count before the backend parse fires. */
            private const val MIN_DRAFT_WORDS = 3
            private const val MIN_DETECT_TEXT_LENGTH = 3
            private const val MAX_TAG_LENGTH = 50

            /** A12.8 — backend `UNDO_WINDOW_MS` fallback. */
            private const val DEFAULT_UNDO_WINDOW_MS = 10_000L

            /** Nav args set by a Home seasonal-checklist "Hire". */
            const val CHECKLIST_HOME_KEY = "checklistHome"
            const val CHECKLIST_ITEM_KEY = "checklistItem"

            /** Nav arg: a saved draft to go on with. */
            const val DRAFT_KEY = "draft"

            /** A draft that another account on this phone put aside isn't shown to this one. */
            internal fun isTheirs(
                draft: GigQueuedDraft,
                account: String?,
            ): Boolean = draft.form[KEY_ACCOUNT]?.let { it == account } ?: true

            /** Nav arg: words to start the task from. */
            const val WORDS_KEY = "words"
            internal const val CHECKLIST_LINK_FAILED_MESSAGE = "This task could not be marked on your seasonal checklist."

            /** P0.2 — `file_type` form field on `POST /api/files/upload`. */
            private const val GIG_PHOTO_FILE_TYPE = "gig_photo"

            // P0.1 — touched-field keys for the magic-draft prefill guard.
            private const val FIELD_CATEGORY = "category"
            private const val FIELD_TITLE = "title"
            private const val FIELD_DESCRIPTION = "description"
            private const val FIELD_PRICE = "price"
            private const val FIELD_SCHEDULE = "schedule"
            private const val FIELD_TAGS = "tags"
            private const val FIELD_URGENT = "urgent"
            private const val FIELD_LENGTH = "length"
            private const val FIELD_MODULES = "modules"

            private fun wordCount(text: String): Int = text.trim().split(Regex("\\s+")).count { it.isNotEmpty() }

            /** "60.0" reads as "60" in the price fields; keep cents when present. */
            internal fun formatPriceValue(value: Double?): String? =
                value?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() }

            /** Backend `task_archetype` that owns the delivery module. */
            internal const val ARCHETYPE_DELIVERY = "delivery_errand"

            /** Backend `task_archetype` that owns the pro-service module. */
            internal const val ARCHETYPE_PRO_SERVICE = "pro_service_quote"

            /**
             * A12.8 — manual-path default `task_archetype` for a category
             * (the magic draft supplies the real one when available). The
             * categories past the first eight follow the backend's
             * `inferArchetypeFromCategory` (backend/services/magicTaskService.js).
             */
            fun archetypeForCategory(category: GigComposeCategory): String =
                when (category) {
                    GigComposeCategory.Handyman, GigComposeCategory.Cleaning -> "home_service"
                    GigComposeCategory.Moving -> "quick_help"
                    GigComposeCategory.PetCare, GigComposeCategory.ChildCare -> "care_task"
                    GigComposeCategory.Tutoring -> "quick_help"
                    GigComposeCategory.Delivery -> "delivery_errand"
                    GigComposeCategory.Tech -> "quick_help"
                    GigComposeCategory.Other -> "general"
                    GigComposeCategory.Gardening -> "home_service"
                    GigComposeCategory.Photography, GigComposeCategory.Cooking -> "quick_help"
                    GigComposeCategory.EventHelp -> "event_shift"
                    GigComposeCategory.Errands, GigComposeCategory.GroceryPickup -> ARCHETYPE_DELIVERY
                    GigComposeCategory.Plumbing, GigComposeCategory.Electrical, GigComposeCategory.Hvac,
                    GigComposeCategory.Roofing, GigComposeCategory.GeneralContractor,
                    GigComposeCategory.LandscapingPro, GigComposeCategory.HomeInspector,
                    GigComposeCategory.PaintingPro, GigComposeCategory.Flooring,
                    -> ARCHETYPE_PRO_SERVICE
                }

            /** Work that needs a licence: its tasks ask for quotes. */
            fun isLicensed(category: GigComposeCategory?): Boolean = category?.let(::archetypeForCategory) == ARCHETYPE_PRO_SERVICE

            /** A12.8 — wire `schedule_type` for the magic-post draft. */
            internal fun scheduleWireValue(form: GigComposeFormState): String =
                when {
                    // Need now starts when someone accepts it.
                    form.isUrgent || form.way == GigEngagementMode.InstantAccept -> "asap"
                    form.scheduleType == GigComposeScheduleType.OneTime && form.scheduledStartISO != null -> "scheduled"
                    else -> "flexible"
                }

            /** Draft `location_mode` (home/current/address/map_pin only). */
            internal fun draftLocationMode(mode: GigComposeLocationMode): String =
                when (mode) {
                    GigComposeLocationMode.YourAddress -> "home"
                    GigComposeLocationMode.APlace -> "address"
                    // "Virtual" has no draft location_mode — home is the
                    // backend default; the outer location.mode is `custom`
                    // and task_format `remote` carries the meaning.
                    GigComposeLocationMode.Virtual -> "home"
                }

            /** Magic-post `text` — backend requires ≥3 chars even on the classic path. */
            internal fun magicPostText(
                form: GigComposeFormState,
                title: String,
                description: String,
            ): String =
                form.describeText
                    .trim()
                    .takeIf { it.length >= MAGIC_POST_TEXT_MIN }
                    ?.take(MAGIC_POST_TEXT_MAX)
                    ?: "$title. $description".take(MAGIC_POST_TEXT_MAX)

            private const val MAGIC_POST_TEXT_MIN = 3
            private const val MAGIC_POST_TEXT_MAX = 2000

            /** P0.1 — tolerant backend `schedule_type` → composer enum. */
            internal fun scheduleTypeFromDraft(raw: String?): GigComposeScheduleType? =
                when ((raw ?: "").lowercase().replace("_", "").replace("-", "")) {
                    "scheduled", "onetime", "once" -> GigComposeScheduleType.OneTime
                    "recurring", "repeat", "repeating" -> GigComposeScheduleType.Recurring
                    "flexible", "flex", "anytime", "asap", "today" -> GigComposeScheduleType.Flexible
                    else -> null
                }

            /** B.3 — deterministic keyword → archetype map (stand-in for backend NLP). */
            fun detectArchetype(text: String): GigComposeCategory? {
                val lower = text.lowercase()
                if (lower.length < MIN_DETECT_TEXT_LENGTH) return null

                fun has(words: List<String>) = words.any { lower.contains(it) }

                return when {
                    has(listOf("move", "moving", "haul", "u-haul", "load boxes")) -> GigComposeCategory.Moving
                    has(listOf("clean", "tidy", "scrub", "vacuum", "mop")) -> GigComposeCategory.Cleaning
                    has(listOf("mow", "lawn", "garden", "weed", "hedge", "landscap", "yard")) -> GigComposeCategory.Gardening
                    has(
                        listOf(
                            "assemble", "ikea", "furniture", "shelf", "shelves", "mount", "drill",
                            "fix", "repair", "install", "handy", "patch", "drywall",
                        ),
                    ) -> GigComposeCategory.Handyman
                    has(listOf("dog", "cat", " pet", "puppy", "litter", "groom", "walk")) -> GigComposeCategory.PetCare
                    has(listOf("babysit", "nanny", "kids", "child", "daycare")) -> GigComposeCategory.ChildCare
                    has(listOf("tutor", "lesson", "math", "homework", "test prep", "teach")) -> GigComposeCategory.Tutoring
                    has(listOf("photo", "portrait", "headshot")) -> GigComposeCategory.Photography
                    has(listOf("cook", "chef", "meal", "cater")) -> GigComposeCategory.Cooking
                    has(listOf("deliver", "pickup", "pick up", "drop off", "errand", "courier")) -> GigComposeCategory.Delivery
                    has(
                        listOf("wifi", "wi-fi", "computer", "laptop", "printer", "router", "troubleshoot", "setup"),
                    ) -> GigComposeCategory.Tech
                    has(listOf("event", "party", "birthday", "decorat")) -> GigComposeCategory.EventHelp
                    else -> null
                }
            }

            /**
             * E.1 — normalise a freeform tag for storage: trimmed,
             * lowercased, without a leading `#`, whitespace collapsed to
             * single hyphens, capped at 50 chars. Returns null for empty
             * input.
             */
            internal fun normalizeTag(raw: String): String? {
                val withoutHash = raw.trim().lowercase().removePrefix("#")
                val hyphenated =
                    withoutHash
                        .split(Regex("\\s+"))
                        .filter { it.isNotEmpty() }
                        .joinToString("-")
                return hyphenated.take(MAX_TAG_LENGTH).ifEmpty { null }
            }

            /** Strip everything except digits + a single decimal point. */
            internal fun sanitizePrice(raw: String): String {
                var seenDot = false
                val out = StringBuilder()
                for (c in raw) {
                    if (c.isDigit()) {
                        out.append(c)
                    } else if (c == '.' && !seenDot) {
                        out.append(c)
                        seenDot = true
                    }
                }
                return out.toString()
            }

            // MARK: - P6c shared form snapshot + body assembly

            /**
             * Scalar form → `composeGig2.*` map. Single encoding shared by
             * [SavedStateHandle] persistence and the offline
             * [GigDraftQueue] (module objects stay in-memory in both).
             */
            internal fun formSnapshot(form: GigComposeFormState): Map<String, Any?> =
                mapOf(
                    KEY_STEP to form.step,
                    KEY_COMPOSE_MODE to form.composeMode.name,
                    KEY_DESCRIBE to form.describeText,
                    KEY_DETECTED to form.detectedArchetype?.name,
                    KEY_ARCHETYPE to form.taskArchetype,
                    KEY_CATEGORY to form.category?.name,
                    KEY_TITLE to form.title,
                    KEY_DESCRIPTION to form.description,
                    KEY_PHOTOS to ArrayList(form.photoIds),
                    KEY_PRICE to form.price,
                    KEY_LENGTH to form.length?.name,
                    KEY_HOLD_CARD_ID to form.holdCard?.id,
                    KEY_HOLD_CARD_LABEL to form.holdCard?.label,
                    KEY_SCHEDULE_TYPE to form.scheduleType?.name,
                    KEY_SCHEDULED_START to form.scheduledStartISO,
                    KEY_LOCATION_MODE to form.locationMode?.name,
                    KEY_PLACE_LINE1 to form.placeAddress.line1,
                    KEY_PLACE_CITY to form.placeAddress.city,
                    KEY_PLACE_STATE to form.placeAddress.state,
                    KEY_PLACE_ZIP to form.placeAddress.zip,
                    KEY_PLACE_LAT to form.placeAddress.latitude,
                    KEY_PLACE_LNG to form.placeAddress.longitude,
                    KEY_HOME_LINE1 to form.homeAddress?.line1,
                    KEY_HOME_CITY to form.homeAddress?.city,
                    KEY_HOME_STATE to form.homeAddress?.state,
                    KEY_HOME_ZIP to form.homeAddress?.zip,
                    KEY_HOME_LAT to form.homeAddress?.latitude,
                    KEY_HOME_LNG to form.homeAddress?.longitude,
                    KEY_HOME_ID to form.homeAddress?.homeId,
                    KEY_DEADLINE to form.deadlineISO,
                    KEY_CANCELLATION to form.cancellationPolicy?.name,
                    KEY_IS_URGENT to form.isUrgent,
                    KEY_TAGS to ArrayList(form.tags),
                    KEY_ENGAGEMENT to form.engagementOverride?.name,
                    KEY_INCLUDES to form.includes?.toWords(),
                    // The limit as typed, also when it is empty: its being there says that there are instructions.
                    KEY_HANDLE_IT to form.handleIt?.limit,
                    KEY_HANDLE_MUST to form.handleIt?.must?.let { ArrayList(it) },
                    KEY_HANDLE_UNTIL to form.handleIt?.until,
                    KEY_HANDLE_PRIORITY to form.handleIt?.priority?.wire,
                    KEY_HANDLE_PREFER to form.handleIt?.takeIf { it.preferSaid }?.let { it.preferTime ?: NOTHING_FIRST },
                    KEY_HANDLE_NEGOTIATE to form.handleIt?.negotiate?.takeIf { it.on }?.toJson(),
                    KEY_BENEFICIARY_ID to form.beneficiaryUserId,
                    KEY_BENEFICIARY_LABEL to form.beneficiaryLabel,
                    GigDraftQueue.REQUEST_ID to form.requestId,
                    GigDraftQueue.REPLY to form.reply?.name,
                )

            /** Inverse of [formSnapshot] over any key-value source. */
            @Suppress("CyclomaticComplexMethod")
            internal fun formFromSnapshot(read: (String) -> Any?): GigComposeFormState {
                fun string(key: String): String? = read(key) as? String

                fun stringList(key: String): List<String> = (read(key) as? List<*>)?.filterIsInstance<String>() ?: emptyList()
                return GigComposeFormState(
                    step = read(KEY_STEP) as? Int ?: GigComposeStep.Describe.ordinal0,
                    composeMode =
                        string(KEY_COMPOSE_MODE)?.let { name -> ComposeMode.entries.firstOrNull { it.name == name } }
                            ?: ComposeMode.Magic,
                    describeText = string(KEY_DESCRIBE) ?: "",
                    detectedArchetype =
                        string(KEY_DETECTED)?.let { name -> GigComposeCategory.entries.firstOrNull { it.name == name } },
                    taskArchetype = string(KEY_ARCHETYPE),
                    category = string(KEY_CATEGORY)?.let { name -> GigComposeCategory.entries.firstOrNull { it.name == name } },
                    title = string(KEY_TITLE) ?: "",
                    description = string(KEY_DESCRIPTION) ?: "",
                    photoIds = stringList(KEY_PHOTOS),
                    price = string(KEY_PRICE) ?: "",
                    length = string(KEY_LENGTH)?.let { name -> GigTaskLength.entries.firstOrNull { it.name == name } },
                    holdCard = string(KEY_HOLD_CARD_ID)?.let { id -> GigHoldCard(id, string(KEY_HOLD_CARD_LABEL).orEmpty()) },
                    scheduleType =
                        string(KEY_SCHEDULE_TYPE)?.let { name -> GigComposeScheduleType.entries.firstOrNull { it.name == name } },
                    scheduledStartISO = string(KEY_SCHEDULED_START),
                    locationMode =
                        string(KEY_LOCATION_MODE)?.let { name -> GigComposeLocationMode.entries.firstOrNull { it.name == name } },
                    placeAddress =
                        GigComposePlaceAddress(
                            line1 = string(KEY_PLACE_LINE1) ?: "",
                            city = string(KEY_PLACE_CITY) ?: "",
                            state = string(KEY_PLACE_STATE) ?: "",
                            zip = string(KEY_PLACE_ZIP) ?: "",
                            latitude = (read(KEY_PLACE_LAT) as? Number)?.toDouble(),
                            longitude = (read(KEY_PLACE_LNG) as? Number)?.toDouble(),
                        ),
                    homeAddress =
                        string(KEY_HOME_ID)?.let { homeId ->
                            GigComposePlaceAddress(
                                line1 = string(KEY_HOME_LINE1) ?: "",
                                city = string(KEY_HOME_CITY) ?: "",
                                state = string(KEY_HOME_STATE) ?: "",
                                zip = string(KEY_HOME_ZIP) ?: "",
                                latitude = (read(KEY_HOME_LAT) as? Number)?.toDouble(),
                                longitude = (read(KEY_HOME_LNG) as? Number)?.toDouble(),
                                homeId = homeId,
                            )
                        },
                    deadlineISO = string(KEY_DEADLINE),
                    cancellationPolicy =
                        string(KEY_CANCELLATION)?.let { name -> GigCancellationPolicy.entries.firstOrNull { it.name == name } },
                    isUrgent = read(KEY_IS_URGENT) as? Boolean ?: false,
                    tags = stringList(KEY_TAGS),
                    engagementOverride =
                        string(KEY_ENGAGEMENT)?.let { name -> GigEngagementMode.entries.firstOrNull { it.name == name } },
                    includes = read(KEY_INCLUDES)?.let { includesFrom(stringList(KEY_INCLUDES)) },
                    handleIt =
                        string(KEY_HANDLE_IT)?.let { limit ->
                            HandleItTerms(
                                limit = limit,
                                must = read(KEY_HANDLE_MUST)?.let { stringList(KEY_HANDLE_MUST).toSet() },
                                until = string(KEY_HANDLE_UNTIL),
                                priority = DealPriority.of(string(KEY_HANDLE_PRIORITY)),
                                negotiate = NegotiateTerms.fromJson(string(KEY_HANDLE_NEGOTIATE)) ?: NegotiateTerms(),
                                preferTime = string(KEY_HANDLE_PREFER)?.takeUnless { it == NOTHING_FIRST },
                                preferSaid = string(KEY_HANDLE_PREFER) != null,
                            )
                        },
                    beneficiaryUserId = string(KEY_BENEFICIARY_ID),
                    beneficiaryLabel = string(KEY_BENEFICIARY_LABEL),
                    requestId = string(GigDraftQueue.REQUEST_ID),
                    reply = GigFormReply.entries.firstOrNull { it.name == string(GigDraftQueue.REPLY) },
                )
            }

            /** The fields a draft's owner set. One from before that was kept says it by having them. */
            private fun touchedIn(draft: Map<String, Any?>): Set<String> {
                (draft[KEY_TOUCHED] as? List<*>)?.let { return it.filterIsInstance<String>().toSet() }
                val form = formFromSnapshot(draft::get)
                return buildSet {
                    if (form.category != null) add(FIELD_CATEGORY)
                    if (form.title.isNotBlank()) add(FIELD_TITLE)
                    if (form.description.isNotBlank()) add(FIELD_DESCRIPTION)
                    if (form.price.isNotBlank()) add(FIELD_PRICE)
                    if (form.length != null) add(FIELD_LENGTH)
                    if (form.scheduleType != null) add(FIELD_SCHEDULE)
                    if (form.tags.isNotEmpty()) add(FIELD_TAGS)
                    if (form.isUrgent) add(FIELD_URGENT)
                    if (form.includes != null) add(FIELD_INCLUDES)
                }
            }

            /** P6c — wrap the form snapshot as an offline-queue entry. */
            internal fun queuedDraftOf(
                form: GigComposeFormState,
                id: String? = null,
                /** What the person set themself. */
                touched: Collection<String> = emptyList(),
            ): GigQueuedDraft =
                GigQueuedDraft(
                    id = id ?: UUID.randomUUID().toString(),
                    createdAtEpochMs = System.currentTimeMillis(),
                    title =
                        form.title.trim().ifEmpty { form.describeText.trim() }.ifEmpty { "Untitled task" }
                            .take(DRAFT_TITLE_MAX),
                    form = formSnapshot(form) + (KEY_TOUCHED to ArrayList(touched)),
                )

            /** P6c — queued draft → magic-post body (feed retry path). */
            fun bodyFromQueuedDraft(draft: GigQueuedDraft): MagicPostBody? = bodyFromForm(formFromSnapshot { draft.form[it] })

            private const val DRAFT_TITLE_MAX = 80

            /** P6c — offline / transport-failure submit message. */
            internal const val DRAFT_SAVED_OFFLINE_MESSAGE =
                "You're offline — draft saved. Post it from the Gigs feed when you're back online."

            /** No answer came to a post that was sent. */
            internal const val POST_UNCONFIRMED_MESSAGE =
                "We couldn’t confirm your post. Check My tasks before posting again."
            internal const val POST_NOT_THERE_MESSAGE = "We couldn’t confirm your post."
            internal const val MAYBE_POSTED_MESSAGE = "This task may already be posted. Check My tasks before posting again."
            private const val GIG_OPEN = "open"

            /**
             * Pure [MagicPostBody] assembly. Returns null when a required
             * field is missing or invalid (e.g. a queued draft whose
             * scheduled start slipped into the past).
             */
            @Suppress("ReturnCount", "LongMethod")
            internal fun bodyFromForm(
                form: GigComposeFormState,
                aiConfidence: Double? = null,
                aiDraft: MagicDraftDto? = null,
            ): MagicPostBody? {
                val title = form.title.trim()
                val description = form.description.trim()
                val scheduleType = form.scheduleType ?: return null
                val locationMode = form.locationMode ?: return null
                if (!hasValidTitleAndDescription(title, description)) return null
                val way = form.way
                val needNow = way == GigEngagementMode.InstantAccept
                if (!form.hasValidPrice) return null
                if (!needNow && !canSendStart(scheduleType, form)) return null
                // Virtual posts no place (a remote task); the others need a picked point.
                val location =
                    if (locationMode == GigComposeLocationMode.Virtual) null else composedLocation(locationMode, form) ?: return null
                val scheduleWire = scheduleWireValue(form)
                val urgentDetails = resolvedUrgentDetails(form, aiDraft)
                // Flat module columns only ride when their module is the
                // active one — mirrors RN's `showDelivery` /
                // `showProServices` gates (`gig-v2/new.tsx:325-343`).
                val archetype = form.taskArchetype ?: form.category?.let(::archetypeForCategory)
                val delivery = form.deliveryDetails.takeIf { archetype == ARCHETYPE_DELIVERY }
                val pro = form.proServiceDetails.takeIf { archetype == ARCHETYPE_PRO_SERVICE }
                if (pro?.isDepositAmountMissing == true) return null
                val draft =
                    MagicDraftDto(
                        title = title,
                        description = description,
                        category = form.category?.backendLabel,
                        taskArchetype = archetype,
                        payType = way.payType,
                        budgetFixed = form.priceValue.takeIf { way.asksPrice },
                        estimatedHours = form.length?.hours,
                        scheduleType = scheduleWire,
                        timeWindowStart = if (scheduleWire == "scheduled") form.scheduledStartISO else null,
                        // E.1 deadline sheet → the draft's time-window end (the
                        // magic-post schema has no standalone `deadline`).
                        timeWindowEnd = form.deadlineISO,
                        locationMode = draftLocationMode(locationMode),
                        isUrgent = form.isUrgent.takeIf { it },
                        tags = form.tags.ifEmpty { null },
                        attachments = form.photoIds.ifEmpty { null },
                        items = form.items.filter { it.name.isNotBlank() }.ifEmpty { null },
                        cancellationPolicy = form.cancellationPolicy?.wireValue,
                        // Need now tells people nearby at once, as an urgent task does.
                        startsAsap = if (needNow) true else urgentDetails?.startsAsap,
                        responseWindowMinutes = urgentDetails?.responseWindowMinutes,
                        careDetails = form.careDetails,
                        logisticsDetails = form.logisticsDetails,
                        remoteDetails = form.remoteDetails,
                        urgentDetails = urgentDetails,
                        eventDetails = form.eventDetails,
                        pickupAddress = delivery?.pickupAddress?.trim()?.ifEmpty { null },
                        pickupNotes = delivery?.pickupNotes?.trim()?.ifEmpty { null },
                        dropoffAddress = delivery?.dropoffAddress?.trim()?.ifEmpty { null },
                        dropoffNotes = delivery?.dropoffNotes?.trim()?.ifEmpty { null },
                        deliveryProofRequired = delivery?.proofRequired,
                        requiresLicense = pro?.requiresLicense,
                        licenseType = pro?.licenseType?.trim()?.ifEmpty { null },
                        requiresInsurance = pro?.requiresInsurance,
                        scopeDescription = pro?.scopeDescription?.trim()?.ifEmpty { null },
                        depositRequired = pro?.depositRequired,
                        depositAmount = pro?.takeIf { it.depositRequired }?.depositAmount?.toDoubleOrNull(),
                        requirements = form.includes.toPicks(),
                    )
                return MagicPostBody(
                    text = magicPostText(form, title, description),
                    draft = draft,
                    location = location,
                    // P6c — persona switching: null posts as Personal, a
                    // business's postable user id posts on its behalf.
                    beneficiaryUserId = form.beneficiaryUserId,
                    sourceFlow = if (form.composeMode == ComposeMode.Magic) "magic" else "classic",
                    engagementMode = way.wireValue,
                    holdPaymentMethodId = form.holdCard?.id.takeIf { needNow },
                    taskFormat = taskFormatFor(locationMode),
                    aiConfidence = aiConfidence,
                    aiDraftJson = aiDraft,
                    clientRequestId = form.requestId,
                )
            }

            /**
             * A form that was sent and got no answer goes out also once its day has passed: the task may be there already. Where
             * it isn't, the server refuses the day in its own words.
             */
            private fun canSendStart(
                type: GigComposeScheduleType,
                form: GigComposeFormState,
            ): Boolean = hasValidScheduledStart(type, form.scheduledStartISO) || (form.reply != null && form.scheduledStartISO != null)

            internal fun hasValidTitleAndDescription(
                title: String,
                description: String,
            ): Boolean =
                title.length in GigComposeLimits.TITLE_MIN..GigComposeLimits.TITLE_MAX &&
                    description.length in GigComposeLimits.DESCRIPTION_MIN..GigComposeLimits.DESCRIPTION_MAX

            internal fun hasValidScheduledStart(
                type: GigComposeScheduleType,
                scheduledStart: String?,
            ): Boolean = type != GigComposeScheduleType.OneTime || isFutureInstant(scheduledStart)

            internal fun isFutureInstant(iso: String?): Boolean =
                iso?.let { value ->
                    try {
                        Instant.parse(value).isAfter(Instant.now())
                    } catch (_: DateTimeParseException) {
                        false
                    }
                } ?: false

            private fun taskFormatFor(mode: GigComposeLocationMode): String? =
                if (mode == GigComposeLocationMode.Virtual) {
                    "remote"
                } else {
                    null
                }

            /** Urgent module rides along whenever the boost is on. */
            private fun resolvedUrgentDetails(
                form: GigComposeFormState,
                aiDraft: MagicDraftDto?,
            ): UrgentDetailsDto? =
                when {
                    !form.isUrgent -> null
                    else -> aiDraft?.urgentDetails ?: UrgentDetailsDto(startsAsap = true)
                }

            /**
             * The picked point: the primary Home's for `YourAddress`, the
             * resolved suggestion's for `APlace`. Null while there is none.
             */
            private fun composedLocation(
                mode: GigComposeLocationMode,
                form: GigComposeFormState,
            ): MagicPostLocation? {
                val place =
                    when (mode) {
                        GigComposeLocationMode.YourAddress -> form.homeAddress
                        GigComposeLocationMode.APlace -> form.placeAddress.takeIf { it.isComplete }
                        GigComposeLocationMode.Virtual -> null
                    } ?: return null
                val latitude = place.latitude ?: return null
                val longitude = place.longitude ?: return null
                return MagicPostLocation(
                    mode = mode.wireMode,
                    latitude = latitude,
                    longitude = longitude,
                    address = place.line1.trim(),
                    city = place.city.trim().ifEmpty { null },
                    state = place.state.trim().ifEmpty { null },
                    zip = place.zip.trim().ifEmpty { null },
                    homeId = place.homeId,
                )
            }
        }
    }

/** A resolved suggestion as the "A place" fields, or null when it has no usable point. */
private fun NormalizedAddress.toComposePlace(suggestion: GeoSuggestion): GigComposePlaceAddress? {
    val lat = latitude ?: return null
    val lng = longitude ?: return null
    return GigComposePlaceAddress(
        line1 = address?.trim().orEmpty().ifEmpty { suggestion.primaryText },
        city = city.orEmpty(),
        state = state.orEmpty(),
        zip = zipcode.orEmpty(),
        latitude = lat,
        longitude = lng,
    ).takeUnless { lat == 0.0 && lng == 0.0 }
}

/** A Home seasonal-checklist item whose "Hire" opened the wizard. */
data class GigChecklistLink(
    val homeId: String,
    val itemId: String,
) {
    companion object {
        private val ID = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

        /** Both nav args, when both are ids; otherwise no link. */
        fun from(
            homeId: String?,
            itemId: String?,
        ): GigChecklistLink? {
            val home = homeId?.takeIf { ID.matches(it) }
            val item = itemId?.takeIf { ID.matches(it) }
            return if (home != null && item != null) GigChecklistLink(home, item) else null
        }
    }
}
