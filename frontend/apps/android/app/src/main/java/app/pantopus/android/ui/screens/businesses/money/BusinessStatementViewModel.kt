@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessStatementDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.moneyMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.YearMonth
import javax.inject.Inject

sealed interface BusinessStatementUiState {
    data object Loading : BusinessStatementUiState

    data class Loaded(val statement: BusinessStatementDto) : BusinessStatementUiState

    data class Error(val message: String) : BusinessStatementUiState
}

/** The month's spreadsheet, ready to hand to the share sheet. */
data class StatementCsv(val month: String, val text: String)

/**
 * The statement on a phone (board M2): one month, folded into cards, with ← → between months and the month's CSV to
 * share. Every figure is the server's (`GET /statement?month=`); the screen only lays them out.
 */
@HiltViewModel
class BusinessStatementViewModel
    @Inject
    constructor(
        private val money: BusinessMoneyRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(SEND_MONEY_BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<BusinessStatementUiState>(BusinessStatementUiState.Loading)
        val state: StateFlow<BusinessStatementUiState> = _state.asStateFlow()

        /** The month on screen; null until the server names the current one. */
        private val _month = MutableStateFlow<YearMonth?>(null)
        val month: StateFlow<YearMonth?> = _month.asStateFlow()

        private val _canSeeCustomers = MutableStateFlow(false)
        val canSeeCustomers: StateFlow<Boolean> = _canSeeCustomers.asStateFlow()

        private val _sharing = MutableStateFlow(false)
        val sharing: StateFlow<Boolean> = _sharing.asStateFlow()

        private val _csv = MutableSharedFlow<StatementCsv>(extraBufferCapacity = 1)
        val csv: SharedFlow<StatementCsv> = _csv.asSharedFlow()

        private val _message = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val message: SharedFlow<String> = _message.asSharedFlow()

        private var loadJob: Job? = null

        fun load() {
            if (_state.value is BusinessStatementUiState.Loaded) return
            fetch(_month.value)
            viewModelScope.launch {
                (money.hub(businessId) as? NetworkResult.Success)?.let { _canSeeCustomers.value = it.data.showsCustomers }
            }
        }

        fun retry() = fetch(_month.value)

        /** True when a later month exists (never past the current one). */
        fun canGoForward(): Boolean = _month.value?.let { it < YearMonth.now() } == true

        fun previousMonth() {
            val current = _month.value ?: return
            fetch(current.minusMonths(1))
        }

        fun nextMonth() {
            val current = _month.value ?: return
            if (!canGoForward()) return
            fetch(current.plusMonths(1))
        }

        private fun fetch(month: YearMonth?) {
            loadJob?.cancel()
            if (month != null) _month.value = month
            _state.value = BusinessStatementUiState.Loading
            loadJob =
                viewModelScope.launch {
                    _state.value =
                        when (val result = money.statement(businessId, month?.toString())) {
                            is NetworkResult.Success -> {
                                MoneyText.yearMonth(result.data.month)?.let { _month.value = it }
                                BusinessStatementUiState.Loaded(result.data)
                            }
                            is NetworkResult.Failure ->
                                BusinessStatementUiState.Error(result.error.moneyMessage("Couldn't load this month's statement."))
                        }
                }
        }

        /** Reads the month's CSV and hands it to the screen to share. */
        fun shareCsv() {
            val month = _month.value ?: return
            if (_sharing.value) return
            _sharing.value = true
            viewModelScope.launch {
                when (val result = money.statementCsv(businessId, month.toString())) {
                    is NetworkResult.Success -> _csv.emit(StatementCsv(month.toString(), result.data))
                    is NetworkResult.Failure -> _message.emit(result.error.moneyMessage("Couldn't get the spreadsheet. Please try again."))
                }
                _sharing.value = false
            }
        }
    }
