@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.orders

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.MapsPlace
import app.pantopus.android.core.routing.openInMapsApp
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.OrderBusinessDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.business_profile.storefront.storeClockNote
import app.pantopus.android.ui.screens.businesses.BusinessActionLink
import app.pantopus.android.ui.screens.businesses.BusinessActionViewModel
import app.pantopus.android.ui.screens.businesses.BusinessChat
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The pickup pass: the code to show at the counter, where the order stands, and what can be done about it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList") // its ways out, and the four things it is made of
fun OrderTrackerScreen(
    onBack: () -> Unit,
    onOpenChat: (BusinessChat) -> Unit,
    onOpenBusiness: (businessId: String) -> Unit,
    /** "Order again": the business's page, on its bag. */
    onOpenBag: (businessId: String) -> Unit,
    viewModel: OrderTrackerViewModel = hiltViewModel(),
    review: BusinessReviewViewModel = hiltViewModel(),
    messages: BusinessActionViewModel = hiltViewModel(),
    /** "Write to Pantopus": the feedback form, about this order. */
    onWrite: (about: String) -> Unit = {},
    help: OrderHelpViewModel = hiltViewModel(),
    reminder: OrderReminderViewModel = hiltViewModel(),
    /** "Remind me to order this again": another reminder's order, and the page with "Pause all". */
    onOpenOrder: (orderId: String) -> Unit = {},
    onOpenTakenCare: () -> Unit = {},
    /** Where it goes, for one the shop brings. */
    address: OrderAddressViewModel = hiltViewModel(),
    /** "Send something back". */
    returns: OrderReturnViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val goesTo by address.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.resume()
        onPauseOrDispose { viewModel.pause() }
    }
    LaunchedEffect(Unit) { viewModel.notices.collect { toast.show(it) } }
    LaunchedEffect(Unit) { viewModel.again.collect(onOpenBag) }
    LaunchedEffect(Unit) { messages.chats.collect(onOpenChat) }
    LaunchedEffect(Unit) { messages.problems.collect { toast.error(it) } }
    LaunchedEffect(Unit) { review.notices.collect { toast.success(it) } }
    LaunchedEffect(Unit) { review.posted.collect { viewModel.refresh() } }
    LaunchedEffect(Unit) { help.changed.collect(viewModel::take) }
    LaunchedEffect(Unit) { returns.changed.collect(viewModel::take) }
    // Read once the order is picked up, and again when the page comes back: then there is something to remind about.
    val pickedUp = ui.order?.takeIf { it.status == OrderStatus.COMPLETED }
    LifecycleResumeEffect(pickedUp != null) {
        pickedUp?.let {
            reminder.pickedUp(it.completedAt, it.pickupTimezone)
            reminder.read()
        }
        onPauseOrDispose {}
    }
    LaunchedEffect(Unit) {
        address.saves.collect {
            toast.success("Your new address is saved.")
            viewModel.refresh()
        }
    }
    Box(
        modifier =
            Modifier
                .fillMaxSize()
                .restsAfterAChange(help, help::justChanged)
                .background(commercePalette.background)
                .testTag("orderTracker"),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            val order = ui.order
            val isPickup = order != null && !order.isSent
            ContentDetailTopBar(title = if (isPickup) "Your pickup pass" else "Your order", onBack = onBack)
            val failed = ui.failed
            when {
                order != null ->
                    PullToRefreshBox(
                        isRefreshing = ui.refreshing,
                        onRefresh = {
                            viewModel.refresh()
                            if (order.status == OrderStatus.COMPLETED) reminder.read()
                            // It, too, may have been put right on another device.
                            if (order.isStillBrought) address.read()
                        },
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        Tracker(
                            order = order,
                            cancelling = ui.cancelling,
                            renewingCode = ui.renewingCode,
                            parts =
                                OrderTrackerParts(
                                    help = { OrderHelp(order, help, onWrite) },
                                    returns = { OrderReturn(order, returns, onWrite) { toast.success("Address copied.") } },
                                    reminder = {
                                        if (order.status == OrderStatus.COMPLETED) OrderReminderCard(reminder, onOpenOrder, onOpenTakenCare)
                                    },
                                    car = { OrderCarSide(order, ui, viewModel::draftHere, viewModel::sayHere) },
                                    parcel = {
                                        OrderShippingCard(
                                            order = order,
                                            arriving = ui.arriving,
                                            onArrived = viewModel::arrived,
                                            // "It didn't arrive" opens what "Something was wrong" opens.
                                            onMissing =
                                                order.help?.takeIf { it.isChoosing && it.reasons.isNotEmpty() }?.let { { help.open() } },
                                            onCopied = { toast.success("Tracking number copied.") },
                                        )
                                    },
                                    place = { OrderDeliveryCard(order, goesTo, address, help::pickItems) },
                                ),
                            actions =
                                OrderTrackerActions(
                                    message = {
                                        order.business?.let { business ->
                                            messages.message(
                                                BusinessActionLink(
                                                    type = "message",
                                                    id = null,
                                                    businessId = business.id,
                                                    businessName = order.businessName,
                                                    source = "business_page",
                                                    firstWords = "About order ${order.orderNumber}: ",
                                                ),
                                            )
                                        }
                                    },
                                    cancel = viewModel::cancel,
                                    newCode = viewModel::renewCode,
                                    review = {
                                        val about = order.review
                                        order.business?.let { if (about != null) review.open(it.id, about) else onOpenBusiness(it.id) }
                                    },
                                    again = viewModel::orderAgain,
                                    openBusiness = { order.business?.let { onOpenBusiness(it.id) } },
                                ),
                        )
                    }
                failed != null ->
                    EmptyState(
                        icon = PantopusIcon.ShoppingBag,
                        headline = "Couldn't open this order",
                        subcopy = failed,
                        ctaTitle = "Try again",
                        onCta = viewModel::retry,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.testTag("orderTracker.failed"),
                    )
                else ->
                    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        Shimmer(width = 328.dp, height = 128.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                        repeat(3) { Shimmer(width = 328.dp, height = 60.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
                    }
            }
        }
        ToastHost(controller = toast)
    }
    ui.order?.let { OrderAddressSheet(it, goesTo, address::draft, address::save, address::close) }
    BusinessReviewSheetHost(review)
}

internal data class OrderTrackerActions(
    val message: () -> Unit,
    val cancel: () -> Unit,
    val review: () -> Unit,
    val again: () -> Unit,
    val openBusiness: () -> Unit,
    /** A new pickup code. */
    val newCode: () -> Unit,
)

/** Help with what arrived, and under it in the same group the way to send something back. */
@Composable
private fun AfterItCame(
    order: BuyerOrderDto,
    parts: OrderTrackerParts,
) {
    if (order.help == null && order.returns == null) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (order.help != null) parts.help()
        parts.returns()
    }
}

/** What stands on the page only for some orders, each with a model of its own. */
private class OrderTrackerParts(
    val help: @Composable () -> Unit,
    val returns: @Composable () -> Unit,
    val reminder: @Composable () -> Unit,
    /** An order that is brought out to the car. */
    val car: @Composable () -> Unit,
    /** The carrier, the tracking number and whether it arrived, for one that is shipped. */
    val parcel: @Composable () -> Unit,
    /** Where one goes that the shop brings or ships. */
    val place: @Composable () -> Unit,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Tracker(
    order: BuyerOrderDto,
    cancelling: Boolean,
    renewingCode: Boolean,
    actions: OrderTrackerActions,
    parts: OrderTrackerParts,
) {
    val context = LocalContext.current
    var asksCancel by remember { mutableStateOf(false) }
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4).padding(bottom = 72.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CommercePill(order.statusLine, order.statusTone, modifier = Modifier.testTag("orderTracker.status"))
        Pass(order)
        Standing(order)
        // What they can do comes before where it goes, once something is wrong with it.
        parts.parcel()
        val wants = order.sentLine != null
        if (!wants) parts.place()
        parts.car()
        PickupCode(order, renewingCode, actions.newCode)
        if (order.asksHow) PickedUp(order, actions)
        order.business?.let { business ->
            // At the car all there is to know stands above.
            if (order.isOpen && order.carSide == null && !order.isSent) PickupNote(business)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                if (order.isOpen && business.routable && !order.isSent) {
                    CommerceButton(
                        title = "Directions",
                        icon = PantopusIcon.Navigation,
                        onClick = { context.openDirections(business) },
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.testTag("orderTracker.directions"),
                    )
                }
                CommerceButton(
                    title = "Message",
                    icon = PantopusIcon.MessageCircle,
                    onClick = actions.message,
                    style = CommerceButtonStyle.Outline,
                    modifier = Modifier.testTag("orderTracker.message"),
                )
                if (order.canCancel == true) {
                    CommerceButton(
                        title = "Cancel order",
                        onClick = { asksCancel = true },
                        style = CommerceButtonStyle.Danger,
                        loading = cancelling,
                        modifier = Modifier.testTag("orderTracker.cancel"),
                    )
                }
            }
        }
        parts.reminder()
        AfterItCame(order, parts)
        if (wants) parts.place()
        ReceiptCard(order)
        if (!order.isOpen && !order.asksHow) {
            CommerceButton(
                title = "Order again",
                onClick = actions.again,
                style = CommerceButtonStyle.Outline,
                modifier = Modifier.fillMaxWidth().testTag("orderTracker.again"),
            )
        }
    }
    if (asksCancel) {
        AlertDialog(
            onDismissRequest = { asksCancel = false },
            title = { Text("Cancel ${order.orderNumber}?") },
            text = {
                Text(
                    if (order.isPrepaid) {
                        "${order.businessName} hasn't accepted it yet. Your card hold is let go and nothing is charged."
                    } else {
                        "${order.businessName} hasn't accepted it yet. Nothing is owed."
                    },
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        asksCancel = false
                        actions.cancel()
                    },
                    modifier = Modifier.testTag("orderTracker.cancel.confirm"),
                ) { Text("Cancel order", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { asksCancel = false }) { Text("Keep it") } },
        )
    }
}

/** How far it is, or how it ended. */
@Composable
private fun Standing(order: BuyerOrderDto) {
    order.step?.let { if (order.showsSteps) StepBar(it, order.stepNames) }
    OrderDeliveryLines(order)
    if (order.step == null) {
        CommerceBanner(
            title = order.statusText ?: order.statusLine,
            text =
                listOf(order.declineReason, order.endedMoneyLine)
                    .filterNot { it.isNullOrBlank() }
                    .joinToString(" · ")
                    .ifEmpty { "This order is closed." },
            tone = if (order.isUnconfirmed) CommerceTone.Plain else CommerceTone.Bad,
            modifier = Modifier.testTag("orderTracker.ended"),
        )
    }
}

/** Picked up, or closed by the clock where the server still lets them review: they may well have it. */
private val BuyerOrderDto.asksHow: Boolean get() = status == OrderStatus.COMPLETED && (!isUnconfirmed || canReview == true)

/** The four digits the buyer says at the counter, once the order is ready. The shop types them in and never sees them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PickupCode(
    order: BuyerOrderDto,
    renewing: Boolean,
    onNew: () -> Unit,
) {
    val palette = commercePalette
    val code = order.pickupCode
    if (code == null) {
        if (order.pickupCodeRequired == true && order.status in setOf(OrderStatus.ACCEPTED, OrderStatus.PREPARING)) {
            Text("Your pickup code shows here once it's ready.", color = palette.textSecondary, fontSize = 14.sp)
        }
        return
    }
    CommerceCard {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Column(modifier = Modifier.align(Alignment.CenterVertically).weight(1f)) {
                Text("Your pickup code", color = palette.text, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                Text("Say it when you collect. The shop types it in.", color = palette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
            }
            Text(
                code,
                color = palette.text,
                fontSize = 36.sp,
                fontWeight = FontWeight.Black,
                letterSpacing = 5.sp,
                maxLines = 1,
                softWrap = false,
                modifier =
                    Modifier
                        .align(Alignment.CenterVertically)
                        .testTag("orderTracker.pickupCode")
                        .semantics { contentDescription = "Pickup code ${code.toList().joinToString(" ")}" },
            )
        }
        CommerceButton(
            title = "Did someone else see it? Get a new code",
            onClick = onNew,
            style = CommerceButtonStyle.Outline,
            loading = renewing,
            modifier = Modifier.fillMaxWidth().testTag("orderTracker.newPickupCode"),
        )
    }
}

/** What the counter looks for: the code, whose it is, and whether it is paid. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Pass(order: BuyerOrderDto) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.xl)
    FlowRow(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(palette.accentBg)
                .border(1.dp, palette.accent.copy(alpha = 0.35f), shape)
                .padding(Spacing.s4)
                .testTag("orderTracker.pass"),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column {
            // Only an order still to be picked up is shown to anybody.
            val toShow = order.step != null && order.status != OrderStatus.COMPLETED && order.pickupCodeRequired != true
            Text(
                when {
                    order.carSide != null -> "They bring it to your car"
                    order.delivery != null -> "Delivery"
                    order.shipping != null -> "Shipping"
                    toShow -> "Show at the counter"
                    else -> "Pickup order"
                },
                color = palette.textSecondary,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                "Order ${order.orderNumber}",
                color = palette.accent,
                fontSize = 28.sp,
                fontWeight = FontWeight.Black,
                modifier = Modifier.testTag("orderTracker.code"),
            )
            Text(order.businessName, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            order.scheduledPickupText?.takeIf { order.delivery?.state != DeliveryState.BACK }?.let {
                val word = if (order.isSent) "Planned for" else "Pickup"
                Text("$word $it", color = palette.text, fontSize = 14.sp, modifier = Modifier.testTag("orderTracker.pickupTime"))
                // Somebody away from the store's own clock is told whose time that is.
                storeClockNote(order.pickupTimezone)?.let { note ->
                    Text(note, color = palette.textSecondary, fontSize = 12.5.sp, modifier = Modifier.testTag("orderTracker.storeClock"))
                }
            }
        }
        // The longer line takes what is left beside the order's number, or a row of its own.
        Column(modifier = if (order.wentBack == null) Modifier else Modifier.weight(1f), horizontalAlignment = Alignment.End) {
            Text(
                order.moneyWords,
                color = palette.textSecondary,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.End,
            )
            Text(order.total, color = palette.text, fontSize = 20.sp, fontWeight = FontWeight.Black)
        }
    }
}

private val BuyerOrderDto.moneyWords: String
    get() {
        val back = wentBack
        val words =
            paymentStateText
                ?: when {
                    back != null -> "Partly refunded"
                    !isPrepaid -> if (carSide == null) "Pay at the counter" else "Pay when they bring it"
                    status == OrderStatus.PLACED -> "Card authorized"
                    else -> "Paid by card"
                }
        return if (back == null) words else "$words · $back"
    }

/**
 * "$1.75 of $6.25", beside "Partly refunded": the whole amount below it would read as what went back. The spaces keep it on
 * one line.
 */
private val BuyerOrderDto.wentBack: String?
    get() = refundedCents?.takeIf { it > 0 && paymentState == "partially_refunded" }?.let { "${MoneyText.money(it)}\u00A0of\u00A0$total" }

@Composable
private fun StepBar(
    step: Int,
    names: List<String>,
) {
    val palette = commercePalette
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics(mergeDescendants = true) { contentDescription = "Step ${step + 1} of ${names.size}: ${names[step]}" }
                .testTag("orderTracker.steps"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        names.forEachIndexed { index, label ->
            val done = index < step || step == names.lastIndex
            Column(
                modifier = Modifier.weight(1f),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(
                            when {
                                done -> palette.up
                                index == step -> palette.accent
                                else -> palette.border
                            },
                        ),
                )
                Text(
                    label,
                    color = if (index <= step) palette.text else palette.textSecondary,
                    // Four names side by side: any larger and "Accepted" breaks in the middle of the word.
                    fontSize = with(LocalDensity.current) { (12 * fontScale.coerceAtMost(1.35f)).dp.toSp() },
                    fontWeight = if (index == step) FontWeight.Bold else FontWeight.Medium,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

@Composable
private fun PickupNote(business: OrderBusinessDto) {
    val palette = commercePalette
    val note = business.pickupInstructions?.takeIf { it.isNotBlank() }
    val address = business.locationAddress?.takeIf { it.isNotBlank() }
    CommerceCard {
        address?.let { Text(it, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
        note?.let {
            Text(
                it,
                color = palette.textStrong,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                modifier = Modifier.testTag("orderTracker.note"),
            )
        }
        // A business that works from a home keeps its street to itself.
        if (address == null) {
            Text(
                if (note == null) {
                    "This shop hasn't said where to pick this up. Send a message to ask."
                } else {
                    "This shop keeps its street private. If you need it, send a message to ask."
                },
                color = palette.textSecondary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                modifier = Modifier.testTag("orderTracker.streetPrivate"),
            )
        }
    }
}

private val BuyerOrderDto.arrivedWords: String
    get() =
        when {
            isUnconfirmed -> ""
            !isSent -> "Picked up! "
            else -> "$statusLine! "
        }

/** After pickup: a review that counts as a paying customer's when a card paid for it, and the same again. */
@Composable
private fun PickedUp(
    order: BuyerOrderDto,
    actions: OrderTrackerActions,
) {
    CommerceBanner(
        title = order.arrivedWords + "How was ${order.businessName}?",
        text =
            when {
                order.canReview != true -> "Thanks for ordering."
                order.reviewPaidBadge == true -> "Your review carries the Verified paying customer mark."
                else -> "Your review helps others choose."
            },
        tone = CommerceTone.Good,
        modifier = Modifier.testTag("orderTracker.pickedUp"),
        action = {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                if (order.canReview == true) {
                    CommerceButton(
                        title = "Leave a review",
                        icon = PantopusIcon.Star,
                        onClick = actions.review,
                        style = CommerceButtonStyle.Good,
                        minHeight = 44.dp,
                        modifier = Modifier.weight(1f, fill = false).testTag("orderTracker.review"),
                    )
                }
                CommerceButton(
                    title = "Order again",
                    onClick = actions.again,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.weight(1f, fill = false).testTag("orderTracker.again"),
                )
            }
        },
    )
}

@Composable
private fun ReceiptCard(order: BuyerOrderDto) {
    val palette = commercePalette
    CommerceCard(modifier = Modifier.testTag("orderTracker.receipt")) {
        CommerceLabel("Your order")
        order.items.orEmpty().forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("${item.quantity}× ${item.name}", color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                    val detail = listOf(item.modifiersSummary, item.itemNote).filterNot { it.isNullOrBlank() }.joinToString(" · ")
                    if (detail.isNotEmpty()) Text(detail, color = palette.textSecondary, fontSize = 12.5.sp)
                }
                Text(item.lineTotalText ?: MoneyText.money(item.lineTotalCents), color = palette.text, fontSize = 14.5.sp)
            }
        }
        order.customerNote?.takeIf { it.isNotBlank() }?.let { Text("Note: $it", color = palette.textSecondary, fontSize = 13.sp) }
        HorizontalDivider(color = palette.borderSubtle)
        Amounts(order)
        // While the card about the refund, or why the order ended, stands above, it says the same.
        order.refund
            ?.note
            ?.takeIf { order.help == null && order.declineReason?.contains(it.trimEnd('.')) != true }
            ?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp) }
        order.giftCard?.refundText?.takeIf { (order.refundedCents ?: 0) < order.totalCents }?.let {
            Text(it, color = palette.textSecondary, fontSize = 13.sp, modifier = Modifier.testTag("orderTracker.giftRefund"))
        }
        listOfNotNull(order.paidWith, order.receiptLine).forEach {
            Text(it, color = palette.textSecondary, fontSize = 13.sp, modifier = Modifier.testTag("orderTracker.paidLine"))
        }
    }
}

@Composable
private fun Amounts(order: BuyerOrderDto) =
    Column {
        CommerceAmountRow("Subtotal", order.subtotalText ?: MoneyText.money(order.subtotalCents))
        if (order.discountCents > 0) {
            CommerceAmountRow(
                if (order.loyaltyRewardApplied == true) "Loyalty reward" else "Coupon",
                order.discountText ?: MoneyText.money(-order.discountCents),
                good = true,
            )
        }
        BringingCost(order)
        if (order.taxCents > 0) CommerceAmountRow("Tax", order.taxText ?: MoneyText.money(order.taxCents))
        if (order.tipCents > 0) CommerceAmountRow("Tip", order.tipText ?: MoneyText.money(order.tipCents))
        CommerceAmountRow("Total", order.total, total = true)
        GiftCardShare(order)
        val sentBack = order.refund
        if (sentBack != null) {
            sentBack.lines.forEach { CommerceAmountRow(it.label, it.text, good = it.key == "refunded") }
        } else if ((order.refundedCents ?: 0) > 0) {
            CommerceAmountRow("Refunded", order.refundedText ?: MoneyText.money(order.refundedCents ?: 0), good = true)
        }
    }

/** What bringing it cost; a pickup costs nothing extra, and says nothing of it. */
@Composable
private fun BringingCost(order: BuyerOrderDto) {
    val way = order.fulfillment?.takeIf { it.isBrought } ?: return
    way.feeText?.let { CommerceAmountRow(way.label ?: "Delivery", it) }
    way.bigItems.orEmpty().forEach { CommerceAmountRow(it.label ?: "Big item: ${it.name.orEmpty()}", it.chargeText) }
}

/** The part a gift card paid, and what the buyer's card did; nothing without one. */
@Composable
private fun GiftCardShare(order: BuyerOrderDto) {
    val card = order.giftCard ?: return
    CommerceAmountRow(
        "Gift card" + (card.last4?.let { " ending $it" } ?: ""),
        card.appliedText ?: MoneyText.money(card.appliedCents ?: 0),
    )
    // The rest of it. Nothing is left when the gift card covers the order.
    if (order.amountDueCents != 0) {
        (order.amountDueText ?: order.amountDueCents?.let(MoneyText::money))?.let { CommerceAmountRow("By card", it) }
    }
    if (card.refundText != null && (card.refundedCents ?: 0) > 0) card.refundedText?.let { CommerceAmountRow("Back on the gift card", it) }
}

/** Only to a place with an address or a point: a business run from a home gives neither. */
private val OrderBusinessDto.routable: Boolean
    get() = !locationAddress.isNullOrBlank() || (latitude != null && longitude != null)

private fun Context.openDirections(business: OrderBusinessDto) {
    val to =
        business.locationAddress?.takeIf { it.isNotBlank() }
            ?: "${business.latitude},${business.longitude}"
    // A phone with neither a maps app nor a browser: the address is on the page.
    openInMapsApp(MapsPlace.words(to))
}
