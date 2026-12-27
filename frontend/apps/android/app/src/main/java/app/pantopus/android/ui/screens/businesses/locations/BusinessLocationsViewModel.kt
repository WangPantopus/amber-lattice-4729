@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.locations

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessLocationDto
import app.pantopus.android.data.api.models.businesses.BusinessLocationsResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Nav-arg key for the business UUID. */
const val BUSINESS_LOCATIONS_BUSINESS_ID_KEY = "businessId"

/**
 * Owner/staff Locations & Hours list. Reads `GET /api/businesses/:businessId/locations`; a row opens its editor
 * ([BusinessLocationEditorScreen]), and someone who manages locations can add one.
 */
@HiltViewModel
class BusinessLocationsViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        private val team: BusinessTeamRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String =
            requireNotNull(savedStateHandle[BUSINESS_LOCATIONS_BUSINESS_ID_KEY]) {
                "BusinessLocationsViewModel requires a '$BUSINESS_LOCATIONS_BUSINESS_ID_KEY' nav arg."
            }

        val title: String = "Locations & Hours"

        private val _state = MutableStateFlow<ListOfRowsUiState>(ListOfRowsUiState.Loading)
        val state: StateFlow<ListOfRowsUiState> = _state.asStateFlow()

        private val _canAdd = MutableStateFlow(false)

        /** This person may add and remove locations. */
        val canAdd: StateFlow<Boolean> = _canAdd.asStateFlow()

        /** Opens a location's editor; the host sets it. */
        var onOpen: (locationId: String) -> Unit = {}

        /** Every arrival: a location just added or changed shows as it is now. */
        fun load() {
            if (_state.value !is ListOfRowsUiState.Loaded) _state.value = ListOfRowsUiState.Loading
            viewModelScope.launch {
                val access = async { (team.access(businessId) as? NetworkResult.Success)?.data }
                val locations = async { businesses.locations(businessId) }
                // First: an empty list offers adding one only to those who may.
                access.await()?.let { _canAdd.value = it.allows("locations.manage") }
                show(locations.await())
            }
        }

        fun refresh() = load()

        private fun show(result: NetworkResult<BusinessLocationsResponse>) {
            when (result) {
                is NetworkResult.Success -> rebuild(result.data.locations)
                is NetworkResult.Failure -> {
                    _state.value = ListOfRowsUiState.Error("Couldn't load locations. Pull to retry.")
                }
            }
        }

        private fun rebuild(locations: List<BusinessLocationDto>) {
            if (locations.isEmpty()) {
                _state.value =
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.MapPin,
                        headline = "No locations yet",
                        subcopy =
                            "Add a storefront or service area so people know where to find you.",
                        ctaTitle = "Add a location".takeIf { _canAdd.value },
                        onCta = { onOpen(NEW_LOCATION_ID) },
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                    )
                return
            }
            val rows =
                locations.map { location ->
                    val isPrimary = location.isPrimary == true
                    RowModel(
                        id = location.id,
                        title = displayTitle(location),
                        onTap = { onOpen(location.id) },
                        subtitle = subtitle(location),
                        template = if (isPrimary) RowTemplate.StatusChip else RowTemplate.FileChevron,
                        leading =
                            RowLeading.TypeIcon(
                                icon = PantopusIcon.MapPin,
                                background = PantopusColors.businessBg,
                                foreground = PantopusColors.business,
                            ),
                        trailing =
                            if (isPrimary) {
                                RowTrailing.Status(text = "Primary", variant = StatusChipVariant.Business)
                            } else {
                                RowTrailing.Chevron
                            },
                    )
                }
            _state.value =
                ListOfRowsUiState.Loaded(
                    sections =
                        listOf(
                            RowSection(
                                id = "locations",
                                header = "Locations · ${locations.size}",
                                rows = rows,
                            ),
                        ),
                    hasMore = false,
                )
        }

        private fun displayTitle(location: BusinessLocationDto): String =
            location.label?.trimmedNonEmpty()
                ?: location.city?.trimmedNonEmpty()
                ?: location.address?.trimmedNonEmpty()
                ?: "Location"

        private fun subtitle(location: BusinessLocationDto): String? {
            val parts = mutableListOf<String>()
            // One added while creating the business has no pin until its owner says what it is (it may be a home).
            if (location.location == null && location.locationType != "mailing_only") parts.add("Not on the map yet, tap to finish")
            location.streetLine?.let(parts::add)
            val locality =
                listOfNotNull(location.city?.trimmedNonEmpty(), location.state?.trimmedNonEmpty())
                    .joinToString(", ")
            if (locality.isNotEmpty()) parts.add(locality)
            location.zipcode?.trimmedNonEmpty()?.let(parts::add)
            return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
        }

        private fun String.trimmedNonEmpty(): String? = trim().takeIf { it.isNotEmpty() }
    }
