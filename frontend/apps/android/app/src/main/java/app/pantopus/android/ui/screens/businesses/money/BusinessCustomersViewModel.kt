@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCustomerCountsDto
import app.pantopus.android.data.api.models.businesses.BusinessCustomerDto
import app.pantopus.android.data.api.models.businesses.BusinessCustomerHistoryResponse
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.moneyMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Nav arg: the chip People you know opens on ("new" from the statement's "See the N new customers"). */
const val BUSINESS_CUSTOMERS_FILTER_KEY = "filter"

/** The list's chips, as the server filters them. */
enum class CustomerFilter(val key: String, val label: String) {
    All("all", "All"),
    New("new", "New"),
    Pantopus("pantopus", "From Pantopus"),
    Own("own", "Yours"),
    Repeat("repeat", "Repeat"),
    ;

    fun count(counts: BusinessCustomerCountsDto): Int =
        when (this) {
            All -> counts.all
            New -> counts.new
            Pantopus -> counts.pantopus
            Own -> counts.own
            Repeat -> counts.repeat
        }

    companion object {
        fun from(key: String?): CustomerFilter = entries.firstOrNull { it.key == key } ?: All
    }
}

sealed interface BusinessCustomersUiState {
    data object Loading : BusinessCustomersUiState

    data class Loaded(
        val customers: List<BusinessCustomerDto>,
        val counts: BusinessCustomerCountsDto,
        val hasMore: Boolean,
        val pageError: String? = null,
    ) : BusinessCustomersUiState

    data class Error(val message: String) : BusinessCustomersUiState
}

/** One person's dealings, in the history sheet. */
sealed interface CustomerHistoryState {
    data object Hidden : CustomerHistoryState

    data class Loading(val customer: BusinessCustomerDto) : CustomerHistoryState

    data class Loaded(val history: BusinessCustomerHistoryResponse) : CustomerHistoryState

    data class Error(val customer: BusinessCustomerDto, val message: String) : CustomerHistoryState
}

/**
 * People you know (board M3): the people who paid, booked or joined something with the business, as first names, how
 * they first found it and what they bought. Search, chips with the server's counts, a page at a time; a row opens the
 * person's history.
 */
@HiltViewModel
class BusinessCustomersViewModel
    @Inject
    constructor(
        private val money: BusinessMoneyRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(SEND_MONEY_BUSINESS_ID_KEY).orEmpty()

        private val _filter = MutableStateFlow(CustomerFilter.from(savedStateHandle.get<String>(BUSINESS_CUSTOMERS_FILTER_KEY)))
        val filter: StateFlow<CustomerFilter> = _filter.asStateFlow()

        private val _query = MutableStateFlow("")
        val query: StateFlow<String> = _query.asStateFlow()

        private val _state = MutableStateFlow<BusinessCustomersUiState>(BusinessCustomersUiState.Loading)
        val state: StateFlow<BusinessCustomersUiState> = _state.asStateFlow()

        private val _history = MutableStateFlow<CustomerHistoryState>(CustomerHistoryState.Hidden)
        val history: StateFlow<CustomerHistoryState> = _history.asStateFlow()

        private val _hub = MutableStateFlow<BusinessMoneyHubDto?>(null)
        val hub: StateFlow<BusinessMoneyHubDto?> = _hub.asStateFlow()

        private var listJob: Job? = null
        private var historyJob: Job? = null
        private var generation = 0
        private var nextCursor: String? = null
        private var loaded = false

        fun load() {
            if (loaded) return
            loaded = true
            reload(debounce = false)
            viewModelScope.launch { (money.hub(businessId) as? NetworkResult.Success)?.let { _hub.value = it.data } }
        }

        fun refresh() = reload(debounce = false)

        fun setFilter(next: CustomerFilter) {
            if (_filter.value == next) return
            _filter.value = next
            reload(debounce = false)
        }

        fun setQuery(text: String) {
            _query.value = text
            reload(debounce = true)
        }

        private fun reload(debounce: Boolean) {
            listJob?.cancel()
            val request = ++generation
            nextCursor = null
            if (_state.value !is BusinessCustomersUiState.Loaded || !debounce) _state.value = BusinessCustomersUiState.Loading
            listJob =
                viewModelScope.launch {
                    if (debounce) delay(SEARCH_DEBOUNCE_MS)
                    fetchPage(request, emptyList())
                }
        }

        fun loadMore() {
            val current = _state.value as? BusinessCustomersUiState.Loaded ?: return
            if (!current.hasMore || listJob?.isActive == true) return
            val request = generation
            listJob = viewModelScope.launch { fetchPage(request, current.customers) }
        }

        private suspend fun fetchPage(
            request: Int,
            before: List<BusinessCustomerDto>,
        ) {
            val result = money.customers(businessId, _query.value.trim(), _filter.value.key, nextCursor, PAGE_SIZE)
            if (request != generation) return
            when (result) {
                is NetworkResult.Success -> {
                    nextCursor = result.data.nextCursor
                    val rows = (before + result.data.customers).distinctBy { it.userId }
                    _state.value = BusinessCustomersUiState.Loaded(rows, result.data.counts, hasMore = result.data.nextCursor != null)
                }
                is NetworkResult.Failure -> {
                    val message = result.error.moneyMessage("Couldn't load the people you know.")
                    val current = _state.value as? BusinessCustomersUiState.Loaded
                    _state.value =
                        if (before.isEmpty() || current == null) {
                            BusinessCustomersUiState.Error(message)
                        } else {
                            current.copy(pageError = message)
                        }
                }
            }
        }

        fun openHistory(customer: BusinessCustomerDto) {
            historyJob?.cancel()
            _history.value = CustomerHistoryState.Loading(customer)
            historyJob =
                viewModelScope.launch {
                    _history.value =
                        when (val result = money.customerHistory(businessId, customer.userId)) {
                            is NetworkResult.Success -> CustomerHistoryState.Loaded(result.data)
                            is NetworkResult.Failure ->
                                CustomerHistoryState.Error(customer, result.error.moneyMessage("Couldn't load their history."))
                        }
                }
        }

        fun retryHistory() {
            val customer =
                when (val current = _history.value) {
                    is CustomerHistoryState.Error -> current.customer
                    is CustomerHistoryState.Loading -> current.customer
                    is CustomerHistoryState.Loaded -> current.history.customer
                    CustomerHistoryState.Hidden -> return
                }
            openHistory(customer)
        }

        fun closeHistory() {
            historyJob?.cancel()
            _history.value = CustomerHistoryState.Hidden
        }

        private companion object {
            const val PAGE_SIZE = 30
            const val SEARCH_DEBOUNCE_MS = 300L
        }
    }
