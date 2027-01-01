@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCustomerCountsDto
import app.pantopus.android.data.api.models.businesses.BusinessCustomerDto
import app.pantopus.android.data.api.models.businesses.BusinessCustomerHistoryResponse
import app.pantopus.android.data.api.models.businesses.BusinessCustomerMetaRequest
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.withFirstPage
import app.pantopus.android.data.chats.ChatRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Nav arg: the chip People you know opens on ("new" from the statement's "See the N new customers"). */
const val BUSINESS_CUSTOMERS_FILTER_KEY = "filter"

/** The list's chips, as the server filters them (Wave F §5.3 order and words). */
enum class CustomerFilter(val key: String, val label: String) {
    All("all", "All"),
    Repeat("repeat", "Repeat"),
    New("new", "New this month"),
    Pantopus("pantopus", "From Pantopus"),
    Own("own", "Your own"),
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
        /** Wave F: the business's own tags, for the quick chips; empty until it has used some. */
        val tagsUsed: List<String> = emptyList(),
    ) : BusinessCustomersUiState

    data class Error(val message: String) : BusinessCustomersUiState
}

/** Wave F: saving a person's tags and private note. */
sealed interface CustomerMetaSave {
    data object Idle : CustomerMetaSave

    data object Saving : CustomerMetaSave

    data class Failed(val message: String) : CustomerMetaSave
}

/** Wave F: the tags and note rules (§4.2), checked here so a save the server would refuse isn't sent. */
object CustomerMetaRules {
    const val MAX_TAGS = 5
    const val MAX_TAG_LENGTH = 24
    const val MAX_NOTE_LENGTH = 500
    val PRESETS = listOf("Regular", "VIP", "Morning", "Weekend", "Commercial", "Follow up")

    /** The server's rule (`customers.checkedMeta`): letters and digits in any script, spaces and hyphens. */
    private val TAG = Regex("""^[\p{L}\p{N}][\p{L}\p{N} \-]*$""")

    /** The tag as it is saved (trimmed, inner spaces single), or null when it isn't one. */
    fun clean(tag: String): String? {
        val text = tag.trim().replace(Regex("""\s+"""), " ")
        return text.takeIf { it.length in 1..MAX_TAG_LENGTH && TAG.matches(it) }
    }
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
        /** Wave F "Message"; null in tests that don't open chats. */
        private val chatRepository: ChatRepository? = null,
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

        /** Wave F: the quick tag chip that narrows the list; null shows everyone the other filters allow. */
        private val _tag = MutableStateFlow<String?>(null)
        val tag: StateFlow<String?> = _tag.asStateFlow()

        /** Wave F: whether the server says this person may edit tags and notes; null when it doesn't say. */
        private val _serverCanEditMeta = MutableStateFlow<Boolean?>(null)
        val serverCanEditMeta: StateFlow<Boolean?> = _serverCanEditMeta.asStateFlow()

        private val _metaSave = MutableStateFlow<CustomerMetaSave>(CustomerMetaSave.Idle)
        val metaSave: StateFlow<CustomerMetaSave> = _metaSave.asStateFlow()

        /** Wave F: a chat with a customer, opened as the business ("Message"): its room id and their first name. */
        private val _chats = MutableSharedFlow<Pair<String, String>>(extraBufferCapacity = 1)
        val chats: SharedFlow<Pair<String, String>> = _chats.asSharedFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private var metaJob: Job? = null
        private var chatJob: Job? = null

        private var listJob: Job? = null
        private var historyJob: Job? = null
        private var generation = 0
        private var nextCursor: String? = null
        private var loaded = false

        /** On every arrival: the list as it was left, read again behind it. */
        fun load() {
            if (loaded) return readAgain()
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

        /** Wave F: a tag chip; tapping the chosen one again clears it. */
        fun setTag(next: String?) {
            _tag.value = next.takeIf { it != _tag.value }
            reload(debounce = false)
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

        /** The first page again, for the counts and whoever is new; the pages after it stay as they were read. */
        private fun readAgain() {
            if (_state.value is BusinessCustomersUiState.Error) return refresh()
            if (listJob?.isActive == true) return
            val request = generation
            listJob =
                viewModelScope.launch {
                    val result = money.customers(businessId, _query.value.trim(), _filter.value.key, null, PAGE_SIZE, tag = _tag.value)
                    val fresh = (result as? NetworkResult.Success)?.data
                    val list = _state.value as? BusinessCustomersUiState.Loaded
                    if (request != generation || fresh == null || list == null) return@launch
                    val all = list.customers.withFirstPage(fresh.customers, PAGE_SIZE) { it.userId }
                    val onlyFirst = all.size == fresh.customers.size
                    if (onlyFirst) nextCursor = fresh.nextCursor
                    _state.value =
                        list.copy(
                            customers = all,
                            counts = fresh.counts,
                            hasMore = if (onlyFirst) fresh.nextCursor != null else list.hasMore,
                            tagsUsed = fresh.tagsUsed?.filter { it.isNotBlank() } ?: list.tagsUsed,
                        )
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
            val result = money.customers(businessId, _query.value.trim(), _filter.value.key, nextCursor, PAGE_SIZE, tag = _tag.value)
            if (request != generation) return
            when (result) {
                is NetworkResult.Success -> {
                    nextCursor = result.data.nextCursor
                    val rows = (before + result.data.customers).distinctBy { it.userId }
                    result.data.canEditNotes?.let { _serverCanEditMeta.value = it }
                    val previousTags = (_state.value as? BusinessCustomersUiState.Loaded)?.tagsUsed.orEmpty()
                    _state.value =
                        BusinessCustomersUiState.Loaded(
                            rows,
                            result.data.counts,
                            hasMore = result.data.nextCursor != null,
                            tagsUsed = result.data.tagsUsed?.filter { it.isNotBlank() } ?: previousTags,
                        )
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
            metaJob?.cancel()
            _metaSave.value = CustomerMetaSave.Idle
            _history.value = CustomerHistoryState.Hidden
        }

        /**
         * Wave F: save this person's tags and private note (`PATCH …/meta`). Sends only what changed; an empty note
         * clears it. On success the sheet and the list row show the saved values; a person who hid or was blocked
         * meanwhile (404) leaves the list.
         */
        fun saveMeta(
            customer: BusinessCustomerDto,
            tags: List<String>,
            note: String,
        ) {
            if (_metaSave.value == CustomerMetaSave.Saving) return
            val cleanTags = tags.mapNotNull(CustomerMetaRules::clean).distinctBy { it.lowercase() }.take(CustomerMetaRules.MAX_TAGS)
            val cleanNote = note.trim().take(CustomerMetaRules.MAX_NOTE_LENGTH)
            val tagsChanged = cleanTags != customer.tags.orEmpty()
            val noteChanged = cleanNote != customer.privateNote.orEmpty()
            if (!tagsChanged && !noteChanged) return
            _metaSave.value = CustomerMetaSave.Saving
            metaJob =
                viewModelScope.launch {
                    val request =
                        BusinessCustomerMetaRequest(
                            tags = cleanTags.takeIf { tagsChanged },
                            privateNote = cleanNote.takeIf { noteChanged },
                        )
                    when (val result = money.updateCustomerMeta(businessId, customer.userId, request)) {
                        is NetworkResult.Success -> {
                            val saved =
                                result.data.customer?.takeIf { it.userId == customer.userId }
                                    ?: customer.copy(
                                        tags = result.data.tags ?: cleanTags,
                                        privateNote = result.data.privateNote ?: cleanNote.ifEmpty { null },
                                        noteUpdatedAt = result.data.noteUpdatedAt ?: customer.noteUpdatedAt,
                                    )
                            _metaSave.value = CustomerMetaSave.Idle
                            replaceCustomer(saved)
                            _notices.tryEmit("Saved for your team.")
                            // The tag chips and their counts follow the saved tags.
                            if (tagsChanged) refreshQuietly()
                        }
                        is NetworkResult.Failure ->
                            if (result.error is NetworkError.NotFound) {
                                _metaSave.value = CustomerMetaSave.Idle
                                closeHistory()
                                _notices.tryEmit("This person is no longer in your list.")
                                refresh()
                            } else {
                                _metaSave.value = CustomerMetaSave.Failed(result.error.moneyMessage("Couldn't save. Please try again."))
                            }
                    }
                }
        }

        /** Wave F "Message": find or open the chat with this person, written as the business. */
        fun message(customer: BusinessCustomerDto) {
            if (chatJob?.isActive == true) return
            val chat = chatRepository ?: return
            chatJob =
                viewModelScope.launch {
                    when (val result = chat.createDirectChat(customer.userId, asBusinessUserId = businessId)) {
                        is NetworkResult.Success -> _chats.tryEmit(result.data.roomId to (customer.firstName ?: "Customer"))
                        is NetworkResult.Failure -> _notices.tryEmit(result.error.moneyMessage("Couldn't open the chat. Please try again."))
                    }
                }
        }

        /** The business this screen is for (the quote sheet sends as it). */
        val business: String get() = businessId

        private fun replaceCustomer(saved: BusinessCustomerDto) {
            (_history.value as? CustomerHistoryState.Loaded)?.let { loaded ->
                if (loaded.history.customer.userId == saved.userId) {
                    _history.value = CustomerHistoryState.Loaded(loaded.history.copy(customer = saved))
                }
            }
            (_state.value as? BusinessCustomersUiState.Loaded)?.let { list ->
                _state.value = list.copy(customers = list.customers.map { if (it.userId == saved.userId) saved else it })
            }
        }

        /**
         * The tag chips and the counts read again after a save (the server counts them over everyone, whatever the
         * filter). The rows on screen and the place in the list stay; only someone who no longer carries the chosen
         * tag leaves.
         */
        private fun refreshQuietly() {
            val request = generation
            viewModelScope.launch {
                val result = money.customers(businessId, null, CustomerFilter.All.key, null, 1)
                if (request != generation) return@launch
                val fresh = (result as? NetworkResult.Success)?.data ?: return@launch
                val list = _state.value as? BusinessCustomersUiState.Loaded ?: return@launch
                val tag = _tag.value
                val rows =
                    if (tag == null) {
                        list.customers
                    } else {
                        list.customers.filter { row -> row.tags.orEmpty().any { it.equals(tag, ignoreCase = true) } }
                    }
                _state.value =
                    list.copy(
                        customers = rows,
                        counts = fresh.counts,
                        tagsUsed = fresh.tagsUsed?.filter { it.isNotBlank() } ?: list.tagsUsed,
                    )
            }
        }

        private companion object {
            const val PAGE_SIZE = 30
            const val SEARCH_DEBOUNCE_MS = 300L
        }
    }
