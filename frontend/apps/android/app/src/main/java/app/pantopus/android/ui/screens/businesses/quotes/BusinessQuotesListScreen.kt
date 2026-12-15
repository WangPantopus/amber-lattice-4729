@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.quotes

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.shared.list_of_rows.ChipStripConfig
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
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

private const val QUOTES_BUSINESS_ID_KEY = "businessId"
private const val NOTICE_MS = 3_000L

/** Where a business's quotes stand, in its own words; [status] is the server's, null for all of them. */
enum class BusinessQuoteFilter(
    val label: String,
    val status: String?,
    val empty: String,
) {
    Pending("Pending", "sent", "No quotes are waiting for an answer"),
    Accepted("Accepted", "accepted", "No accepted quotes to finish"),
    Done("Done", "done", "No finished quotes yet"),
    Expired("Expired", "expired", "No expired quotes"),
    All("All", null, "No quotes yet"),
}

/** Every quote the business sent, by where it stands. A quote opens in its conversation, where it is answered to. */
@HiltViewModel
class BusinessQuotesListViewModel
    @Inject
    constructor(
        private val quotes: BusinessQuotesRepository,
        private val chats: ChatRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle[QUOTES_BUSINESS_ID_KEY] ?: ""

        private val _filter = MutableStateFlow(BusinessQuoteFilter.Pending)
        val filter: StateFlow<BusinessQuoteFilter> = _filter.asStateFlow()

        private val _state = MutableStateFlow<ListOfRowsUiState>(ListOfRowsUiState.Loading)
        val state: StateFlow<ListOfRowsUiState> = _state.asStateFlow()

        private val _rooms = MutableSharedFlow<Pair<String, String>>(extraBufferCapacity = 1)

        /** A customer's conversation to open as the business: its room and their name. */
        val rooms: SharedFlow<Pair<String, String>> = _rooms.asSharedFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private var cards: List<BusinessQuoteCardDto> = emptyList()
        private var cursor: String? = null
        private var job: Job? = null
        private var chatJob: Job? = null

        fun select(filter: BusinessQuoteFilter) {
            if (filter == _filter.value) return
            _filter.value = filter
            cards = emptyList()
            _state.value = ListOfRowsUiState.Loading
            refresh()
        }

        /** Every arrival: a quote moves while nobody is looking (an accept, a deposit, its last day). What is shown stays meanwhile. */
        fun refresh() {
            job?.cancel()
            job = viewModelScope.launch { read(first = true) }
        }

        fun more() {
            if (job?.isActive == true || cursor == null) return
            job = viewModelScope.launch { read(first = false) }
        }

        /** The next page; or, from the [first], as many as are shown, so coming back to a long list keeps its place. */
        private suspend fun read(first: Boolean) {
            val wanted = if (first) cards.size else cards.size + 1
            var found = if (first) emptyList() else cards
            var next = cursor.takeUnless { first }
            do {
                when (val result = quotes.list(businessId, _filter.value.status, next)) {
                    is NetworkResult.Success -> {
                        found = (found + result.data.quotes).distinctBy { it.id }
                        next = result.data.nextCursor
                    }
                    is NetworkResult.Failure -> return failed(result.error, first)
                }
            } while (next != null && found.size < wanted)
            cards = found
            cursor = next
            show(null)
        }

        private fun failed(
            error: NetworkError,
            first: Boolean,
        ) {
            if (cards.isEmpty()) {
                _state.value =
                    ListOfRowsUiState.Error(
                        if (error is NetworkError.Forbidden) {
                            "You don't have permission to see this business's quotes."
                        } else {
                            "Couldn't load the quotes. Check your connection and try again."
                        },
                    )
            } else if (!first) {
                show("Couldn't load more.")
            }
        }

        private fun show(moreError: String?) {
            _state.value =
                if (cards.isEmpty()) {
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.FileText,
                        headline = _filter.value.empty,
                        subcopy = "Send a quote from your conversation with a customer.",
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                    )
                } else {
                    ListOfRowsUiState.Loaded(
                        sections = listOf(RowSection(id = "quotes", rows = cards.map(::row))),
                        hasMore = cursor != null && moreError == null,
                        loadMoreError = moreError,
                        onRetryLoadMore = ::more,
                    )
                }
        }

        private fun row(card: BusinessQuoteCardDto): RowModel {
            val customer = card.customer?.name?.takeIf { it.isNotBlank() } ?: "Your customer"
            return RowModel(
                id = card.id,
                title = customer,
                subtitle =
                    listOfNotNull(
                        card.title,
                        card.linesText.takeIf { it != card.title },
                    ).filter { it.isNotBlank() }.joinToString(" · "),
                body =
                    listOfNotNull(
                        card.whenText,
                        card.detailText,
                        card.visitText,
                    ).filter { it.isNotBlank() }.joinToString(" · ").ifEmpty { null },
                template = RowTemplate.FileChevron,
                leading =
                    RowLeading.TypeIcon(
                        icon = PantopusIcon.FileText,
                        background = PantopusColors.businessBg,
                        foreground = PantopusColors.business,
                    ),
                trailing =
                    RowTrailing.AmountWithChip(
                        amount = card.totalText.orEmpty(),
                        chipText = card.label ?: card.state.orEmpty().replaceFirstChar { it.uppercase() },
                        chipVariant =
                            when (card.state) {
                                "accepted", "done" -> StatusChipVariant.Success
                                "sent" -> StatusChipVariant.Warning
                                else -> StatusChipVariant.Neutral
                            },
                    ),
                onTap = { open(card) },
            )
        }

        /** The customer's conversation, written as the business: the quote's card and everything it can do are there. */
        private fun open(card: BusinessQuoteCardDto) {
            val customer = card.customer?.id ?: return
            if (chatJob?.isActive == true) return
            chatJob =
                viewModelScope.launch {
                    when (val result = chats.createDirectChat(customer, asBusinessUserId = businessId)) {
                        is NetworkResult.Success -> _rooms.emit(result.data.roomId to (card.customer.name ?: "Customer"))
                        is NetworkResult.Failure -> _notices.emit(result.error.moneyMessage("Couldn't open the conversation. Try again."))
                    }
                }
        }
    }

/** The owner's quotes, from the side menu's Quotes row. */
@Composable
fun BusinessQuotesListScreen(
    onBack: () -> Unit,
    onOpenRoom: (roomId: String, name: String) -> Unit,
    viewModel: BusinessQuotesListViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val filter by viewModel.filter.collectAsStateWithLifecycle()
    var notice by remember { mutableStateOf<String?>(null) }
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.rooms.collect { (room, name) -> onOpenRoom(room, name) } }
    LaunchedEffect(Unit) { viewModel.notices.collect { notice = it } }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(NOTICE_MS)
            notice = null
        }
    }
    Box(modifier = Modifier.fillMaxSize().testTag("businessQuotes")) {
        ListOfRowsScreen(
            title = "Quotes",
            state = state,
            onRefresh = viewModel::refresh,
            onEndReached = viewModel::more,
            onBack = onBack,
            chipStrip =
                ChipStripConfig(
                    chips = BusinessQuoteFilter.entries.map { ChipStripConfig.Chip(it.name, it.label) },
                    selectedId = filter.name,
                    onSelect = { viewModel.select(BusinessQuoteFilter.valueOf(it)) },
                ),
        )
        notice?.let {
            Toast(
                message = ToastMessage(text = it, kind = ToastKind.Error),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s8),
            )
        }
    }
}
