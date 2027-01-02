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
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.dispatch.DispatchInviteCardDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.BusinessWaitingRepository
import app.pantopus.android.data.businesses.LocalRequestsRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.waitsForAQuote
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.guidance.GuidanceRepository
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestAnswer
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestPages
import app.pantopus.android.ui.screens.businesses.localrequests.LocalRequestTaps
import app.pantopus.android.ui.screens.businesses.localrequests.answerFor
import app.pantopus.android.ui.screens.businesses.localrequests.section
import app.pantopus.android.ui.screens.dispatch.windowText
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
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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

/** The jobs from requests that are still to do (`GET /api/dispatch/jobs/mine?status=active`). */
private const val JOBS_ACTIVE = "active"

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
    ;

    /** What still asks for a quote stands over them. */
    val showsNew: Boolean get() = this == Pending || this == All
}

/**
 * Every quote the business sent, by where it stands. A quote opens in its conversation, where it is answered to. While
 * the server has "What do you need?" on for the person (Track A 2A), the business's private quote requests and the jobs
 * it got from them come first, each opening its request's page; with none, nothing of them shows.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class BusinessQuotesListViewModel
    @Inject
    constructor(
        private val quotes: BusinessQuotesRepository,
        private val chats: ChatRepository,
        private val dispatch: DispatchRepository,
        private val guidance: GuidanceRepository,
        private val waiting: BusinessWaitingRepository,
        private val localRequests: LocalRequestsRepository,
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

        private val _requests = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** A private quote request or a job from one, to open by its dispatch id (as this business). */
        val requests: SharedFlow<String> = _requests.asSharedFlow()

        private val _localPages = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** The local requests' own pages, by their route: one of them, or what the business chose. */
        val localPages: SharedFlow<String> = _localPages.asSharedFlow()

        private var local: LocalRequestAnswer = LocalRequestAnswer.None
        private var invites: List<DispatchInviteCardDto> = emptyList()
        private var jobs: List<DispatchDto> = emptyList()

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
            if (first) {
                coroutineScope {
                    launch { readRequests() }
                    launch { local = if (_filter.value.showsNew) localRequests.answerFor(businessId) else LocalRequestAnswer.None }
                }
            }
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

        /** The private requests and their jobs, when the server has them on; a failure keeps what was shown. */
        private suspend fun readRequests() {
            if (guidance.state.value?.dispatch != true) {
                invites = emptyList()
                jobs = emptyList()
                return
            }
            coroutineScope {
                val open = async { dispatch.invites(businessId) }
                val doing = async { dispatch.jobs(businessId, JOBS_ACTIVE) }
                when (val result = open.await()) {
                    is NetworkResult.Success -> {
                        invites = result.data.invites.orEmpty().filter { !it.dispatchId.isNullOrBlank() }
                        // The number on the Quotes tab and on the business's Home follows this list.
                        waiting.noteQuotes(businessId, invites.count { it.waitsForAQuote })
                    }
                    is NetworkResult.Failure -> if (result.error is NetworkError.NotFound) invites = emptyList()
                }
                when (val result = doing.await()) {
                    is NetworkResult.Success -> jobs = result.data.dispatches.orEmpty().filter { it.id.isNotBlank() }
                    is NetworkResult.Failure -> if (result.error is NetworkError.NotFound) jobs = emptyList()
                }
            }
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
            val invited = requestSections()
            val requestSections = listOfNotNull(localSection()) + invited
            _state.value =
                if (cards.isEmpty() && requestSections.isNotEmpty()) {
                    // With only the way to local requests over it, the page still says that there are no quotes.
                    val none = RowSection(id = "quotes", header = "Quotes", footer = "${_filter.value.empty}.", rows = emptyList())
                    ListOfRowsUiState.Loaded(sections = requestSections + listOfNotNull(none.takeIf { invited.isEmpty() }), hasMore = false)
                } else if (cards.isEmpty()) {
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.FileText,
                        headline = _filter.value.empty,
                        subcopy = "Send a quote from your conversation with a customer.",
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                    )
                } else {
                    ListOfRowsUiState.Loaded(
                        sections =
                            requestSections +
                                RowSection(
                                    id = "quotes",
                                    header = "Quotes".takeIf { requestSections.isNotEmpty() },
                                    rows = cards.map(::row),
                                ),
                        hasMore = cursor != null && moreError == null,
                        loadMoreError = moreError,
                        onRetryLoadMore = ::more,
                    )
                }
        }

        private fun localSection(): RowSection? =
            local.takeIf { _filter.value.showsNew }?.section(
                LocalRequestTaps(
                    onOpen = { _localPages.tryEmit(LocalRequestPages.request(businessId, it.id)) },
                    onSettings = { _localPages.tryEmit(LocalRequestPages.settings(businessId)) },
                    onRetry = ::refresh,
                ),
            )

        /** What a local request's page left to say; it is gone by then. */
        fun takeSaid(): ToastMessage? =
            localRequests.takeSaid(businessId)?.let { ToastMessage(it.words, if (it.good) ToastKind.Success else ToastKind.Neutral) }

        /** "Quote requests" on Pending and All, "Jobs from requests" on Pending, Accepted and All; none when empty. */
        private fun requestSections(): List<RowSection> {
            val filter = _filter.value
            val asks =
                invites.takeIf { filter.showsNew }.orEmpty().map(::inviteRow)
            val work =
                jobs.takeIf { filter != BusinessQuoteFilter.Done && filter != BusinessQuoteFilter.Expired }.orEmpty().map(::jobRow)
            return listOfNotNull(
                RowSection(id = "jobs", header = "Jobs from requests", rows = work).takeIf { work.isNotEmpty() },
                RowSection(id = "requests", header = "Quote requests", rows = asks).takeIf { asks.isNotEmpty() },
            )
        }

        /** A private request: the job and the area, never a name or a street. */
        private fun inviteRow(invite: DispatchInviteCardDto): RowModel {
            val quoted = invite.status == "quoted"
            return RowModel(
                id = "invite-${invite.id ?: invite.dispatchId}",
                title = invite.categoryLabel?.takeIf { it.isNotBlank() } ?: "Quote request",
                subtitle = listOfNotNull(invite.areaLabel, invite.distanceText).filter { it.isNotBlank() }.joinToString(" · "),
                body = invite.summary?.takeIf { it.isNotBlank() },
                template = RowTemplate.FileChevron,
                leading =
                    RowLeading.TypeIcon(
                        icon = PantopusIcon.Briefcase,
                        background = PantopusColors.businessBg,
                        foreground = PantopusColors.business,
                    ),
                trailing =
                    RowTrailing.AmountWithChip(
                        amount = invite.quoteText.orEmpty().takeIf { quoted }.orEmpty(),
                        chipText = if (quoted) "Quoted" else "New",
                        chipVariant = if (quoted) StatusChipVariant.Neutral else StatusChipVariant.Warning,
                    ),
                onTap = { invite.dispatchId?.let { id -> _requests.tryEmit(id) } },
            )
        }

        /** A job this business got from a request: the customer and when, with the server's line. */
        private fun jobRow(job: DispatchDto): RowModel =
            RowModel(
                id = "job-${job.id}",
                title = job.scope?.categoryLabel?.takeIf { it.isNotBlank() } ?: "Job",
                subtitle =
                    listOfNotNull(job.customer?.name, windowText(job.scheduledWindow)).filter { it.isNotBlank() }.joinToString(" · "),
                body = job.statusText?.takeIf { it.isNotBlank() },
                template = RowTemplate.FileChevron,
                leading =
                    RowLeading.TypeIcon(
                        icon = PantopusIcon.Wrench,
                        background = PantopusColors.businessBg,
                        foreground = PantopusColors.business,
                    ),
                trailing =
                    RowTrailing.AmountWithChip(
                        amount = job.priceText.orEmpty(),
                        chipText = "Job",
                        chipVariant = StatusChipVariant.Success,
                    ),
                onTap = { _requests.tryEmit(job.id) },
            )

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
    /** A private quote request or a job from one (Track A 2A), by its dispatch id, as this business. */
    onOpenRequest: (dispatchId: String) -> Unit = {},
    /** A page of the business's local requests, by its route. */
    onOpenLocal: (route: String) -> Unit = {},
    viewModel: BusinessQuotesListViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val filter by viewModel.filter.collectAsStateWithLifecycle()
    var notice by remember { mutableStateOf<ToastMessage?>(null) }
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        viewModel.takeSaid()?.let { notice = it }
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.rooms.collect { (room, name) -> onOpenRoom(room, name) } }
    LaunchedEffect(Unit) { viewModel.notices.collect { notice = ToastMessage(text = it, kind = ToastKind.Error) } }
    LaunchedEffect(Unit) { viewModel.requests.collect(onOpenRequest) }
    LaunchedEffect(Unit) { viewModel.localPages.collect(onOpenLocal) }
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
                message = it,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s8),
            )
        }
    }
}
