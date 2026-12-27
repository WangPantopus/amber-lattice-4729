@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "LongMethod")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.businesses.REFUND_CAME_BACK
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.transactions.TransactionDto
import app.pantopus.android.data.api.models.transactions.TransactionReceiptDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.scheduling.SchedulingRepository
import app.pantopus.android.data.transactions.TransactionsRepository
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.RefundNote
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.dispatch.HelpingBlock
import app.pantopus.android.ui.screens.dispatch.YourRequestsBlock
import app.pantopus.android.ui.screens.dispatch.YourRequestsViewModel
import app.pantopus.android.ui.screens.pay.ReceiptShareHost
import app.pantopus.android.ui.screens.pay.ReceiptShareViewModel
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A view of the list, by the server's own filter. The names and words are the iPhone's too. */
enum class OrdersTab(
    val label: String,
    val filter: String,
    val emptyTitle: String,
    val emptyText: String? = null,
) {
    All("All", "all", "Nothing here yet", "What you book, buy or get quoted from a business shows up here."),
    ToDo("To do", "action_needed", "Nothing waits for you"),
    Upcoming("Upcoming", "upcoming", "Nothing coming up"),
    Past("Past", "past", "Nothing here yet"),
    Receipts("Receipts", "receipts", "No receipts yet"),
}

data class OrdersUi(
    val tab: OrdersTab = OrdersTab.All,
    val items: List<TransactionDto> = emptyList(),
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val hasMore: Boolean = false,
    val failed: Boolean = false,
    /** How many wait for the person, on the To do chip. */
    val toDo: Int = 0,
)

/** Everything the person has with businesses, in one place: orders, bookings, quotes, packages and their receipts. */
@HiltViewModel
class MyOrdersViewModel
    @Inject
    constructor(
        private val transactions: TransactionsRepository,
        private val scheduling: SchedulingRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(OrdersUi())
        val ui: StateFlow<OrdersUi> = _ui.asStateFlow()

        private val _bookings = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** A booking's own page to open, by its manage token. */
        val bookings: SharedFlow<String> = _bookings.asSharedFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private var cursor: String? = null
        private var job: Job? = null
        private var openJob: Job? = null

        fun select(tab: OrdersTab) {
            if (tab == _ui.value.tab) return
            _ui.update { it.copy(tab = tab, items = emptyList(), loading = true, failed = false, hasMore = false) }
            refresh()
        }

        /** Every arrival, and a pull: what is shown stays until the answer is in. */
        fun refresh(pulled: Boolean = false) {
            job?.cancel()
            if (pulled) _ui.update { it.copy(refreshing = true) }
            job = viewModelScope.launch { read(first = true) }
        }

        fun more() {
            if (job?.isActive == true || cursor == null) return
            job = viewModelScope.launch { read(first = false) }
        }

        /** The next page; or, from the [first], as many as are shown, so coming back to a long list keeps its place. */
        private suspend fun read(first: Boolean) {
            val before = _ui.value
            val wanted = if (first) before.items.size else before.items.size + 1
            var items = if (first) emptyList() else before.items
            var next = cursor.takeUnless { first }
            var toDo = before.toDo
            do {
                when (val result = transactions.page(before.tab.filter, kind = shownKinds(), cursor = next)) {
                    is NetworkResult.Success -> {
                        items = (items + result.data.items).distinctBy { it.key }
                        next = result.data.nextCursor
                        toDo = result.data.actionNeededCount ?: toDo
                    }
                    is NetworkResult.Failure -> return _ui.update { it.copy(loading = false, refreshing = false, failed = true) }
                }
            } while (next != null && items.size < wanted)
            cursor = next
            _ui.update {
                it.copy(items = items, loading = false, refreshing = false, failed = false, hasMore = next != null, toDo = toDo)
            }
        }

        /** A booking opens on its own page, with the link the server makes for this person. */
        fun openBooking(bookingId: String) {
            if (openJob?.isActive == true) return
            openJob =
                viewModelScope.launch {
                    when (val result = scheduling.openMyBooking(bookingId)) {
                        is NetworkResult.Success -> _bookings.emit(result.data)
                        is NetworkResult.Failure -> _notices.emit(result.error.moneyMessage("Couldn't open this booking. Try again."))
                    }
                }
        }
    }

/**
 * The kinds listed here, as the server takes them; null for every one. Bookings and session packages are left out while
 * booking isn't in this build: their screens aren't either.
 */
private fun shownKinds(): String? = if (LaunchFeatures.publicScheduling) null else "invoice,quote,plan"

/** The side menu's "Orders & receipts". */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList")
fun MyOrdersScreen(
    onBack: () -> Unit,
    /** Opens one of the server's own links (`/app/invoice/…`, `/app/chat/…`, `/plans/…`). */
    onOpenLink: (String) -> Unit,
    onOpenBooking: (manageToken: String) -> Unit,
    /** A "What do you need?" request's page (Track A 2A); null leaves "Your requests" out. */
    onOpenDispatch: ((String) -> Unit)? = null,
    /** 2C: an item's own page. */
    onOpenItem: ((String) -> Unit)? = null,
    /** Inside "Orders, bookings & rewards" (nav simplification): no top bar of its own; the hub draws it. */
    embedded: Boolean = false,
    /** One view of the list only, with no chips (the hub's Active and Receipts segments); null: every chip. */
    fixedTab: OrdersTab? = null,
    /** Drawn first in the list, above "Your requests" (the hub's Active segment: pickup orders). */
    extraTop: (@Composable () -> Unit)? = null,
    /** Drawn over the list's own rows while it has any (the hub's Active segment: "Waiting for you"). */
    listTitle: (@Composable () -> Unit)? = null,
    /** Drawn in place of the empty list's words (the hub's warm first card); null keeps them. */
    empty: (@Composable () -> Unit)? = null,
    /** Drawn last in the list (the hub's Active: what is coming up; its Receipts: "Claim a guest receipt"). */
    footer: (@Composable () -> Unit)? = null,
    viewModel: MyOrdersViewModel = hiltViewModel(),
    review: BusinessReviewViewModel = hiltViewModel(),
    receipts: ReceiptShareViewModel = hiltViewModel(),
) {
    val requests: YourRequestsViewModel = hiltViewModel()
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val openRequests by requests.requests.collectAsStateWithLifecycle()
    val finishedRequests by requests.finished.collectAsStateWithLifecycle()
    val sharing by receipts.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    // The hub's Active and Receipts segments show one view of the list.
    LaunchedEffect(fixedTab) { fixedTab?.let(viewModel::select) }
    LaunchedEffect(ui.tab) { requests.refreshFinished(ui.tab == OrdersTab.Past) }
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        requests.refresh()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.bookings.collect(onOpenBooking) }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.error(it) } }
    LaunchedEffect(Unit) { review.notices.collect { toast.success(it) } }
    LaunchedEffect(Unit) { review.posted.collect { viewModel.refresh() } }
    LaunchedEffect(sharing.error) {
        sharing.error?.let {
            toast.error(it)
            receipts.errorShown()
        }
    }
    ReceiptShareHost(receipts)
    // The hub's Active lists each thing once: a request's quotes are compared on its page, from its row above.
    val onRequests = if (fixedTab == OrdersTab.ToDo) openRequests.ownQuotes() else emptySet()
    val open: (TransactionDto) -> Unit = { item ->
        if (item.kind == "booking") viewModel.openBooking(item.id) else item.deepLink?.let(onOpenLink)
    }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("customerHub")) {
        Column(modifier = Modifier.fillMaxSize()) {
            if (!embedded) ContentDetailTopBar(title = "Orders & receipts", onBack = onBack)
            if (fixedTab == null) TabChips(ui, onSelect = viewModel::select)
            PullToRefreshBox(
                isRefreshing = ui.refreshing,
                onRefresh = {
                    viewModel.refresh(pulled = true)
                    requests.refresh()
                    requests.refreshFinished(ui.tab == OrdersTab.Past)
                },
                modifier = Modifier.fillMaxSize(),
            ) {
                OrdersList(
                    ui = ui,
                    onRequests = onRequests,
                    extraTop = extraTop,
                    listTitle = listTitle,
                    empty = empty ?: finishedRequests.noEmptyWords(ui.tab),
                    footer = footer,
                    top =
                        onOpenDispatch?.takeIf { ui.tab in WITH_REQUESTS }?.let { open ->
                            { RequestsOnTop(ui.tab, requests, onOpen = open, onOpenItem = onOpenItem ?: open) }
                        },
                    sharing = sharing.fetching,
                    onOpen = open,
                    onReview = { item ->
                        val businessId = item.business?.id
                        val about = item.review
                        if (businessId != null && about != null) review.open(businessId, about)
                    },
                    onShare = receipts::share,
                    onMore = viewModel::more,
                    onRetry = viewModel::refresh,
                )
            }
        }
        ToastHost(controller = toast)
    }
    BusinessReviewSheetHost(review)
}

private val WITH_REQUESTS = setOf(OrdersTab.All, OrdersTab.ToDo, OrdersTab.Past)

/** Finished requests alone are something: no "nothing here yet" under them. */
private fun List<DispatchDto>.noEmptyWords(tab: OrdersTab): (@Composable () -> Unit)? =
    if (tab == OrdersTab.Past && isNotEmpty()) ({}) else null

/** The person's requests over the list: the finished ones under Past, else the open ones, what they help with and their items. */
@Composable
private fun RequestsOnTop(
    tab: OrdersTab,
    requests: YourRequestsViewModel,
    onOpen: (String) -> Unit,
    onOpenItem: (String) -> Unit,
) {
    val open by requests.requests.collectAsStateWithLifecycle()
    val finished by requests.finished.collectAsStateWithLifecycle()
    val helping by requests.helping.collectAsStateWithLifecycle()
    val items by requests.items.collectAsStateWithLifecycle()
    val below = Modifier.padding(bottom = Spacing.s2)
    Column {
        if (tab == OrdersTab.Past) {
            YourRequestsBlock(finished, onOpen = onOpen, finished = true, modifier = below)
        } else {
            YourRequestsBlock(open, onOpen = onOpen, modifier = below)
            HelpingBlock(helping, onOpen = onOpen, modifier = below)
            HelpingBlock(items, onOpen = onOpenItem, title = "Your items", modifier = below)
        }
    }
}

@Composable
private fun TabChips(
    ui: OrdersUi,
    onSelect: (OrdersTab) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Spacing.s4, vertical = Spacing.s1),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        OrdersTab.entries.forEach { tab ->
            val on = tab == ui.tab
            Box(
                modifier =
                    Modifier
                        .heightIn(min = 44.dp)
                        .clickable(role = Role.Tab) { onSelect(tab) }
                        .semantics { selected = on }
                        .testTag("customerHub.filter.${tab.filter}"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = if (tab == OrdersTab.ToDo && ui.toDo > 0) "${tab.label} · ${ui.toDo}" else tab.label,
                    color = if (on) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (on) PantopusColors.primary600 else PantopusColors.appSurface)
                            .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                            .padding(horizontal = Spacing.s3, vertical = 7.dp),
                )
            }
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun OrdersList(
    ui: OrdersUi,
    /** The quotes that belong to the requests on top: no rows of their own. */
    onRequests: Set<String>,
    /** "What do you need?" requests (Track A 2A), first in the list; it draws nothing when there are none. */
    top: (@Composable () -> Unit)?,
    extraTop: (@Composable () -> Unit)? = null,
    listTitle: (@Composable () -> Unit)? = null,
    empty: (@Composable () -> Unit)? = null,
    footer: (@Composable () -> Unit)? = null,
    sharing: String?,
    onOpen: (TransactionDto) -> Unit,
    onReview: (TransactionDto) -> Unit,
    onShare: (path: String, name: String) -> Unit,
    onMore: () -> Unit,
    onRetry: () -> Unit,
) {
    val rows = ui.items.filterNot { it.kind == "quote" && it.id in onRequests }
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("customerHub.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2, bottom = Spacing.s10),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        extraTop?.let { block -> item(key = "hubTop") { block() } }
        top?.let { block -> item(key = "requests") { block() } }
        when {
            ui.loading -> items(4) { Shimmer(width = 328.dp, height = 96.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
            rows.isEmpty() && ui.failed ->
                item {
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load your orders",
                        subcopy = "Check your connection and try again.",
                        ctaTitle = "Try again",
                        onCta = onRetry,
                    )
                }
            rows.isEmpty() && !ui.hasMore && empty != null -> item(key = "empty") { empty() }
            rows.isEmpty() && !ui.hasMore ->
                item { EmptyState(icon = PantopusIcon.ReceiptText, headline = ui.tab.emptyTitle, subcopy = ui.tab.emptyText.orEmpty()) }
            else -> {
                listTitle?.takeIf { rows.isNotEmpty() }?.let { block -> item(key = "listTitle") { block() } }
                items(rows, key = { it.key }) { item -> OrderCard(item, sharing, onOpen, onReview, onShare) }
                if (ui.hasMore) {
                    item(key = "more") {
                        // By what was read, shown or not: a page of hidden quotes alone asks for the next one too.
                        LaunchedEffect(ui.items.size) { onMore() }
                        Box(modifier = Modifier.fillMaxWidth().padding(Spacing.s4), contentAlignment = Alignment.Center) {
                            if (ui.failed) {
                                CardLink("Couldn't load more. Try again", "customerHub.more", onClick = onMore)
                            } else {
                                CircularProgressIndicator(color = PantopusColors.primary600)
                            }
                        }
                    }
                }
            }
        }
        footer?.takeIf { !ui.loading }?.let { block -> item(key = "hubFooter") { block() } }
    }
}

@Composable
private fun OrderCard(
    item: TransactionDto,
    sharing: String?,
    onOpen: (TransactionDto) -> Unit,
    onReview: (TransactionDto) -> Unit,
    onShare: (path: String, name: String) -> Unit,
) {
    // At the largest text the mark stands under the words: beside them it would break a name in two.
    val markBelow = LocalDensity.current.fontScale >= LARGE_TEXT
    val mark: @Composable () -> Unit = { item.chipText?.let { StatusChip(text = it, variant = variantOf(item.status)) } }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable { onOpen(item) }
                .padding(Spacing.s3)
                .testTag("customerHub.row.${item.key}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            PartyLogo(item)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    item.title?.takeIf { it.isNotBlank() } ?: item.kindText ?: "Order",
                    color = PantopusColors.appText,
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Quiet(listOfNotNull(item.business?.name, item.kindText).distinct().joinToString(" · "))
                Quiet(item.whenText ?: item.dateText.orEmpty())
                val detail = item.detailText.takeIf { item.refundNote == null }
                if (item.whenText != null || detail != item.dateText) Quiet(detail.orEmpty())
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                item.amountText?.let { Text(it, color = PantopusColors.appText, fontSize = 14.5.sp, fontWeight = FontWeight.Bold) }
                if (!markBelow) mark()
            }
        }
        if (markBelow) mark()
        item.refundNote?.let { RefundNote(it) }
        // What reached the person, unless the line above says it already.
        item.refundedText?.takeIf { item.refundNote != null || item.detailText?.contains(it) != true }?.let { Quiet("$it refunded") }
        OrderActions(item, sharing, onOpen, onReview, onShare)
    }
}

/** What can be done from the row: what waits for the person, its papers, and a review. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OrderActions(
    item: TransactionDto,
    sharing: String?,
    onOpen: (TransactionDto) -> Unit,
    onReview: (TransactionDto) -> Unit,
    onShare: (path: String, name: String) -> Unit,
) {
    val papers = papersOf(item)
    val action = item.action?.text
    val reviewable = item.canReview && item.review?.post != null
    if (action == null && papers.isEmpty() && !reviewable) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        action?.let { CardLink(it, "customerHub.action.${item.key}", onClick = { onOpen(item) }) }
        papers.forEachIndexed { index, paper ->
            val url = paper.url.orEmpty()
            CardLink(
                text = if (sharing == url) "Getting it…" else paper.label.orEmpty(),
                tag = "customerHub.receipt.${item.key}" + if (index == 0) "" else ".${index + 1}",
                onClick = { onShare(url, "pantopus-${item.kind}-${url.substringBeforeLast('/').substringAfterLast('/').take(8)}") },
            )
        }
        if (reviewable) CardLink("Write a review", "customerHub.review.${item.key}", onClick = { onReview(item) })
    }
}

/** A row's papers, each named for its button: one receipt is just "Receipt"; a deposit and a final bill say which. */
private fun papersOf(item: TransactionDto): List<TransactionReceiptDto> {
    val paid = item.receipts.filter { !it.url.isNullOrBlank() }
    if (paid.size == 1) return listOf(paid.single().copy(label = "Receipt (PDF)"))
    if (paid.isNotEmpty()) return paid.map { it.copy(label = "${it.label ?: "Receipt"} (PDF)") }
    val before = item.pdfUrl?.takeIf { it.isNotBlank() } ?: return emptyList()
    return listOf(TransactionReceiptDto(label = if (item.kind == "quote") "Quote (PDF)" else "Invoice (PDF)", url = before))
}

private const val LARGE_TEXT = 1.5f

/** The server's words for how it stands; short where the bank sent a refund back, because the sentence below says the rest. */
private val TransactionDto.chipText: String?
    get() = if (refundNote != null && status in setOf("refunded", "partly_refunded")) REFUND_CAME_BACK else statusText

/** The pill's colour only: its words are the server's, and a status this app doesn't know is plain. */
internal fun variantOf(status: String?): StatusChipVariant =
    when (status) {
        "paid", "confirmed", "completed", "accepted", "done", "active", "going" -> StatusChipVariant.Success
        "to_pay", "overdue", "open", "new_time", "requested" -> StatusChipVariant.Warning
        else -> StatusChipVariant.Neutral
    }

@Composable
private fun PartyLogo(item: TransactionDto) {
    Box(
        modifier = Modifier.size(40.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = if (item.business?.type == "person") PantopusIcon.User else PantopusIcon.Building2,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.business,
        )
        item.business?.logoUrl?.let { AsyncImage(model = it, contentDescription = null, modifier = Modifier.fillMaxSize()) }
    }
}

@Composable
private fun Quiet(text: String) {
    if (text.isBlank()) return
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
}

@Composable
private fun CardLink(
    text: String,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier.heightIn(min = 40.dp).clickable(role = Role.Button, onClick = onClick).testTag(tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(text, color = PantopusColors.primary600, fontSize = 13.sp, fontWeight = FontWeight.Bold)
    }
}
