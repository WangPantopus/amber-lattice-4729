@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.ReturnActionDto
import app.pantopus.android.data.api.models.orders.ShopReturnDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.compose.listing.ListingPhotoProcessor
import app.pantopus.android.ui.screens.crewday.rememberCrewDayCamera
import app.pantopus.android.ui.screens.orders.CommerceAmountRow
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.ReturnHeading
import app.pantopus.android.ui.screens.orders.ReturnPhotoButton
import app.pantopus.android.ui.screens.orders.ReturnPickRow
import app.pantopus.android.ui.screens.orders.ReturnProblem
import app.pantopus.android.ui.screens.orders.ReturnSentLines
import app.pantopus.android.ui.screens.orders.ReturnSmall
import app.pantopus.android.ui.screens.orders.ReturnWords
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The return on the counter's ticket: what the customer said, what would go back to them, and what can be done. */
@Composable
internal fun OrderReturnTicket(
    returned: ShopReturnDto,
    working: Boolean,
    actions: TicketReturnActions,
) {
    val title = returned.title ?: return
    CommerceCard(modifier = Modifier.testTag("businessOrders.return.${returned.state}")) {
        ReturnHeading(title)
        returned.line?.let { ReturnWords(it) }
        returned.words?.takeIf { it.isNotBlank() }?.let { ReturnWords("“$it”") }
        returned.items.orEmpty().forEach {
            CommerceAmountRow("${it.quantity ?: 1} × ${it.name.orEmpty()}", it.goodsText.orEmpty())
        }
        IfYouSayYes(returned)
        returned.facts.orEmpty().forEach { ReturnSmall(it) }
        returned.refundWords?.takeIf { it.isNotBlank() }?.let { ReturnWords("You wrote: “$it”") }
        returned.sent?.let { ReturnSentLines(it, "businessOrders.return.sent") }
        if (returned.hasPhoto == true) {
            ReturnPhotoButton("Your photo", "businessOrders.return.photo", actions.photo)
        }
        ReturnButtons(returned, working, actions)
    }
}

@Composable
private fun IfYouSayYes(returned: ShopReturnDto) {
    val amount = returned.refundText?.takeIf { returned.action(ReturnActionDto.ACCEPT) != null } ?: return
    returned.taxText?.let { CommerceAmountRow("Its tax", it) }
    CommerceAmountRow("If you say yes, you refund", amount, total = true)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReturnButtons(
    returned: ShopReturnDto,
    working: Boolean,
    actions: TicketReturnActions,
) = FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    returned.actions.orEmpty().forEach { action ->
        val tap =
            when (action.kind) {
                ReturnActionDto.ACCEPT -> actions.accept
                ReturnActionDto.DECLINE -> actions.sayNo
                ReturnActionDto.CAME_BACK -> actions.cameBack
                else -> null
            }
        tap?.let {
            CommerceButton(
                title = action.label.orEmpty(),
                onClick = it,
                style = styleOf(action),
                enabled = !working,
                modifier = Modifier.testTag("businessOrders.return.${action.kind}"),
            )
        }
    }
}

private fun styleOf(action: ReturnActionDto): CommerceButtonStyle =
    when {
        action.kind == ReturnActionDto.DECLINE || action.style == "danger" -> CommerceButtonStyle.Danger
        action.style == "filled" -> CommerceButtonStyle.Filled
        else -> CommerceButtonStyle.Outline
    }

/** "Say no" and "It came back", over the queue. */
@Composable
internal fun BusinessOrderReturnSheets(
    queue: BusinessOrdersUi,
    ui: OrderReturnAnswerUi,
    viewModel: BusinessOrderReturnViewModel,
) {
    val asked = ui.asked ?: return
    val online by viewModel.online.collectAsStateWithLifecycle()
    val order = queue.order(asked.orderId)
    val returned = order?.orderReturn
    val kind = if (asked.step == ReturnStep.SayNo) ReturnActionDto.DECLINE else ReturnActionDto.CAME_BACK
    val over = returned == null || returned.id != asked.returnId || returned.action(kind) == null
    val busy = asked.orderId in ui.working
    LaunchedEffect(over, busy) {
        if (over && !busy) viewModel.movedMeanwhile(order?.orderNumber ?: "This order")
    }
    if (order == null || returned == null || over) return
    when (asked.step) {
        ReturnStep.SayNo -> SayNoToReturn(order, ui, online, viewModel)
        ReturnStep.CameBack -> ReturnCameBackSheet(order, returned, ui, online, viewModel)
    }
}

@Composable
private fun SayNoToReturn(
    order: BusinessOrderDto,
    ui: OrderReturnAnswerUi,
    online: Boolean,
    viewModel: BusinessOrderReturnViewModel,
) {
    val busy = order.id in ui.working
    val name = nameOf(order).replaceFirstChar(Char::uppercase)
    OrdersSheetFrame(title = "Say no", onDismiss = viewModel::close, tag = "businessOrders.return.no", error = ui.problem, busy = busy) {
        PantopusTextField(
            label = "Why not?",
            value = ui.note,
            onValueChange = viewModel::note,
            enabled = !busy,
            minLines = 3,
            fieldTestTag = "businessOrders.return.no.note",
        )
        ReturnSmall("$name reads this.")
        CommerceButton(
            title = "Tell $name",
            onClick = { viewModel.sayNo(order) },
            style = CommerceButtonStyle.Danger,
            enabled = online && ui.note.isNotBlank(),
            loading = busy,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.return.no.send"),
        )
    }
}

@Composable
private fun ReturnCameBackSheet(
    order: BusinessOrderDto,
    returned: ShopReturnDto,
    ui: OrderReturnAnswerUi,
    online: Boolean,
    viewModel: BusinessOrderReturnViewModel,
) {
    val busy = order.id in ui.working
    val name = nameOf(order).replaceFirstChar(Char::uppercase)
    val all = returned.refundCents?.let { minOf(it, returned.maxRefundCents ?: it) }
    val cents = if (ui.part) ui.partCents(returned) else all
    val amount = cents?.let(MoneyText::money) ?: returned.refundText.takeIf { !ui.part }
    OrdersSheetFrame(
        title = "It came back",
        onDismiss = viewModel::close,
        tag = "businessOrders.return.back",
        error = ui.problem,
        busy = busy,
    ) {
        CommerceCard {
            ReturnHeading("How is it?")
            returned.conditions.orEmpty().forEach { condition ->
                val key = condition.key ?: return@forEach
                ReturnPickRow(
                    condition.words,
                    ui.condition == key,
                    "businessOrders.return.condition.$key",
                    { viewModel.condition(key) },
                    enabled = !busy,
                )
            }
        }
        if (returned.canRestock == true) Restock(returned, ui, viewModel)
        RefundChoice(returned, ui, busy, viewModel)
        CommerceCard {
            if (ui.part) {
                CommerceAmountRow(if (returned.taxText == null) "Paid for it" else "Paid for it, with tax", returned.refundText.orEmpty())
            } else {
                returned.items.orEmpty().forEach {
                    CommerceAmountRow("${it.quantity ?: 1} × ${it.name.orEmpty()}", it.goodsText.orEmpty())
                }
                returned.taxText?.let { CommerceAmountRow("Its tax", it) }
            }
            HorizontalDivider(color = commercePalette.borderSubtle)
            CommerceAmountRow("$name gets", amount.orEmpty(), total = true)
            returned.refundNote?.let { ReturnSmall(it) }
        }
        if (!online) ReturnSmall("You're offline. Nothing is sent until you press the button again.")
        CommerceButton(
            title = if (amount == null) "Refund" else "Refund $amount",
            onClick = { viewModel.cameBack(order) },
            enabled = online && ui.ready(returned),
            loading = busy,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.return.refund"),
        )
    }
}

@Composable
private fun Restock(
    returned: ShopReturnDto,
    ui: OrderReturnAnswerUi,
    viewModel: BusinessOrderReturnViewModel,
) = CommerceCard {
    ReturnHeading("Put it back on sale?")
    MoneySegmented(
        options = listOf(returned.restockText ?: "Yes", "No"),
        selectedIndex = ui.restock?.let { if (it) 0 else 1 } ?: -1,
        onSelect = { viewModel.restock(it == 0) },
        testTagPrefix = "businessOrders.return.restock",
    )
}

@Composable
private fun RefundChoice(
    returned: ShopReturnDto,
    ui: OrderReturnAnswerUi,
    busy: Boolean,
    viewModel: BusinessOrderReturnViewModel,
) = CommerceCard {
    ReturnHeading("Refund")
    MoneySegmented(
        options = listOf("All of it", "Part of it"),
        selectedIndex = if (ui.part) 1 else 0,
        onSelect = { if (!busy) viewModel.part(it == 1) },
        testTagPrefix = "businessOrders.return.part",
    )
    if (ui.part) {
        val tooMuch = ui.amount.isNotBlank() && ui.partCents(returned) == null
        PantopusTextField(
            label = returned.maxRefundText?.let { "How much? Up to $it" } ?: "How much?",
            value = ui.amount,
            onValueChange = viewModel::amount,
            enabled = !busy,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            fieldTestTag = "businessOrders.return.amount",
        )
        if (tooMuch) ReturnProblem(returned.maxRefundText?.let { "It can be up to $it." } ?: "Enter an amount you can refund.")
        PantopusTextField(
            label = "Why isn’t it all of it?",
            value = ui.note,
            onValueChange = viewModel::note,
            enabled = !busy,
            minLines = 2,
            fieldTestTag = "businessOrders.return.why",
        )
        CameBackPhoto(ui, busy, viewModel)
    }
}

/** "Add a photo (optional)": taken or chosen, made small and stripped of where it was taken. */
@Composable
private fun CameBackPhoto(
    ui: OrderReturnAnswerUi,
    busy: Boolean,
    viewModel: BusinessOrderReturnViewModel,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val camera =
        rememberCrewDayCamera { file ->
            scope.launch {
                val jpeg =
                    withContext(Dispatchers.IO) {
                        runCatching { ListingPhotoProcessor.uploadData(file.readBytes()) }.getOrNull().also { file.delete() }
                    }
                if (jpeg == null) viewModel.unreadable() else viewModel.photo(jpeg)
            }
        }
    val library =
        rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch {
                val jpeg =
                    withContext(Dispatchers.IO) {
                        runCatching {
                            context.contentResolver.openInputStream(uri)?.use { ListingPhotoProcessor.uploadData(it.readBytes()) }
                        }.getOrNull()
                    }
                if (jpeg == null) viewModel.unreadable() else viewModel.photo(jpeg)
            }
        }
    if (ui.photo != null) {
        ReturnWords("A photo is added.")
        CommerceButton(
            title = "Remove the photo",
            onClick = { viewModel.photo(null) },
            style = CommerceButtonStyle.Outline,
            enabled = !busy && !ui.photoSent,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.return.photo.remove"),
        )
        return
    }
    ReturnSmall("Add a photo (optional)")
    CommerceButton(
        title = "Take a photo",
        onClick = camera,
        style = CommerceButtonStyle.Outline,
        icon = PantopusIcon.Camera,
        enabled = !busy,
        minHeight = 44.dp,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.return.photo.take"),
    )
    CommerceButton(
        title = "Choose a photo",
        onClick = { library.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        style = CommerceButtonStyle.Outline,
        enabled = !busy,
        minHeight = 44.dp,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.return.photo.choose"),
    )
}
