@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.owner_dashboard

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.BusinessMomentLocationDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.MomentsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The storefronts the open business may share a Moment at (Wave B, `GET /api/moments/business-options`): none while
 * the switch is off, the business isn't verified, it has no public storefront, or this person may not post for it.
 */
@HiltViewModel
class OwnerMomentEntryViewModel
    @Inject
    constructor(
        private val moments: MomentsRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String? = savedStateHandle[BUSINESS_OWNER_BUSINESS_ID_KEY]

        private val _storefronts = MutableStateFlow<List<BusinessMomentLocationDto>>(emptyList())
        val storefronts: StateFlow<List<BusinessMomentLocationDto>> = _storefronts.asStateFlow()

        /** On every showing, so the count follows a Moment just shared; a failed read keeps what was known. */
        fun refresh() {
            viewModelScope.launch {
                val options = (moments.businessOptions() as? NetworkResult.Success)?.data ?: return@launch
                _storefronts.value =
                    options.businesses.takeIf { options.enabled }?.firstOrNull { it.id == businessId }?.locations.orEmpty()
            }
        }
    }
