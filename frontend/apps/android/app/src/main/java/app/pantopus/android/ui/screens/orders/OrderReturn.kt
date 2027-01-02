@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.security.SensitiveClipboard
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.BuyerReturnDto
import app.pantopus.android.data.api.models.orders.ReturnActionDto
import app.pantopus.android.data.api.models.orders.ReturnSendToDto
import app.pantopus.android.data.api.models.orders.ReturnState
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/**
 * On the order's page, for somebody who changed their mind: the way to send something back, how a return stands, and the
 * shop's rule. The server's words, all of them; nothing from a server without returns.
 */
@Composable
internal fun OrderReturn(
    order: BuyerOrderDto,
    viewModel: OrderReturnViewModel,
    /** The app's own feedback form, about this order. */
    onWrite: (about: String) -> Unit,
    onCopied: () -> Unit,
) {
    val returns = order.returns ?: return
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val about = returns.action(ReturnActionDto.WRITE)?.about ?: "Order ${order.orderNumber}"
    val noReturn = returns.state == null || returns.state in ReturnState.NONE
    val start = startOf(returns)
    val rule = ruleOf(returns)
    val hasCard = !noReturn && returns.title != null
    val problem = ui.problem?.takeIf { ui.sheet == null }
    if (hasCard || listOf(start, rule, problem).any { it != null }) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if (hasCard) {
                ReturnCard(order, returns, viewModel, ReturnCardExits({ onWrite("$about, ${order.businessName}") }, onCopied))
            }
            problem?.let { ReturnProblem(it) }
            start?.let {
                CommerceButton(
                    title = it.label.orEmpty(),
                    onClick = { viewModel.openBack(returns) },
                    style = CommerceButtonStyle.Outline,
                    modifier = Modifier.fillMaxWidth().testTag("orderReturn.open"),
                )
                it.line?.let { line -> Text(line, color = commercePalette.textSecondary, fontSize = 13.sp) }
            }
            rule?.let {
                CommerceCard(modifier = Modifier.testTag("orderReturn.rule")) { ReturnRuleWords(it, line = returns.line) }
            }
        }
    }
    ReturnSheets(order, returns, ui, online, viewModel)
}

/** What is open over the page; it closes by itself once it isn't offered any more. */
@Composable
private fun ReturnSheets(
    order: BuyerOrderDto,
    returns: BuyerReturnDto,
    ui: OrderReturnUi,
    online: Boolean,
    viewModel: OrderReturnViewModel,
) {
    val over =
        when (ui.sheet) {
            null -> false
            ReturnSheet.Back -> returns.choose == null
            ReturnSheet.Tracking -> returns.action(ReturnActionDto.SENT) == null
            ReturnSheet.Keep -> returns.action(ReturnActionDto.KEEP) == null
        }
    LaunchedEffect(over, ui.busy) { if (over) viewModel.gone() }
    if (over) return
    when (ui.sheet) {
        null -> Unit
        ReturnSheet.Back -> SendBackSheet(order, returns, ui, online, viewModel)
        ReturnSheet.Tracking -> TrackingSheet(order, returns, ui, online, viewModel)
        ReturnSheet.Keep -> KeepDialog(order, returns, ui, online, viewModel)
    }
}

/** "Send something back", where there is something to choose. */
private fun startOf(returns: BuyerReturnDto) = returns.action(ReturnActionDto.START)?.takeIf { returns.choose != null }

/** The shop's rule, while there is no return yet. */
private fun ruleOf(returns: BuyerReturnDto) = returns.rule?.takeIf { returns.state in ReturnState.NONE && !it.title.isNullOrBlank() }

private class ReturnCardExits(
    val write: () -> Unit,
    val copied: () -> Unit,
)

/** "Your return": how it stands, where it goes and what can be done. */
@Composable
private fun ReturnCard(
    order: BuyerOrderDto,
    returns: BuyerReturnDto,
    viewModel: OrderReturnViewModel,
    exits: ReturnCardExits,
) {
    CommerceCard(modifier = Modifier.testTag("orderReturn.card.${returns.state}")) {
        ReturnSmall("Your return")
        Column(
            modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            ReturnHeading(returns.title.orEmpty())
            returns.line?.let { ReturnWords(it) }
        }
        ReturnProgress(returns.progress.orEmpty())
        returns.items.orEmpty().forEach { ReturnWords("${it.quantity ?: 1} × ${it.name.orEmpty()}") }
        returns.sendTo?.let { SendTo(it, returns, exits.copied) }
        returns.facts.orEmpty().forEach { ReturnSmall(it) }
        returns.sent?.let { ReturnSentLines(it, "orderReturn.sent") }
        returns.refund?.words?.takeIf { it.isNotBlank() }?.let {
            HorizontalDivider(color = commercePalette.borderSubtle)
            ReturnHeading(if (returns.state == ReturnState.DECLINED) "Why ${order.businessName} said no" else "Why not all of it")
            ReturnWords("“$it”")
        }
        if (returns.hasPhoto == true) {
            ReturnPhotoButton("Photo from ${order.businessName}", "orderReturn.photo") { viewModel.photo(order.id) }
        }
        CardActions(returns, viewModel, exits.write)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CardActions(
    returns: BuyerReturnDto,
    viewModel: OrderReturnViewModel,
    onWrite: () -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        returns.actions.orEmpty().forEach { action ->
            val tap: (() -> Unit)? =
                when (action.kind) {
                    ReturnActionDto.SENT -> ({ viewModel.openTracking(returns) })
                    ReturnActionDto.KEEP -> viewModel::askKeep
                    ReturnActionDto.WRITE -> onWrite
                    else -> null
                }
            tap?.let {
                CommerceButton(
                    title = action.label.orEmpty(),
                    onClick = it,
                    style = if (action.style == "filled") CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
                    modifier = Modifier.testTag("orderReturn.${action.kind}"),
                )
            }
        }
    }
    returns.action(ReturnActionDto.WRITE)?.line?.let { ReturnSmall(it) }
}

@Composable
private fun SendTo(
    to: ReturnSendToDto,
    returns: BuyerReturnDto,
    onCopied: () -> Unit,
) {
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (to.name != null) {
            ReturnHeading(
                when {
                    returns.way == "in_person" -> "Bring it to"
                    returns.state == ReturnState.SENT -> "Sent to"
                    else -> "Send it to"
                },
            )
            ReturnWords(listOfNotNull(to.name, to.line1, to.line2).joinToString("\n"), Modifier.testTag("orderReturn.sendTo"))
        }
        to.words?.let { ReturnSmall(it) }
    }
    to.text?.takeIf { to.name != null && returns.state != ReturnState.SENT }?.let { text ->
        CommerceButton(
            title = "Copy address",
            onClick = {
                if (SensitiveClipboard.copy(context, "Return address", text)) onCopied()
            },
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.Copy,
            modifier = Modifier.fillMaxWidth().testTag("orderReturn.copy"),
        )
    }
}

@Composable
private fun KeepDialog(
    order: BuyerOrderDto,
    returns: BuyerReturnDto,
    ui: OrderReturnUi,
    online: Boolean,
    viewModel: OrderReturnViewModel,
) = AlertDialog(
    onDismissRequest = viewModel::close,
    title = { Text("Keep it?") },
    text = {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                if (returns.state == ReturnState.SENT) {
                    "You said you sent it. If you end the return, nothing is refunded."
                } else {
                    "Your return ends, and nothing is refunded."
                },
            )
            if (!online) ReturnSmall("You're offline.")
            ui.problem?.let { ReturnProblem(it) }
        }
    },
    confirmButton = {
        TextButton(
            onClick = { viewModel.keep(order.id) },
            enabled = online && !ui.busy,
            modifier = Modifier.testTag("orderReturn.keep.yes"),
        ) { Text(if (ui.busy) "Sending…" else "I'm keeping it") }
    },
    dismissButton = { TextButton(onClick = viewModel::close, enabled = !ui.busy) { Text("Back") } },
)
