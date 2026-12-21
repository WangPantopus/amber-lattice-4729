@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.ui.screens.businesses.mode.BusinessLinkRow
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The settings behind the row, and its sheet. */
data class OrderingSettingsUi(
    /** Null until they are read, and for whoever may not see them: no row then. */
    val settings: CommerceSettingsDto? = null,
    val open: Boolean = false,
    val saving: Boolean = false,
    val error: String? = null,
)

/** How the business takes orders, for the row in Hours & booking; the Orders queue reads its own. */
@HiltViewModel
class OrderingSettingsViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ORDERS_ID_KEY).orEmpty()
        private val _ui = MutableStateFlow(OrderingSettingsUi())
        val ui: StateFlow<OrderingSettingsUi> = _ui.asStateFlow()

        private var reading: Job? = null

        /** Every arrival: the Orders tab or another person may have changed them. An open sheet keeps what it shows. */
        fun read() {
            if (_ui.value.open || reading?.isActive == true) return
            reading = viewModelScope.launch { readNow() }
        }

        /** Reads them again first, so the sheet never saves over what changed meanwhile; offline it opens on the last read. */
        fun open() {
            if (_ui.value.open) return
            val before = reading
            reading =
                viewModelScope.launch {
                    before?.join()
                    readNow()
                    _ui.update { it.copy(open = true, error = null) }
                }
        }

        fun close() = _ui.update { it.copy(open = false, error = null) }

        fun save(changes: Map<String, Any?>) {
            if (_ui.value.saving || changes.isEmpty()) return
            _ui.update { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                when (val result = orders.updateSettings(businessId, changes)) {
                    is NetworkResult.Success -> _ui.update { it.copy(settings = result.data, saving = false, open = false) }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(saving = false, error = result.error.commerceProblem(SAVE_FAILED).message) }
                }
            }
        }

        private suspend fun readNow() {
            val read = orders.settings(businessId) as? NetworkResult.Success ?: return
            _ui.update { it.copy(settings = read.data) }
        }

        private companion object {
            const val SAVE_FAILED = "Couldn't save that. Try again."
        }
    }

/**
 * "Ordering settings" in Business Mode's Catalog · Hours & booking (nav simplification spec 3.2 tab 3): the sheet the
 * Orders screen's own button opens, which stays there too. The row shows once the settings are read, for whoever may
 * see them.
 */
@Composable
fun OrderingSettingsRow(viewModel: OrderingSettingsViewModel = hiltViewModel()) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.read()
        onPauseOrDispose { }
    }
    val settings = ui.settings ?: return
    BusinessLinkRow("Ordering settings", "Pickup, prep time, payment and tax", "businessTab.orderingSettings", onClick = viewModel::open)
    if (ui.open) {
        OrderSettingsSheet(saved = settings, saving = ui.saving, error = ui.error, onSave = viewModel::save, onDismiss = viewModel::close)
    }
}
