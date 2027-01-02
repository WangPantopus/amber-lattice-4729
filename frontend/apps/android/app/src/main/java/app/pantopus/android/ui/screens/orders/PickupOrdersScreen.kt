@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class PickupOrdersUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val refreshing: Boolean = false,
    val active: List<BuyerOrderDto> = emptyList(),
    val past: List<BuyerOrderDto> = emptyList(),
    val hasMore: Boolean = false,
)

/** The person's pickup orders across every business: what is on its way, and what is done. */
@HiltViewModel
class PickupOrdersViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val bags: StorefrontBagStore,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(PickupOrdersUi())
        val ui: StateFlow<PickupOrdersUi> = _ui.asStateFlow()

        private val _again = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val again: SharedFlow<String> = _again.asSharedFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private var job: Job? = null
        private var cursor: String? = null

        init {
            viewModelScope.launch { orders.orderStatus.collect { refresh() } }
        }

        fun refresh(pulled: Boolean = false) {
            job?.cancel()
            if (pulled) _ui.update { it.copy(refreshing = true) }
            job =
                viewModelScope.launch {
                    coroutineScope {
                        val activeRead = async { orders.mine("active") }
                        val pastRead = async { orders.mine("past") }
                        val active = activeRead.await()
                        val past = pastRead.await()
                        val failure = (active as? NetworkResult.Failure ?: past as? NetworkResult.Failure)?.error
                        // A server that doesn't take pickup orders yet has none to list.
                        val none = failure == NetworkError.NotFound
                        if (failure != null && !none) {
                            _ui.update { it.copy(loading = false, refreshing = false, failed = it.active.isEmpty() && it.past.isEmpty()) }
                            return@coroutineScope
                        }
                        val done = (past as? NetworkResult.Success)?.data
                        cursor = done?.nextCursor
                        _ui.value =
                            PickupOrdersUi(
                                loading = false,
                                active = (active as? NetworkResult.Success)?.data?.orders.orEmpty(),
                                past = done?.orders.orEmpty(),
                                hasMore = cursor != null,
                            )
                    }
                }
        }

        fun more() {
            val from = cursor ?: return
            if (job?.isActive == true) return
            job =
                viewModelScope.launch {
                    val page = (orders.mine("past", from) as? NetworkResult.Success)?.data ?: return@launch
                    cursor = page.nextCursor
                    _ui.update { it.copy(past = (it.past + page.orders.orEmpty()).distinctBy(BuyerOrderDto::id), hasMore = cursor != null) }
                }
        }

        fun orderAgain(order: BuyerOrderDto) {
            val business = order.business?.id ?: return
            viewModelScope.launch {
                if (bags.wantAgain(order)) _again.emit(business) else _notices.emit("None of this is on their page any more.")
            }
        }
    }

/** The side menu's "My Orders". */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PickupOrdersScreen(
    onBack: () -> Unit,
    onOpenOrder: (orderId: String) -> Unit,
    onOpenBag: (businessId: String) -> Unit,
    /** Inside "Orders, bookings & rewards" (nav simplification): no top bar of its own; the hub draws it. */
    embedded: Boolean = false,
    /** Under "No orders yet": the hub's two ways to begin. */
    emptyActions: @Composable () -> Unit = {},
    viewModel: PickupOrdersViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.refresh()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.again.collect(onOpenBag) }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.show(it) } }
    Box(modifier = Modifier.fillMaxSize().background(commercePalette.background).testTag("pickupOrders")) {
        Column(modifier = Modifier.fillMaxSize()) {
            if (!embedded) ContentDetailTopBar(title = "My Orders", onBack = onBack)
            when {
                ui.loading ->
                    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        repeat(4) { Shimmer(width = 328.dp, height = 96.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth()) }
                    }
                ui.failed ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load your orders",
                        subcopy = "Check your connection and try again.",
                        ctaTitle = "Try again",
                        onCta = { viewModel.refresh() },
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("pickupOrders.failed"),
                    )
                ui.active.isEmpty() && ui.past.isEmpty() ->
                    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4)) {
                        EmptyState(
                            icon = PantopusIcon.ShoppingBag,
                            headline = "No orders yet",
                            subcopy = "When you order something for pickup from a local business, it shows up here with its code.",
                            tint = PantopusColors.businessBg,
                            accent = PantopusColors.business,
                            modifier = Modifier.testTag("pickupOrders.empty"),
                        )
                        emptyActions()
                    }
                else ->
                    PullToRefreshBox(
                        isRefreshing = ui.refreshing,
                        onRefresh = { viewModel.refresh(pulled = true) },
                        modifier = Modifier.fillMaxSize(),
                    ) { OrdersList(ui, onOpenOrder, viewModel) }
            }
        }
        ToastHost(controller = toast)
    }
}

@Composable
private fun OrdersList(
    ui: PickupOrdersUi,
    onOpen: (String) -> Unit,
    viewModel: PickupOrdersViewModel,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("pickupOrders.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        if (ui.active.isNotEmpty()) {
            item(key = "active") { CommerceLabel("In progress") }
            items(ui.active, key = { it.id }) { OrderRow(it, onOpen = { onOpen(it.id) }, onAgain = null) }
        }
        if (ui.past.isNotEmpty()) {
            item(key = "past") { CommerceLabel("Past orders") }
            items(ui.past, key = { it.id }) { order ->
                OrderRow(order, onOpen = { onOpen(order.id) }, onAgain = { viewModel.orderAgain(order) })
            }
        }
        if (ui.hasMore) {
            item(key = "more") {
                CommerceButton("Show more", viewModel::more, style = CommerceButtonStyle.Outline, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
internal fun OrderRow(
    order: BuyerOrderDto,
    onOpen: () -> Unit,
    onAgain: (() -> Unit)?,
) {
    val palette = commercePalette
    CommerceCard(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.xl))
                .clickable(role = Role.Button, onClick = onOpen)
                .testTag("pickupOrders.order.${order.orderNumber}"),
        strong = onAgain == null,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            CommerceThumb(imageUrl = order.business?.logoUrl, icon = PantopusIcon.Store, size = 44.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(order.businessName, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                Text(
                    listOfNotNull(order.orderNumber, MoneyText.dayLabel(order.placedAt), order.amountText ?: order.total)
                        .joinToString(" · "),
                    color = palette.textSecondary,
                    fontSize = 13.sp,
                )
            }
        }
        itemsLine(order.items).takeIf { it.isNotEmpty() }?.let { Text(it, color = palette.textStrong, fontSize = 13.5.sp) }
        order.scheduledPickupText?.let {
            val way =
                when {
                    order.shipping != null -> "Shipping"
                    order.delivery != null -> "Delivery"
                    else -> "Pickup"
                }
            Text(
                "$way $it",
                color = palette.text,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        CommercePill(order.statusLine, order.statusTone)
        onAgain?.let {
            CommerceButton(
                title = "Order again",
                onClick = it,
                style = CommerceButtonStyle.Outline,
                minHeight = 44.dp,
                modifier = Modifier.fillMaxWidth().testTag("pickupOrders.again.${order.orderNumber}"),
            )
        }
    }
}
