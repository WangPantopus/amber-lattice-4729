@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderHelpDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.theme.Spacing

/**
 * "What was missing?": chosen from what was brought, for a day after a sealed order was delivered. It is the note or the request every order
 * has, so who sees it, what happens then and the buttons are the server's.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MissingItemsSheet(
    order: BuyerOrderDto,
    help: OrderHelpDto,
    ui: OrderHelpUi,
    online: Boolean,
    viewModel: OrderHelpViewModel,
) {
    val sheet = rememberWaitingSheet(busy = ui.busy != null, onDismiss = viewModel::close)
    val asking = help.action(OrderHelpDto.ASK_REFUND)
    val ask = help.ask.takeIf { asking != null }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = commercePalette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("orderHelp.missing"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                "What was missing?",
                color = commercePalette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            Items(order, ui, viewModel)
            PantopusTextField(
                label = "Anything to add? (optional)",
                value = ui.own,
                onValueChange = viewModel::type,
                placeholder = "In your own words",
                enabled = ui.busy == null,
                minLines = 2,
                cursorAtEnd = true,
                fieldTestTag = "orderHelp.missing.words",
            )
            listOfNotNull(ask?.line, ask?.seenBy ?: "Only ${order.businessName} sees this", ask?.after, help.toldLine).forEach {
                Text(it, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
            }
            val problem = if (online) ui.problem else "You're offline. Nothing is sent until you press the button again."
            problem?.let {
                CommerceBanner(
                    it,
                    CommerceTone.Wait,
                    modifier = Modifier.testTag("orderHelp.missing.problem").semantics { liveRegion = LiveRegionMode.Assertive },
                )
            }
            val ready = online && ui.missing.values.any { it > 0 }
            asking?.let {
                CommerceButton(
                    it.label,
                    { viewModel.sendMissing(order.id, ask = true) },
                    loading = ui.busy == OrderHelpDto.ASK_REFUND,
                    enabled = ready && ui.busy == null,
                    minHeight = 54.dp,
                    modifier = Modifier.fillMaxWidth().testTag("orderHelp.missing.ask"),
                )
            }
            help.action(OrderHelpDto.TELL_SHOP)?.let {
                CommerceButton(
                    it.label,
                    { viewModel.sendMissing(order.id, ask = false) },
                    style = CommerceButtonStyle.Outline,
                    loading = ui.busy == OrderHelpDto.TELL_SHOP,
                    enabled = ready && ui.busy == null,
                    modifier = Modifier.fillMaxWidth().testTag("orderHelp.missing.tell"),
                )
            }
        }
    }
}

/** What was left out was never brought, and its money went back already. */
@Composable
private fun Items(
    order: BuyerOrderDto,
    ui: OrderHelpUi,
    viewModel: OrderHelpViewModel,
) {
    order.items.orEmpty().forEach { item ->
        val id = item.id ?: return@forEach
        val brought = order.delivery?.left(item) ?: item.quantity
        if (brought == 0) return@forEach
        OrderCountRow(
            item = item,
            detail = "$brought delivered",
            chosen = ui.missing[id] ?: 0,
            most = brought,
            word = "missing",
            changes = ui.busy == null,
        ) { viewModel.missing(id, it) }
    }
}
