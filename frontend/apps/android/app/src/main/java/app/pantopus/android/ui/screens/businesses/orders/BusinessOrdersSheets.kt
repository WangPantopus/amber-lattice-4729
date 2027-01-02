@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import android.os.SystemClock
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.RewardBackDto
import app.pantopus.android.ui.components.PantopusCheckbox
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.catalog.CatalogSizeRestockDialog
import app.pantopus.android.ui.screens.businesses.catalog.OptionStockMenu
import app.pantopus.android.ui.screens.businesses.catalog.SizeStock
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Whichever sheet the orders screen has open. */
@Composable
internal fun BusinessOrdersSheets(
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    when (val sheet = ui.sheet) {
        null -> Unit
        OrdersSheet.Pause -> PauseSheet(ui, viewModel)
        OrdersSheet.Stock -> StockSheet(ui, viewModel)
        OrdersSheet.Orderable -> OrderableSheet(ui, viewModel)
        OrdersSheet.Settings ->
            ui.settings?.let { saved ->
                OrderSettingsSheet(
                    saved = saved,
                    saving = ui.savingSettings,
                    error = ui.sheetError,
                    onSave = { viewModel.saveSettings(it) },
                    onDismiss = { viewModel.open(null) },
                )
            }
        is OrdersSheet.Decline ->
            ui.order(sheet.orderId)?.let {
                ClosesOnceMoved(it, busy = it.id in ui.working, counted = it.refundedCents) { viewModel.movedMeanwhile(it) }
                DeclineSheet(it, ui, viewModel)
            }
        is OrdersSheet.Refund ->
            ui.order(sheet.orderId)?.let {
                // One that was sent, or is told apart already, looks after itself.
                ClosesOnceMoved(it, busy = it.id in ui.working || ui.refund != null) { viewModel.movedMeanwhile(it) }
                OrderRefundSheet(it, sheet.askId, ui, viewModel)
            }
        is OrdersSheet.SayNo -> ui.order(sheet.orderId)?.let { SayNoSheet(it, ui, viewModel) }
    }
}

/** The frame the orders sheets share: a title, its words, and what they hold. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OrdersSheetFrame(
    title: String,
    onDismiss: () -> Unit,
    tag: String,
    text: String? = null,
    error: String? = null,
    busy: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = commercePalette
    val sheet = rememberWaitingSheet(busy = busy, onDismiss = onDismiss)
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = palette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag(tag),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                title,
                color = palette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            text?.let { Text(it, color = palette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp) }
            content()
            error?.let { Refusal(it, Modifier.testTag("$tag.error")) }
        }
    }
}

/**
 * Why it wasn't done, at the end of the sheet: brought into sight and read out, so a refused tap doesn't look like nothing
 * happened. Each try takes the words away first, so the same ones come into sight again.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Refusal(
    words: String,
    modifier: Modifier = Modifier,
) {
    val place = remember { BringIntoViewRequester() }
    val view = LocalView.current
    LaunchedEffect(words) {
        withFrameNanos { }
        // A live region isn't read when it first comes up (components/Toast.kt), so the words are announced.
        view.announceForAccessibility(words)
        place.bringIntoView()
    }
    CommerceBanner(words, CommerceTone.Bad, modifier = modifier.bringIntoViewRequester(place))
}

@Composable
private fun PauseSheet(
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    OrdersSheetFrame(
        title = "Pause orders",
        text = "Your page says when you're back. Orders you already have aren't touched.",
        onDismiss = { viewModel.open(null) },
        tag = "businessOrders.pauseSheet",
        error = ui.sheetError,
    ) {
        listOf<Triple<String, Any, String>>(
            Triple("30 minutes", 30, "30"),
            Triple("1 hour", 60, "60"),
            Triple("Rest of today", "rest_of_day", "rest_of_day"),
        ).forEach { (label, minutes, key) ->
            CommerceButton(
                title = label,
                onClick = { viewModel.pauseOrders(minutes) },
                style = CommerceButtonStyle.Outline,
                enabled = !ui.savingSettings,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.pause.$key"),
            )
        }
    }
}

/** "86": one tap takes an item off the page, the map and any live Moment, and one puts it back. */
@Composable
private fun StockSheet(
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    val palette = commercePalette
    val rows = ui.stock.rows
    val error = ui.stock.error
    // The item whose sizes are asked for, in place of its switch.
    var restocking by remember { mutableStateOf<StockRow?>(null) }
    // For someone who may not change items: how often each item's sizes were asked one by one.
    var askSizes by remember { mutableStateOf(mapOf<String, Int>()) }
    restocking?.let { row ->
        row.counts?.let { counts ->
            CatalogSizeRestockDialog(row.name, counts, onDismiss = { restocking = null }) { sizes, done ->
                viewModel.restock(row.id, counts.groupId, sizes, done)
            }
        }
    }
    OrdersSheetFrame(
        title = "Sold out items",
        text = "One tap shows an item as sold out on your page, the map and your live Moments.",
        onDismiss = { viewModel.open(null) },
        tag = "businessOrders.stockSheet",
    ) {
        when {
            rows == null && error != null -> {
                Text(error, color = palette.down, fontSize = 14.sp)
                CommerceButton("Try again", viewModel::retryStock, style = CommerceButtonStyle.Outline, modifier = Modifier.fillMaxWidth())
            }
            rows == null ->
                repeat(
                    4,
                ) { Shimmer(width = 320.dp, height = 52.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
            rows.isEmpty() ->
                Text(
                    "Nothing here can be ordered yet. Add a product or menu item with a price to your catalog.",
                    color = palette.textSecondary,
                    fontSize = 14.sp,
                )
            else ->
                rows.forEachIndexed { index, row ->
                    if (index > 0) HorizontalDivider(color = palette.borderSubtle)
                    StockLine(row, working = row.id in ui.stock.working) {
                        when {
                            row.inStock || !row.asksBySize -> viewModel.setInStock(row.id, !row.inStock)
                            ui.editsItems == true -> restocking = row
                            else -> askSizes = askSizes + (row.id to (askSizes[row.id] ?: 0) + 1)
                        }
                    }
                    OptionStockMenu(
                        row.id,
                        row.name,
                        row.groups,
                        working = row.id in ui.stock.working,
                        sizes =
                            SizeStock(row.counts, askSizes[row.id] ?: 0) { count, seen, option ->
                                viewModel.countSize(row.id, option, count, seen)
                            },
                    ) { inStock, option ->
                        viewModel.setInStock(row.id, inStock, option)
                    }
                }
        }
    }
}

@Composable
private fun StockLine(
    row: StockRow,
    working: Boolean,
    onToggle: () -> Unit,
) {
    val palette = commercePalette
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CommerceThumb(imageUrl = null, icon = catalogKindIcon(row.kind), size = 36.dp)
        Column(modifier = Modifier.weight(1f)) {
            Text(row.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
            val line =
                listOfNotNull(
                    row.priceCents?.let(MoneyText::money),
                    row.left?.let { "$it left" },
                    row.provider?.let { "${providerName(it)} synced" },
                ).joinToString(" · ")
            if (line.isNotEmpty()) Text(line, color = palette.textSecondary, fontSize = 12.5.sp)
        }
        StockSwitch(name = row.name, inStock = row.inStock, working = working, tag = "businessOrders.stock.${row.id}", onToggle = onToggle)
    }
}

/** "In stock" or "Sold out": what it is now, and a tap for the other. Used in the queue and in the catalog. */
@Composable
fun StockSwitch(
    name: String,
    inStock: Boolean,
    working: Boolean,
    tag: String,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .heightIn(min = 44.dp)
                .clickable(
                    enabled = !working,
                    role = Role.Switch,
                    onClickLabel = if (inStock) "Mark $name sold out" else "Put $name back in stock",
                    onClick = onToggle,
                ).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (working) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), color = commercePalette.accent, strokeWidth = 2.dp)
        } else {
            CommercePill(if (inStock) "In stock" else "Sold out", if (inStock) CommerceTone.Good else CommerceTone.Bad)
        }
    }
}

/** Why, in the server's keys and the customer's words. */
private val DECLINE_REASONS =
    listOf("sold_out" to "Sold out", "too_busy" to "Too busy right now", "closing_soon" to "Closing soon", "other" to "Another reason")

/** What becomes of the money, and that the customer sees the reason. */
private fun declineWords(
    order: BusinessOrderDto,
    isNew: Boolean,
): String =
    when {
        isNew && order.isPrepaid && order.amountDueCents == 0 ->
            "What the customer's gift card or reward paid goes back to them. They see the reason you pick."
        isNew && order.isPrepaid && order.giftCard != null ->
            "The customer's card hold is let go, and what their gift card paid goes back to it. They see the reason you pick."
        isNew && order.isPrepaid -> "The customer's card hold is let go and nothing is charged. They see the reason you pick."
        isNew -> "Nothing has been paid. The customer sees the reason you pick."
        // One the shop brings or ships: what was left out is back already, and whoever is on the way with it hears of it.
        order.isPrepaid && order.isSent -> {
            val rest = MoneyText.money(order.totalCents - (order.refundedCents ?: 0))
            val money = if ((order.refundedCents ?: 0) > 0) "the rest of their money back, $rest" else "all of their money back"
            "The customer gets $money. They see the reason you pick.${order.toldToBringItBack}"
        }
        order.isPrepaid -> "The customer gets all of their money back. They see the reason you pick."
        else -> "Nothing has been paid yet. The customer sees the reason you pick."
    }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DeclineSheet(
    order: BusinessOrderDto,
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    val isNew = order.status == OrderStatus.PLACED
    var reason by rememberSaveable(order.id) { mutableStateOf("sold_out") }
    var note by rememberSaveable(order.id) { mutableStateOf("") }
    var gone by rememberSaveable(order.id) { mutableStateOf(emptyList<String>()) }
    val things = order.items.orEmpty().filter { it.catalogItemId != null }.distinctBy { it.catalogItemId }
    val working = order.id in ui.working
    OrdersSheetFrame(
        title = if (isNew) "Decline ${order.orderNumber}?" else "Cancel ${order.orderNumber}?",
        text = declineWords(order, isNew),
        onDismiss = { viewModel.open(null) },
        tag = "businessOrders.declineSheet",
        error = ui.sheetError,
        busy = working,
    ) {
        DECLINE_REASONS.forEach { (key, label) ->
            CommerceButton(
                title = label,
                onClick = { reason = key },
                style = if (reason == key) CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
                enabled = !working,
                minHeight = 44.dp,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.decline.$key"),
            )
        }
        if (reason == "sold_out" && things.size > 1) {
            CommerceLabel("What's sold out?")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                things.forEach { item ->
                    val id = item.catalogItemId.orEmpty()
                    CommerceChip(
                        text = item.name,
                        selected = id in gone,
                        onClick = { gone = if (id in gone) gone - id else gone + id },
                        enabled = !working,
                        modifier = Modifier.testTag("businessOrders.decline.item.$id"),
                    )
                }
            }
        }
        if (reason == "other") {
            PantopusTextField(
                label = "What should they know?",
                value = note,
                onValueChange = { note = it.take(MAX_NOTE) },
                placeholder = "Our oven is down today",
                fieldTestTag = "businessOrders.decline.note",
            )
        }
        CommerceButton(
            title = if (isNew) "Decline order" else "Cancel order",
            onClick = { viewModel.decline(order.id, reason, note, gone.takeIf { reason == "sold_out" }.orEmpty()) },
            style = CommerceButtonStyle.Danger,
            loading = working,
            enabled = reason != "other" || note.isNotBlank(),
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.decline.confirm"),
        )
    }
}

/** Where the money goes: a gift card that paid part of it gets its part back first, or as the server says it. */
private fun refundWords(order: BusinessOrderDto): String {
    val who = order.customer?.firstName ?: "the customer"
    val card = "the card $who paid with"
    return when {
        order.giftCard == null -> "It goes back to $card. This can't be undone."
        order.amountDueCents == 0 -> "It goes back on the gift card $who paid with. This can't be undone."
        order.giftCard?.refundText != null -> "${order.giftCard?.refundText} This can't be undone."
        else -> "It goes back on the gift card first, then to $card. This can't be undone."
    }
}

/** All that is left of one still to be brought or shipped, also typed as a part, ends it. What a gift card's part comes to only the server knows. */
private fun endsDelivery(
    order: BusinessOrderDto,
    cents: Int?,
    left: Int,
): String? {
    if (!order.isSent || order.status in OrderStatus.CLOSED || cents == null) return null
    return when {
        cents == left -> "This cancels the order."
        order.giftCard != null -> "If nothing more can go back after this, it cancels the order."
        else -> return null
    } + order.toldToBringItBack
}

/** What a request is about, where that is less than what is left: they chose what was missing from a sealed order. */
private fun BusinessOrderDto.askedPart(left: Int): Int? =
    refundAsk?.refund?.amountCents?.takeIf { delivery?.seal != null && it in 1 until left }

private val BusinessOrderDto.tip: String? get() = tipCents.takeIf { it > 0 }?.let(MoneyText::money)

private fun BusinessOrderDto.tooMuch(most: Int): String =
    if (tip == null) {
        "Only ${MoneyText.money(most)} is left to refund."
    } else {
        "A part can be up to ${MoneyText.money(most)}. To give the tip back too, choose “All of it”."
    }

/** All of it, the tip too, or a part up to [most]. */
@Suppress("LongParameterList")
@Composable
private fun RefundHowMuch(
    order: BusinessOrderDto,
    most: Int,
    part: Boolean,
    onPart: (Boolean) -> Unit,
    amount: String,
    onAmount: (String) -> Unit,
) {
    if (most > 0 || part) {
        MoneySegmented(
            options = listOf("All of it", "A part"),
            selectedIndex = if (part) 1 else 0,
            onSelect = { onPart(it == 1) },
            testTagPrefix = "businessOrders.refund.mode",
        )
    }
    if (!part) {
        order.tip?.let { RefundTip(if (most == 0) "Only the $it tip is left to go back." else "The $it tip goes back too.") }
        return
    }
    val tooMuch = (MoneyText.centsFromDollars(amount) ?: 0) > most
    PantopusTextField(
        label = "Amount to refund ($)",
        value = amount,
        onValueChange = onAmount,
        placeholder = "Up to ${MoneyText.money(most)}",
        state = if (tooMuch) PantopusFieldState.Error(order.tooMuch(most)) else PantopusFieldState.Default,
        keyboardType = KeyboardType.Decimal,
        fieldTestTag = "businessOrders.refund.amount",
    )
    if (!tooMuch) {
        val stays = order.tip?.let { " The $it tip stays with the business." }.orEmpty()
        RefundTip("Up to ${MoneyText.money(most)}.$stays")
    }
}

@Composable
private fun RefundTip(words: String) =
    Text(
        words,
        color = commercePalette.textSecondary,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        modifier = Modifier.testTag("businessOrders.refund.tip"),
    )

/** A refund of a paid order, all of it or a part, for whoever may move the business's money. */
@Composable
private fun OrderRefundSheet(
    order: BusinessOrderDto,
    askId: String?,
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    ui.refund?.let { step ->
        if (step is RefundStep.Moved) RefundMovedSheet(order, step, viewModel) else RefundStepSheet(order, step, ui, viewModel)
        return
    }
    val left = order.totalCents - (order.refundedCents ?: 0)
    // Another figure, another decision: nothing chosen for the last one stays.
    // A request about what was missing from a sealed order starts with its own amount.
    val asked = remember(order.id, ui.refundSeen) { order.takeIf { askId != null }?.askedPart(left) }
    var part by rememberSaveable(order.id, ui.refundSeen) { mutableStateOf(asked != null) }
    var amount by rememberSaveable(order.id, ui.refundSeen) { mutableStateOf(asked?.let(MoneyText::dollarsField).orEmpty()) }
    // Whether the punch-card reward they used comes back too. The line stays when a live message, which leaves it out, takes the order's place.
    var givesReward by rememberSaveable(order.id, ui.refundSeen) { mutableStateOf(true) }
    val used = remember(order.id, ui.refundSeen) { order.rewardBack }
    val working = order.id in ui.working
    // The most a part can be: what is left without the tip, which goes back only with all of it.
    val most = (left - order.tipCents).coerceAtLeast(0)
    val cents = if (part) MoneyText.centsFromDollars(amount)?.takeIf { it in 1..most } else left
    OrdersSheetFrame(
        title = "Refund ${order.orderNumber}",
        text = refundWords(order),
        onDismiss = { viewModel.open(null) },
        tag = "businessOrders.refundSheet",
        busy = working,
        error = ui.sheetError,
    ) {
        order.returnedNote?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("businessOrders.refund.returnedNote")) }
        RefundHowMuch(order, most, part, onPart = { part = it }, amount = amount, onAmount = { amount = it })
        // Asked only of a refund that brings back all there is.
        val reward = used?.takeIf { !part || (cents ?: 0) >= it.allBackCents }
        reward?.let { RewardLine(it, on = givesReward, enabled = !working) { on -> givesReward = on } }
        // "A full refund cancels this order."
        order.refundAsk?.refundNote?.takeIf { cents == left }?.let { CommerceBanner(it, CommerceTone.Wait) }
        endsDelivery(order, cents, left)?.let {
            CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("businessOrders.refund.endsDelivery"))
        }
        CommerceButton(
            title = if (cents != null) "Refund ${MoneyText.money(cents)}" else "Refund",
            onClick = { viewModel.refund(order.id, cents.takeIf { part }, askId, givesReward.takeIf { reward?.canGive == true }) },
            style = CommerceButtonStyle.Danger,
            loading = working,
            enabled = cents != null && cents > 0,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.refund.confirm"),
        )
    }
}

@Composable
private fun RewardLine(
    reward: RewardBackDto,
    on: Boolean,
    enabled: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Column {
        PantopusCheckbox(
            isChecked = on && reward.canGive,
            onCheckedChange = onChange,
            label = reward.title,
            enabled = enabled && reward.canGive,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.refund.reward"),
        )
        // Under the words, past the box.
        Text(
            reward.text,
            color = commercePalette.textSecondary,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            modifier = Modifier.padding(start = 22.dp + Spacing.s2),
        )
    }
}

/** Somebody else was faster: what was refunded, what is left, and the way to decide anew. No amount can be sent from here. */
@Composable
private fun RefundMovedSheet(
    order: BusinessOrderDto,
    step: RefundStep.Moved,
    viewModel: BusinessOrdersViewModel,
) {
    val left = order.totalCents - (order.refundedCents ?: 0)
    val cameAt = remember(step) { SystemClock.uptimeMillis() }
    OrdersSheetFrame(
        title = "Refund ${order.orderNumber}",
        onDismiss = { viewModel.open(null) },
        tag = "businessOrders.refundMoved",
    ) {
        // It comes where the form was, under the finger: a tap meant for "Refund" answers nothing.
        Column(
            modifier = Modifier.restsAfterAChange(step) { SystemClock.uptimeMillis() - cameAt < STEP_REST_MS },
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(
                modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(step.words, color = commercePalette.text, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    if (left > 0) "${MoneyText.money(left)} is left" else "Nothing is left to refund",
                    color = commercePalette.textSecondary,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
            if (left > 0) {
                CommerceButton(
                    title = "Start again",
                    onClick = { viewModel.refundAnew(order) },
                    modifier = Modifier.fillMaxWidth().testTag("businessOrders.refundMoved.again"),
                )
            }
            CommerceButton(
                title = "Close",
                onClick = { viewModel.open(null) },
                style = CommerceButtonStyle.Outline,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.refundMoved.close"),
            )
        }
    }
}

/** A refund whose answer never came, or whose request is gone: one question, in place of the form. */
@Composable
private fun RefundStepSheet(
    order: BusinessOrderDto,
    step: RefundStep,
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    val working = order.id in ui.working
    val unsure = step as? RefundStep.Unsure
    val gone = step as? RefundStep.Gone
    // "All of it" is sent without an amount: it was all that was left when the sheet opened, as its button said.
    val all = unsure?.sent?.expectedCents?.let { order.totalCents - it }
    val amount = (unsure?.sent?.amountCents ?: gone?.amountCents ?: all)?.let(MoneyText::money)
    val cameAt = remember(step) { SystemClock.uptimeMillis() }
    OrdersSheetFrame(
        title = "Refund ${order.orderNumber}",
        onDismiss = { if (!working) viewModel.open(null) },
        tag = "businessOrders.refundStep",
        busy = working,
        error = "Still no answer. Try again in a moment.".takeIf { unsure?.again == true && !working },
    ) {
        // The question comes where the button was: a second quick tap answers nothing.
        Column(
            modifier = Modifier.restsAfterAChange(step) { SystemClock.uptimeMillis() - cameAt < STEP_REST_MS },
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(
                modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    gone?.question?.title ?: "We couldn't tell if the refund${amount?.let { " of $it" }.orEmpty()} went through.",
                    color = commercePalette.text,
                    fontSize = 16.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                val line =
                    if (gone == null) {
                        "“Check and finish” makes sure it goes back, once. Nothing else can be refunded here before that."
                    } else {
                        listOfNotNull(amount?.let { "This refunds $it." }, gone.question.line).joinToString(" ")
                    }
                if (line.isNotEmpty()) Text(line, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
            }
            CommerceButton(
                title = gone?.question?.yes ?: "Check and finish",
                // Without the request that is gone; one already sent goes again as it was.
                onClick = {
                    viewModel.refund(order.id, gone?.amountCents ?: unsure?.sent?.amountCents, giveRewardBack = gone?.giveRewardBack)
                },
                style = CommerceButtonStyle.Danger,
                loading = working,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.refundStep.yes"),
            )
            CommerceButton(
                title = gone?.question?.no ?: "Close",
                onClick = { viewModel.open(null) },
                style = CommerceButtonStyle.Outline,
                enabled = !working,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.refundStep.no"),
            )
        }
    }
}

/** "We can't refund this": the customer reads the note, if there is one. */
@Composable
private fun SayNoSheet(
    order: BusinessOrderDto,
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    var note by rememberSaveable(order.id) { mutableStateOf("") }
    val working = order.id in ui.working
    val name = order.customer?.firstName?.takeIf { it.isNotBlank() } ?: "your customer"
    OrdersSheetFrame(
        title = order.refundAsk?.decline?.label ?: "We can't refund this",
        text = "Order ${order.orderNumber}",
        onDismiss = { if (!working) viewModel.open(null) },
        tag = "businessOrders.sayNoSheet",
        busy = working,
        error = ui.sheetError,
    ) {
        PantopusTextField(
            label = "Why not? (optional)",
            value = note,
            onValueChange = { note = it.take(MAX_NOTE) },
            minLines = 3,
            enabled = !working,
            fieldTestTag = "businessOrders.sayNo.note",
        )
        Text(
            "${name.replaceFirstChar(Char::uppercase)} reads this.",
            color = commercePalette.textSecondary,
            fontSize = 13.sp,
        )
        CommerceButton(
            title = "Tell $name",
            onClick = { viewModel.sayNo(order.id, note) },
            loading = working,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.sayNo.send"),
        )
    }
}

private const val MAX_NOTE = 200

/** A quick second tap was meant for the button before. */
private const val STEP_REST_MS = 600L
