@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderHelpDto
import app.pantopus.android.data.api.models.orders.OrderHelpReasonDto
import app.pantopus.android.data.api.models.orders.ReturnActionDto
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.autopilot.FactRow
import app.pantopus.android.ui.screens.autopilot.MessageField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/**
 * On the order's page: "Something was wrong" while something can be said, else how it stands. The server's words, all of
 * them: "Refund requested" until the payment is confirmed, and only then "is coming back".
 */
@Composable
internal fun OrderHelp(
    order: BuyerOrderDto,
    viewModel: OrderHelpViewModel,
    /** The app's own feedback form, about this order. */
    onWrite: (about: String) -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var last by remember(order.id) { mutableStateOf(order.help) }
    LaunchedEffect(order.help) { order.help?.let { last = it } }
    // A read that came without it doesn't take away the sheet they are writing in.
    val help = order.help ?: last.takeIf { ui.step != null } ?: return
    val online by viewModel.online.collectAsStateWithLifecycle()
    val write = { onWrite("${help.action(OrderHelpDto.WRITE)?.about ?: "Order ${order.orderNumber}"}, ${order.businessName}") }
    if (help.isChoosing) {
        // Beside "Send something back" it says which of the two is meant.
        val beside = help.reasons.isNotEmpty() && order.returns?.action(ReturnActionDto.START) != null
        HelpButtons(help, help.toldLine ?: "Broken, missing or not what you ordered.".takeIf { beside }, viewModel::open, write)
    } else {
        HelpCard(order, help, ui, online, viewModel, write)
    }
    // Answered, or on its way back, while the choices were open: they don't come back by themselves.
    LaunchedEffect(help.isChoosing) { if (!help.isChoosing) viewModel.close() }
    HelpSheet(order, help, ui, online, viewModel, write)
}

@Composable
private fun HelpButtons(
    help: OrderHelpDto,
    line: String?,
    onOpen: () -> Unit,
    onWrite: () -> Unit,
) = Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
    if (help.reasons.isNotEmpty()) {
        CommerceButton(
            title = "Something was wrong",
            onClick = onOpen,
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.testTag("orderHelp.open"),
        )
    } else {
        // Nothing left to send to the shop.
        help.action(OrderHelpDto.WRITE)?.let {
            CommerceButton(it.label, onWrite, style = CommerceButtonStyle.Outline, modifier = Modifier.testTag("orderHelp.write"))
        }
    }
    line?.let { Text(it, color = commercePalette.textSecondary, fontSize = 13.sp) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList")
private fun HelpCard(
    order: BuyerOrderDto,
    help: OrderHelpDto,
    ui: OrderHelpUi,
    online: Boolean,
    viewModel: OrderHelpViewModel,
    onWrite: () -> Unit,
) {
    val palette = commercePalette
    val back = help.state in OrderHelpDto.MONEY_BACK
    CommerceCard(modifier = Modifier.testTag("orderHelp.${help.state}")) {
        Row(
            modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            if (!largestText) CareTile(PantopusIcon.CreditCard, if (back) CareTone.Home else CareTone.Amber, size = 44.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    help.title.orEmpty(),
                    color = palette.text,
                    fontSize = 18.sp,
                    lineHeight = 24.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                help.line?.let { Text(it, color = palette.textSecondary, fontSize = 15.sp, lineHeight = 21.sp) }
            }
        }
        help.facts.forEach { FactRow(DecisionFact(if (help.state == "asked") PantopusIcon.Clock else PantopusIcon.Info, it)) }
        ui.problem?.takeIf { ui.step == null }?.let { HelpProblem(it) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            help.action(OrderHelpDto.TAKE_BACK)?.let {
                CommerceButton(
                    title = it.label,
                    onClick = { viewModel.takeBack(order.id) },
                    style = CommerceButtonStyle.Outline,
                    enabled = online,
                    loading = ui.busy == OrderHelpDto.TAKE_BACK,
                    modifier = Modifier.testTag("orderHelp.takeBack"),
                )
            }
            help.action(OrderHelpDto.WRITE)?.let {
                CommerceButton(it.label, onWrite, style = CommerceButtonStyle.Outline, modifier = Modifier.testTag("orderHelp.write"))
            }
        }
    }
}

@Composable
private fun HelpProblem(words: String) =
    Text(
        words,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("orderHelp.problem"),
    )

private const val CLOSE = "close"
private const val BACK = "back"
private val MONEY_ICON = PantopusIcon.ReceiptText

@Composable
@Suppress("LongParameterList")
private fun HelpSheet(
    order: BuyerOrderDto,
    help: OrderHelpDto,
    ui: OrderHelpUi,
    online: Boolean,
    viewModel: OrderHelpViewModel,
    onWrite: () -> Unit,
) {
    when (val step = ui.step) {
        null -> Unit
        is OrderHelpStep.Told ->
            DecisionSheet(
                DecisionUi(
                    PantopusIcon.Check,
                    CareTone.Home,
                    step.title,
                    "Nothing else was asked.",
                    outlined = DecisionButton("Close", CLOSE),
                ),
                onButton = { viewModel.close() },
                onClose = viewModel::close,
            )
        OrderHelpStep.Why ->
            if (help.isChoosing) {
                DecisionSheet(
                    whyUi(order, help),
                    onButton = { button ->
                        when (button.key) {
                            CLOSE -> viewModel.close()
                            OrderHelpDto.WRITE -> {
                                viewModel.close()
                                onWrite()
                            }
                            help.itemsReason?.key -> viewModel.pickItems(button.key)
                            else -> viewModel.pick(button.key)
                        }
                    },
                    onClose = viewModel::close,
                )
            }
        is OrderHelpStep.Items -> if (help.isChoosing) MissingItemsSheet(order, help, ui, online, viewModel)
        is OrderHelpStep.Words -> {
            val reason = help.reasons.firstOrNull { it.key == step.reason }
            if (help.isChoosing && reason != null) WordsSheet(order, help, reason, ui, online, viewModel)
        }
    }
}

/** What was missing is chosen from the items: for a day after a sealed order was delivered. */
internal val OrderHelpDto.itemsReason: OrderHelpReasonDto? get() = reasons.firstOrNull { it.choosesItems }

/** "Oat cortado", or "Oat cortado and 2 more". */
private val BuyerOrderDto.thing: String
    get() {
        val first = items.orEmpty().firstOrNull() ?: return "Order $orderNumber"
        val name = if (first.quantity > 1) "${first.quantity}× ${first.name}" else first.name
        val more = items.orEmpty().size - 1
        return if (more > 0) "$name and $more more" else name
    }

private fun whyUi(
    order: BuyerOrderDto,
    help: OrderHelpDto,
) = DecisionUi(
    MONEY_ICON,
    CareTone.Amber,
    order.thing,
    order.receiptLine ?: listOf(order.businessName, order.total).joinToString(" · "),
    question = "Was something wrong?",
    choices = help.reasons.map { DecisionButton(it.label, it.key) },
    quiet =
        listOfNotNull(
            help.action(OrderHelpDto.WRITE)?.let { DecisionButton(it.label, OrderHelpDto.WRITE) },
            DecisionButton("Close", CLOSE),
        ),
)

/** The exact words the shop reads, then asking for the money, or only telling. */
@Composable
@Suppress("LongParameterList", "CyclomaticComplexMethod")
private fun WordsSheet(
    order: BuyerOrderDto,
    help: OrderHelpDto,
    reason: OrderHelpReasonDto,
    ui: OrderHelpUi,
    online: Boolean,
    viewModel: OrderHelpViewModel,
) {
    val asking = help.action(OrderHelpDto.ASK_REFUND)
    val telling = help.action(OrderHelpDto.TELL_SHOP)
    val ask = help.ask.takeIf { asking != null }
    val ready = online && (reason.words ?: ui.own).isNotBlank()

    fun button(
        label: String,
        key: String,
    ) = DecisionButton(
        if (ui.busy == key) "Sending…" else label,
        key,
        busy = ui.busy == key,
        enabled = ready && (ui.busy == null || ui.busy == key),
    )
    val tell = telling?.let { button(it.label, OrderHelpDto.TELL_SHOP) }
    val primary = if (ask != null && asking != null) button(asking.label, OrderHelpDto.ASK_REFUND) else tell
    DecisionSheet(
        DecisionUi(
            MONEY_ICON,
            CareTone.Amber,
            ask?.title ?: reason.label,
            ask?.line ?: help.line,
            message = reason.reads(ui.own),
            facts =
                listOfNotNull(
                    DecisionFact(PantopusIcon.Store, ask?.seenBy ?: "Only ${order.businessName} sees this", ask?.after),
                    help.toldLine?.let { DecisionFact(PantopusIcon.Info, it) },
                ),
            warning =
                when {
                    !online -> DecisionFact(PantopusIcon.WifiOff, "You're offline. Nothing is sent until you press the button again.")
                    else -> ui.problem?.let { DecisionFact(PantopusIcon.AlertCircle, it) }
                },
            primary = primary,
            quiet = listOfNotNull(tell.takeIf { ask != null }, DecisionButton("Back", BACK, enabled = ui.busy == null)),
            ifNothing = "If you do nothing, nothing is asked.".takeIf { ask != null },
        ),
        onButton = { button ->
            when (button.key) {
                OrderHelpDto.ASK_REFUND -> viewModel.send(order.id, reason, ask = true)
                OrderHelpDto.TELL_SHOP -> viewModel.send(order.id, reason, ask = false)
                else -> viewModel.back()
            }
        },
        onClose = viewModel::close,
        // "Something else": what the shop reads is what is typed here.
        picture = if (reason.hasField) ({ OwnWords(reason.question ?: "What was wrong?", ui, viewModel::type) }) else null,
        takesKeyboard = reason.hasField,
    )
}

private val OrderHelpReasonDto.hasField: Boolean get() = words == null || question != null

@Composable
private fun OwnWords(
    label: String,
    ui: OrderHelpUi,
    onChange: (String) -> Unit,
) = MessageField(
    label,
    ui.own,
    onChange,
    enabled = ui.busy == null,
    most = OrderHelpViewModel.MOST_WORDS,
    tag = "orderHelp.own",
)
