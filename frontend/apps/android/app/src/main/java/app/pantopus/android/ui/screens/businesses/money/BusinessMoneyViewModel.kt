@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPaymentDto
import app.pantopus.android.data.api.models.businesses.StatementTotalsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessFinanceRepository
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A section the hub could not read: the rest still shows, with a way to try again. */
data class MoneySectionError(val message: String)

/** Everything the Money hub draws, each piece from the server. */
data class BusinessMoneyContent(
    val hub: BusinessMoneyHubDto,
    /** This month's figures (Paid out, On its way, Tips) when the statement switch is on. */
    val month: String? = null,
    val totals: StatementTotalsDto? = null,
    val totalsError: MoneySectionError? = null,
    /** The last few captured payments, to open and refund. */
    val payments: List<BusinessPaymentDto> = emptyList(),
    val paymentsError: MoneySectionError? = null,
    /** The newest invoices, pay-links and counter payments. */
    val invoices: List<BusinessInvoiceDto> = emptyList(),
    val invoicesTotal: Int = 0,
    val invoicesError: MoneySectionError? = null,
)

sealed interface BusinessMoneyUiState {
    data object Loading : BusinessMoneyUiState

    data class Loaded(val content: BusinessMoneyContent) : BusinessMoneyUiState

    data class Error(val message: String) : BusinessMoneyUiState
}

/**
 * The Money hub (Wave A): one place for a business's money. `GET /money` decides what shows; the Overview reads this
 * month's statement totals, Recent payments the payments list, Invoices & links the invoice list (every way in). The
 * hub never adds anything up itself.
 */
@HiltViewModel
class BusinessMoneyViewModel
    @Inject
    constructor(
        private val money: BusinessMoneyRepository,
        private val finance: BusinessFinanceRepository,
        networkMonitor: NetworkMonitor,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(SEND_MONEY_BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<BusinessMoneyUiState>(BusinessMoneyUiState.Loading)
        val state: StateFlow<BusinessMoneyUiState> = _state.asStateFlow()

        val isOnline: StateFlow<Boolean> = networkMonitor.isOnline

        private var loadJob: Job? = null

        fun load() {
            if (_state.value is BusinessMoneyUiState.Loaded) {
                refresh(showLoading = false)
                return
            }
            refresh(showLoading = true)
        }

        fun refresh(showLoading: Boolean = false) {
            loadJob?.cancel()
            if (showLoading || _state.value !is BusinessMoneyUiState.Loaded) _state.value = BusinessMoneyUiState.Loading
            loadJob = viewModelScope.launch { fetch() }
        }

        private suspend fun fetch() =
            coroutineScope {
                val hub =
                    when (val result = money.hub(businessId)) {
                        is NetworkResult.Success -> result.data
                        is NetworkResult.Failure -> {
                            val refused = result.error is NetworkError.Forbidden || result.error == NetworkError.NotFound
                            if (refused) BusinessPaymentWanted.clear()
                            _state.value = BusinessMoneyUiState.Error(result.error.moneyMessage("Couldn't load this business's money."))
                            return@coroutineScope
                        }
                    }
                if (!hub.canView) {
                    BusinessPaymentWanted.clear()
                    _state.value = BusinessMoneyUiState.Error("You don't have permission to see this business's money.")
                    return@coroutineScope
                }
                val statementRead = async { if (hub.showsStatement) money.statement(businessId, null) else null }
                val paymentsRead = async { if (hub.showsPayments) money.payments(businessId, limit = RECENT_PAYMENTS) else null }
                val invoicesRead = async { finance.invoices(businessId, page = 1, pageSize = RECENT_INVOICES, status = null) }

                var content = BusinessMoneyContent(hub = hub)
                content =
                    when (val statement = statementRead.await()) {
                        null -> content
                        is NetworkResult.Success -> content.copy(month = statement.data.month, totals = statement.data.totals)
                        is NetworkResult.Failure ->
                            content.copy(
                                totalsError = MoneySectionError(statement.error.moneyMessage("Couldn't load this month's figures.")),
                            )
                    }
                content =
                    when (val payments = paymentsRead.await()) {
                        null -> content
                        is NetworkResult.Success -> content.copy(payments = payments.data.payments)
                        is NetworkResult.Failure ->
                            content.copy(paymentsError = MoneySectionError(payments.error.moneyMessage("Couldn't load recent payments.")))
                    }
                content =
                    when (val invoices = invoicesRead.await()) {
                        is NetworkResult.Success ->
                            content.copy(
                                invoices = invoices.data.invoices,
                                invoicesTotal = invoices.data.pagination?.total ?: invoices.data.invoices.size,
                            )
                        is NetworkResult.Failure ->
                            content.copy(invoicesError = MoneySectionError(invoices.error.moneyMessage("Couldn't load invoices.")))
                    }
                _state.value = BusinessMoneyUiState.Loaded(content)
            }

        private companion object {
            const val RECENT_PAYMENTS = 5
            const val RECENT_INVOICES = 8
        }
    }
