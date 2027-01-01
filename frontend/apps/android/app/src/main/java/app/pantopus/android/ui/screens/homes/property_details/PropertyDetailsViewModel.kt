@file:Suppress("MagicNumber", "PackageNaming")

package app.pantopus.android.ui.screens.homes.property_details

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.readerMessage
import app.pantopus.android.data.api.models.homes.DocumentFactValue
import app.pantopus.android.data.api.models.homes.DocumentFactsAnswerDto
import app.pantopus.android.data.api.models.homes.HouseholdFactChange
import app.pantopus.android.data.api.models.homes.HouseholdPartDto
import app.pantopus.android.data.api.models.homes.PropertyCountyRecordDto
import app.pantopus.android.data.api.models.homes.PropertyDetailsResponse
import app.pantopus.android.data.api.models.homes.PropertyHomeDto
import app.pantopus.android.data.api.models.homes.PropertyRecordSectionDto
import app.pantopus.android.data.api.models.homes.RecordProblemRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.homes.RefusedFact
import app.pantopus.android.data.homes.refusedFact
import app.pantopus.android.data.store.HomeStoreKeys
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.data.store.Stored
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.screens.homes.HomeCopyGateFactory
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.util.Locale
import javax.inject.Inject

const val PROPERTY_DETAILS_HOME_ID_KEY = "homeId"

/**
 * ViewModel for the read-mostly Property Details screen. Reads the home's
 * property fields from `GET /api/homes/:id/property-details` (route
 * `backend/routes/home.js:1949`) and projects them into the clean state.
 * The property facts + address are backed for everyone who can open the
 * home; the county record sections for its verified owners, whom
 * the server sends them to. The Verification (provenance) section + the
 * mismatch banner have no clean backend source. An injectable [loader]
 * seam (non-null) bypasses the network for previews + tests.
 */
@HiltViewModel
class PropertyDetailsViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val homesRepository: HomesRepository,
        gates: HomeCopyGateFactory,
    ) : ViewModel() {
        val homeId: String =
            requireNotNull(savedStateHandle[PROPERTY_DETAILS_HOME_ID_KEY]) {
                "PropertyDetailsViewModel requires a '$PROPERTY_DETAILS_HOME_ID_KEY' nav arg."
            }

        private var loader: ((String) -> PropertyDetailsContent)? = null
        private val _state = MutableStateFlow<PropertyDetailsUiState>(PropertyDetailsUiState.Loading)

        /** Observed state. */
        val state: StateFlow<PropertyDetailsUiState> = _state.asStateFlow()

        /** The quiet "Couldn't refresh. Showing 3:42 PM." line when a read fails on a copy past its max shown age. */
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** A change to the household's facts is on its way. */
        private val _savingFacts = MutableStateFlow(false)
        val savingFacts: StateFlow<Boolean> = _savingFacts.asStateFlow()

        /** The one of many boxes the last save was refused for, until the next try. */
        private val _refusedFact = MutableStateFlow<RefusedFact?>(null)
        val refusedFact: StateFlow<RefusedFact?> = _refusedFact.asStateFlow()

        /** "Add from a document": where reading the household's report stands, and what it found. */
        private val _documents = MutableStateFlow(HouseholdDocumentsState())
        val documents: StateFlow<HouseholdDocumentsState> = _documents.asStateFlow()
        private val _foundDocument = MutableStateFlow<DocumentFactsAnswerDto?>(null)
        val foundDocument: StateFlow<DocumentFactsAnswerDto?> = _foundDocument.asStateFlow()

        /** Founder decision 3: who may see this screen from the store's copy, and what leaves with the screen. */
        private val gate = gates.create(homeId, listOf(HomeStoreKeys.propertyDetails(homeId)))
        private var readGeneration = 0L
        private var active = true

        /** Preview/test constructor — injects a synchronous loader seam. */
        internal constructor(
            savedStateHandle: SavedStateHandle,
            homesRepository: HomesRepository,
            gates: HomeCopyGateFactory,
            loader: (String) -> PropertyDetailsContent,
        ) : this(savedStateHandle, homesRepository, gates) {
            this.loader = loader
        }

        /**
         * Screen entry and every return (Instant Screens): owners and household roles see the stored facts at once,
         * and the store answers a fresh copy without a request or revalidates an older one quietly.
         */
        fun load() {
            active = true
            if (loader != null) {
                if (_state.value is PropertyDetailsUiState.Loading) apply()
                return
            }
            if (_state.value is PropertyDetailsUiState.Loading && gate.showsCopy) {
                homesRepository.storedPropertyDetails(homeId)?.let {
                    _state.value = projection(contentFrom(it.home, it.countyRecord, it.household))
                }
            }
            read(force = false)
        }

        /** Pull or Retry: read now without blanking a household copy. */
        fun refresh() {
            if (loader != null) apply() else read(force = true)
        }

        /** Confirm, correct or undo the household's facts, then show the server's answer. False leaves the screen as it was. */
        fun saveFacts(
            changes: List<HouseholdFactChange>,
            onDone: (Boolean) -> Unit = {},
        ) {
            if (_savingFacts.value || changes.isEmpty()) return
            _savingFacts.value = true
            _refusedFact.value = null
            viewModelScope.launch {
                val answer = homesRepository.updateHouseholdFacts(homeId, changes)
                val saved = answer is NetworkResult.Success
                _refusedFact.value = (answer as? NetworkResult.Failure)?.error?.refusedFact()
                _savingFacts.value = false
                if (saved) read(force = true)
                onDone(saved)
            }
        }

        /**
         * The picked PDF's bytes (null when it couldn't be opened or is over the limit), read by the server and dropped;
         * the answer opens "Check what we found".
         */
        fun readDocument(pdf: ByteArray?) {
            if (_documents.value.reading) return
            if (pdf == null) {
                _documents.value = HouseholdDocumentsState(error = "Couldn't open that file. Choose a PDF of 15 MB or less.")
                return
            }
            _documents.value = HouseholdDocumentsState(reading = true)
            viewModelScope.launch {
                when (val result = homesRepository.readDocumentFacts(homeId, pdf)) {
                    is NetworkResult.Success -> {
                        _documents.value = HouseholdDocumentsState()
                        _foundDocument.value = result.data
                    }
                    is NetworkResult.Failure -> _documents.value = HouseholdDocumentsState(error = result.error.readerMessage())
                }
            }
        }

        fun closeDocument() {
            _foundDocument.value = null
        }

        /** The facts the household kept from its report, then the page as the server shows it. */
        fun saveDocumentFacts(
            facts: List<DocumentFactValue>,
            onDone: (Boolean) -> Unit,
        ) {
            val found = _foundDocument.value ?: return
            if (_savingFacts.value || facts.isEmpty()) return
            _savingFacts.value = true
            viewModelScope.launch {
                val result = homesRepository.saveDocumentFacts(homeId, found.kind, facts)
                _savingFacts.value = false
                if (result is NetworkResult.Success) {
                    _documents.value = HouseholdDocumentsState(notice = result.data.message)
                    _foundDocument.value = null
                    read(force = true)
                }
                onDone(result is NetworkResult.Success)
            }
        }

        /** "Is this your layout?": yes, no or undo, then show the server's answer. */
        fun answerFloorPlan(answer: String) {
            if (_savingFacts.value) return
            _savingFacts.value = true
            viewModelScope.launch {
                val sent = homesRepository.answerFloorPlan(homeId, answer) is NetworkResult.Success
                _savingFacts.value = false
                if (sent) read(force = true)
            }
        }

        /** "Report a problem": it reaches review, and the page stays as it is but for saying so. */
        fun reportProblem(
            section: String,
            field: String?,
            note: String?,
            onDone: (Boolean) -> Unit,
        ) {
            viewModelScope.launch {
                val sent = homesRepository.reportRecordProblem(homeId, RecordProblemRequest(section, field, note)) is NetworkResult.Success
                if (sent) read(force = true)
                onDone(sent)
            }
        }

        fun suspendContent() {
            active = false
            readGeneration += 1
            _refreshing.value = false
            if (!gate.showsCopy) clearCopy()
            gate.leave()
        }

        private fun clearCopy() {
            _refreshing.value = false
            _refreshNotice.value = null
            _state.value = PropertyDetailsUiState.Loading
        }

        override fun onCleared() {
            gate.leave()
        }

        private fun apply() {
            val seam = loader ?: return
            _state.value =
                try {
                    projection(seam(homeId))
                } catch (_: Exception) {
                    PropertyDetailsUiState.Error("Couldn't load property details. Pull to retry.")
                }
        }

        private fun read(force: Boolean) {
            if (!active) return
            val generation = ++readGeneration
            _refreshing.value =
                force && (_state.value is PropertyDetailsUiState.Clean || _state.value is PropertyDetailsUiState.Mismatch)
            if (_state.value is PropertyDetailsUiState.Error) _state.value = PropertyDetailsUiState.Loading
            viewModelScope.launch {
                val stored = readDetails(force, generation)
                if (generation != readGeneration) return@launch
                _refreshing.value = false
                _state.value =
                    stored.data?.let { projection(contentFrom(it.home, it.countyRecord, it.household)) }
                        ?: PropertyDetailsUiState.Error("Couldn't load property details. Pull to retry.")
                _refreshNotice.value = RefreshNotice(stored.fetchedAt, ::refresh).takeIf { stored.showsRefreshFailure(StoreKind.HOMES) }
            }
        }

        private suspend fun readDetails(
            force: Boolean,
            generation: Long,
        ): Stored<PropertyDetailsResponse> {
            val refusal = gate.checkForRead(force) { if (generation == readGeneration) clearCopy() }
            if (refusal != null) return Stored(failure = refusal)
            if (generation != readGeneration) return Stored()
            val stored = homesRepository.propertyDetailsStored(homeId, force || !gate.showsCopy)
            return if (!gate.showsCopy && stored.failure != null) Stored(failure = stored.failure) else stored
        }

        private fun projection(content: PropertyDetailsContent): PropertyDetailsUiState =
            if (content.banner == null) {
                PropertyDetailsUiState.Clean(content)
            } else {
                PropertyDetailsUiState.Mismatch(content)
            }

        companion object {
            /**
             * Map the backend `home` and the verified owner's county record
             * onto the screen's projection. Verification stays empty (no
             * clean source) and the banner is never raised from the backend,
             * so this always yields the clean state. Mirrors iOS
             * `PropertyDetailsViewModel.content(from:countyRecord:)`.
             */
            fun contentFrom(
                home: PropertyHomeDto,
                countyRecord: PropertyCountyRecordDto? = null,
                household: HouseholdPartDto? = null,
            ): PropertyDetailsContent {
                val line1 =
                    listOfNotNull(home.address?.nonBlank(), home.unitNumber?.nonBlank())
                        .joinToString(" · ")
                val stateZip =
                    listOfNotNull(home.state?.nonBlank(), (home.zipcode ?: home.zipCode)?.nonBlank())
                        .joinToString(" ")
                val line2 =
                    listOfNotNull(home.city?.nonBlank(), stateZip.nonBlank())
                        .joinToString(", ")

                val facts =
                    buildList {
                        home.homeType?.nonBlank()?.let {
                            add(PropertyFactRow(id = "type", label = "Type", value = humanize(it)))
                        }
                        home.yearBuilt?.let {
                            add(PropertyFactRow(id = "year", label = "Year built", value = it.toString(), mono = true))
                        }
                        home.bedrooms?.let {
                            add(PropertyFactRow(id = "beds", label = "Bedrooms", value = it.toString(), mono = true))
                        }
                        home.bathrooms?.let {
                            add(PropertyFactRow(id = "baths", label = "Bathrooms", value = formatBaths(it), mono = true))
                        }
                        home.sqFt?.let {
                            add(PropertyFactRow(id = "interior", label = "Interior", value = sqFtText(it), mono = true))
                        }
                        home.lotSqFt?.let {
                            add(PropertyFactRow(id = "lot", label = "Lot", value = sqFtText(it), mono = true))
                        }
                    }

                // The server words and formats every county-record row.
                val sections = countyRecord?.sections.orEmpty().mapNotNull(::recordSection)

                return PropertyDetailsContent(
                    address =
                        PropertyAddress(
                            line1 = line1.ifEmpty { "Address unavailable" },
                            line2 = line2,
                            latitude = home.location?.latitude,
                            longitude = home.location?.longitude,
                        ),
                    propertyFacts = facts,
                    recordSections = sections,
                    recordFooter = countyRecord?.footer?.nonBlank()?.takeIf { sections.isNotEmpty() },
                    verification = emptyList(),
                    banner = null,
                    household =
                        household?.let {
                            PropertyHouseholdContent(
                                sections = it.sections.mapNotNull(::recordSection),
                                groups = it.groups,
                                questions = it.questions,
                                countyPage = it.countyPage,
                                countyCheck = it.countyCheck,
                                floorPlan = it.floorPlan,
                                documents = it.documents,
                            )
                        },
                )
            }

            private fun recordSection(section: PropertyRecordSectionDto): PropertyRecordSection? {
                val rows =
                    section.rows.map {
                        PropertyFactRow(
                            id = it.id,
                            label = it.label,
                            value = it.value,
                            // Where the row came from, and under it what stands beside it ("County record: 3").
                            sub = listOfNotNull(it.tag, it.note).filter(String::isNotBlank).joinToString("\n").ifEmpty { null },
                            mono = it.mono == true,
                        )
                    }
                return rows.takeIf { it.isNotEmpty() }?.let {
                    PropertyRecordSection(id = section.id, title = section.title, rows = it, note = section.note)
                }
            }

            private fun humanize(raw: String): String =
                raw.replace('_', ' ')
                    .replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.US) else it.toString() }

            private fun formatBaths(value: Double): String = if (value % 1.0 == 0.0) value.toInt().toString() else value.toString()

            private fun String.nonBlank(): String? = trim().ifEmpty { null }
        }
    }

/** "45000 sq ft" with the locale's digit grouping ("45,000 sq ft"). */
private fun sqFtText(value: Number): String = "${NumberFormat.getIntegerInstance().format(value)} sq ft"
