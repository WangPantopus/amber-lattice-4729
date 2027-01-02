@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.orders

import android.content.Context
import android.media.RingtoneManager
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** How often the countdowns are drawn again. */
private const val CLOCK_TICK_MS = 10_000L

/**
 * Wave D — the business's orders, made for a busy counter: what is new, in progress, ready and done, with one large
 * button for what happens next. People with `orders.manage` work it without seeing the business's money.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BusinessOrdersScreen(
    onBack: () -> Unit,
    /** Opens the business's payouts; null for anyone but its owner. */
    onOpenPayments: (() -> Unit)? = null,
    viewModel: BusinessOrdersViewModel = hiltViewModel(),
    /** Orders the shop brings itself. */
    deliveries: BusinessOrderDeliveryViewModel = hiltViewModel(),
    /** Orders the shop sends by a carrier. */
    ships: BusinessOrderShippingViewModel = hiltViewModel(),
    returns: BusinessOrderReturnViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val brought by deliveries.ui.collectAsStateWithLifecycle()
    val shipped by ships.ui.collectAsStateWithLifecycle()
    val returned by returns.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val context = LocalContext.current
    LifecycleResumeEffect(Unit) {
        viewModel.resume()
        onPauseOrDispose { viewModel.pause() }
    }
    LaunchedEffect(Unit) {
        viewModel.notices.collect { notice ->
            if (notice.newOrder) context.ringForOrder()
            if (notice.bad) toast.error(notice.text) else toast.success(notice.text)
        }
    }
    LaunchedEffect(Unit) { deliveries.changed.collect(viewModel::took) }
    LaunchedEffect(Unit) { deliveries.notices.collect { if (it.bad) toast.error(it.text) else toast.success(it.text) } }
    LaunchedEffect(Unit) { ships.changed.collect(viewModel::took) }
    LaunchedEffect(Unit) { returns.changed.collect(viewModel::took) }
    LaunchedEffect(Unit) { returns.notices.collect { if (it.bad) toast.error(it.text) else toast.success(it.text) } }
    LaunchedEffect(Unit) { ships.notices.collect { if (it.bad) toast.error(it.text) else toast.success(it.text) } }
    // Put away, or another page over it: a tap shows an address again, and is written down again.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { deliveries.leaveAddresses() }
    // Not before the first read: nothing has moved, it isn't there yet.
    LaunchedEffect(ui.active, ui.loading, ui.failed) {
        if (!ui.loading && ui.failed == null) {
            deliveries.follow(ui.active)
            ships.follow(ui.active)
        }
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis()
            delay(CLOCK_TICK_MS)
        }
    }
    Box(modifier = Modifier.fillMaxSize().background(commercePalette.background).testTag("businessOrders")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(
                title = "Orders",
                onBack = onBack,
                action =
                    ui.settings?.let {
                        ContentDetailTopBarAction(
                            icon = PantopusIcon.SlidersHorizontal,
                            contentDescription = "Order settings",
                            onClick = { viewModel.open(OrdersSheet.Settings) },
                        )
                    },
            )
            val failed = ui.failed
            when {
                ui.loading -> QueueLoading()
                failed != null ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't open your orders",
                        subcopy = failed,
                        ctaTitle = "Try again",
                        onCta = viewModel::retry,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("businessOrders.failed"),
                    )
                else -> {
                    QueueTabs(ui, viewModel::select)
                    PullToRefreshBox(
                        isRefreshing = ui.refreshing,
                        onRefresh = viewModel::refresh,
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        Queue(ui, now + ui.clockAheadMs, viewModel, onOpenPayments, brought, deliveries, ships, returns)
                    }
                }
            }
        }
        ToastHost(controller = toast)
    }
    DayCountFollows(ui)
    BusinessOrdersSheets(ui, viewModel)
    BusinessOrderDeliverySheets(ui, brought, deliveries)
    BusinessOrderShippingSheets(ui, shipped, ships)
    BusinessOrderReturnSheets(ui, returned, returns)
}

/** The phone's own notification sound, once, for an order that came in while the queue is open. */
private fun Context.ringForOrder() {
    runCatching {
        val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION) ?: return@runCatching
        RingtoneManager.getRingtone(applicationContext, sound)?.play()
    }
}

@Composable
private fun QueueLoading() {
    Column(
        modifier = Modifier.fillMaxWidth().padding(Spacing.s4).testTag("businessOrders.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Shimmer(width = 300.dp, height = 36.dp, cornerRadius = Radii.pill)
        repeat(3) { Shimmer(width = 328.dp, height = 168.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun QueueTabs(
    ui: BusinessOrdersUi,
    onSelect: (OrdersQueueTab) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(commercePalette.surface)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s4, vertical = Spacing.s1),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        ui.tabs.forEach { tab ->
            val count = ui.count(tab)
            CommerceChip(
                text = (if (count > 0) "${tab.label} ($count)" else tab.label) + ui.inCarWords(tab),
                selected = tab == ui.tab,
                onClick = { onSelect(tab) },
                modifier = Modifier.testTag("businessOrders.tab.${tab.key}"),
            )
        }
    }
}

@Composable
private fun Queue(
    ui: BusinessOrdersUi,
    now: Long,
    viewModel: BusinessOrdersViewModel,
    onOpenPayments: (() -> Unit)?,
    brought: OrderDeliveryUi,
    deliveries: BusinessOrderDeliveryViewModel,
    ships: BusinessOrderShippingViewModel,
    returns: BusinessOrderReturnViewModel,
) {
    val shipped by ships.ui.collectAsStateWithLifecycle()
    val returned by returns.ui.collectAsStateWithLifecycle()
    val rows = ui.orders(ui.tab)
    val list = rememberLazyListState()
    // The order a notice or a link named is kept in view while the queue comes in, until a finger moves the list.
    var moved by rememberSaveable { mutableStateOf(false) }
    val dragged by list.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { if (dragged) moved = true }
    val focusAt = rows.indexOfFirst { it.id == ui.focusId }
    // Above the orders: the counter's buttons, the offer of cards and, under Completed, the day's count.
    val above = 1 + (if (ui.unlockTotal != null) 1 else 0) + (if (ui.tab == OrdersQueueTab.Completed) 1 else 0)
    LaunchedEffect(focusAt) {
        if (!moved && focusAt >= 0) list.scrollToItem(focusAt + above)
    }
    LazyColumn(
        state = list,
        modifier = Modifier.fillMaxSize().testTag("businessOrders.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        item(key = "controls") { CounterControls(ui, viewModel) }
        ui.unlockTotal?.let { total ->
            item(key = "unlock") { CardsUnlockBanner(total, onOpenPayments, viewModel::dismissUnlock) }
        }
        if (ui.tab == OrdersQueueTab.Completed) {
            item(key = "day") { BusinessDayCount() }
        }
        if (rows.isEmpty()) {
            item(key = "empty.${ui.tab.key}") { QueueEmpty(ui) }
        }
        items(rows, key = { it.id }) { order ->
            BusinessOrderTicket(
                order = order,
                now = now,
                prepMinutes = ui.prepFor(order),
                working =
                    order.id in ui.working || order.id in brought.working || order.id in shipped.working ||
                        order.id in returned.working,
                focused = order.id == ui.focusId,
                actions =
                    OrderTicketActions(
                        setPrep = { viewModel.setPrep(order.id, it) },
                        accept = { viewModel.accept(order) },
                        setStatus = { viewModel.setStatus(order, it) },
                        decline = { viewModel.open(OrdersSheet.Decline(order.id)) },
                        refund = { viewModel.open(OrdersSheet.Refund(order.id, askId = it)) },
                        sayNo = { viewModel.open(OrdersSheet.SayNo(order.id)) },
                        paid = { viewModel.recordPayment(order, it) },
                        code = { viewModel.handOver(order, it) },
                        codeProblem = ui.codeProblems[order.id],
                        delivery = deliveries.ticketActions(order, brought),
                        shipping = ships.ticketActions(order),
                        returns = returns.ticketActions(order),
                    ),
            )
        }
        if (ui.tab == OrdersQueueTab.Completed && ui.closedMore) {
            item(key = "more") {
                CommerceButton(
                    title = "Show more",
                    onClick = viewModel::moreClosed,
                    style = CommerceButtonStyle.Outline,
                    modifier = Modifier.fillMaxWidth().testTag("businessOrders.more"),
                )
            }
        }
    }
}

/** Pause and Sold out, and what stands in the way of new orders when something does. */
@Composable
private fun CounterControls(
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    val settings = ui.settings
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        when {
            settings == null -> Unit
            !settings.orderingEnabled -> OrderingOffBanner(settings, ui.savingSettings, viewModel)
            settings.isPaused ->
                CommerceBanner(
                    title = "Orders are paused",
                    text =
                        (clockWords(settings.pauseOrdersUntil)?.let { "You take orders again at $it. " } ?: "") +
                            "Orders you already have still show here.",
                    tone = CommerceTone.Wait,
                    modifier = Modifier.testTag("businessOrders.paused"),
                )
        }
        settings?.let { OrderableNotice(it, mayChoose = ui.mayChoose) { viewModel.open(OrdersSheet.Orderable) } }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (settings?.orderingEnabled == true && settings.canPause != false) {
                CommerceButton(
                    title = if (settings.isPaused) "Resume orders" else "Pause orders",
                    icon = if (settings.isPaused) PantopusIcon.Play else PantopusIcon.Pause,
                    onClick = { if (settings.isPaused) viewModel.pauseOrders(0) else viewModel.open(OrdersSheet.Pause) },
                    style = CommerceButtonStyle.Outline,
                    loading = ui.savingSettings && ui.sheet == null,
                    modifier = Modifier.weight(1f).testTag("businessOrders.pause"),
                )
            }
            CommerceButton(
                title = "Sold out items",
                icon = PantopusIcon.PackageOpen,
                onClick = { viewModel.open(OrdersSheet.Stock) },
                style = CommerceButtonStyle.Outline,
                modifier = Modifier.weight(1f).testTag("businessOrders.stock"),
            )
        }
    }
}

@Composable
private fun OrderingOffBanner(
    settings: CommerceSettingsDto,
    saving: Boolean,
    viewModel: BusinessOrdersViewModel,
) {
    CommerceBanner(
        title = "You aren't taking orders yet",
        text =
            if (settings.canEdit == true) {
                "Turn ordering on and customers can order for pickup from your page. They can pay at your counter from the first day."
            } else {
                "The owner or an admin can turn pickup orders on."
            },
        tone = CommerceTone.Business,
        modifier = Modifier.testTag("businessOrders.off"),
        action =
            if (settings.canEdit == true) {
                {
                    CommerceButton(
                        title = "Turn on ordering",
                        onClick = {
                            viewModel.saveSettings(
                                mapOf("ordering_enabled" to true),
                            ) { "Ordering is on. Your page takes pickup orders now." }
                        },
                        loading = saving,
                        minHeight = 44.dp,
                        modifier = Modifier.testTag("businessOrders.turnOn"),
                    )
                }
            } else {
                null
            },
    )
}

/** After a pickup order is paid at the counter of a business that can't take cards yet. */
@Composable
private fun CardsUnlockBanner(
    total: String,
    onOpenPayments: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    CommerceBanner(
        title = "You just took a $total pickup order!",
        text =
            "Set up payouts in about 2 minutes and customers can pay by card or Google Pay when they order, so fewer orders " +
                "go uncollected.",
        tone = CommerceTone.Business,
        modifier = Modifier.testTag("businessOrders.unlock"),
        action = {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                onOpenPayments?.let {
                    CommerceButton(
                        title = "Turn on card payments",
                        onClick = it,
                        minHeight = 44.dp,
                        modifier = Modifier.weight(1f, fill = false).testTag("businessOrders.unlock.open"),
                    )
                }
                CommerceButton(
                    title = "Not now",
                    onClick = onDismiss,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("businessOrders.unlock.dismiss"),
                )
            }
        },
    )
}

@Composable
private fun QueueEmpty(ui: BusinessOrdersUi) {
    val (title, text) =
        when (ui.tab) {
            OrdersQueueTab.New -> "No new orders" to "They show up here the moment a customer orders. Keep this screen open at the counter."
            OrdersQueueTab.InProgress -> "Nothing in progress" to "Orders you accept move here until they're ready."
            OrdersQueueTab.Ready -> "Nothing waiting for pickup" to "Orders you mark ready wait here for the customer."
            OrdersQueueTab.OnTheWay ->
                "Nothing is on its way" to "Orders you deliver or ship show here from when they leave until they arrive."
            OrdersQueueTab.Scheduled -> "Nothing scheduled" to "Orders for a later time wait here, the soonest first."
            OrdersQueueTab.Refunds -> "Nobody is waiting for a refund" to "When a customer asks for their money back, it shows here."
            OrdersQueueTab.Returns -> "No returns are waiting" to "When a customer wants to send something back, it shows here."
            OrdersQueueTab.Completed -> "No finished orders yet" to "Picked up, declined and cancelled orders are kept here."
        }
    Column(
        modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp).padding(vertical = Spacing.s6).testTag("businessOrders.empty"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(title, color = commercePalette.text, fontSize = 16.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold)
        Text(text, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
    }
}

/** New orders wait: the server says so, or the pause it set hasn't run out. */
internal val CommerceSettingsDto.isPaused: Boolean get() = paused ?: (pauseOrdersUntil != null)
