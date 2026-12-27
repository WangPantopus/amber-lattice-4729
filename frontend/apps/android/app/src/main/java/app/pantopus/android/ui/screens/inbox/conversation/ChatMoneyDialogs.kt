@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.InvoiceRecipientDto
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.SendMoneySheet
import app.pantopus.android.ui.screens.businesses.money.SendMoneyViewModel
import app.pantopus.android.ui.screens.businesses.money.SendTab
import app.pantopus.android.ui.theme.PantopusColors

/**
 * "Send invoice" in a business's chat with a customer (money loop, Dec 3): the business's own send sheet over the chat,
 * on a named invoice with [customer] chosen. The card for the invoice reaches this chat from the server once it is sent.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatSendInvoiceSheet(
    businessId: String,
    customer: ChatInvoiceCustomer,
    onDismiss: () -> Unit,
    onOpenPayouts: () -> Unit,
    onNotice: (String) -> Unit,
    send: SendMoneyViewModel = hiltViewModel(key = "chatSendInvoice"),
) {
    val canOpenPayouts by send.boundCanOpenPayouts.collectAsStateWithLifecycle()
    LaunchedEffect(businessId, customer) {
        send.bind(businessId)
        send.open(
            SendTab.Named,
            prefill = InvoiceRecipientDto(id = customer.userId, name = customer.name, username = "", relation = "messaged"),
        )
    }
    LaunchedEffect(send) { send.sent.collect { onNotice(it) } }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        SendMoneySheet(
            viewModel = send,
            canOpenPayouts = canOpenPayouts,
            onOpenPayouts = onOpenPayouts,
            onDismiss = onDismiss,
            onCopied = { onNotice("Link copied.") },
        )
    }
}

/** Which of a money card's lasting actions is waiting for a yes. */
internal sealed interface MoneyConfirm {
    val invoiceId: String

    data class Decline(override val invoiceId: String) : MoneyConfirm

    data class Cancel(override val invoiceId: String) : MoneyConfirm

    data class Refund(override val invoiceId: String) : MoneyConfirm
}

@Composable
internal fun MoneyConfirmDialog(
    confirm: MoneyConfirm,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val (title, body, action) =
        when (confirm) {
            is MoneyConfirm.Decline -> Triple("Decline this request?", "They'll see that you declined it.", "Decline")
            is MoneyConfirm.Cancel -> Triple("Cancel this request?", "They won't be able to pay it any more.", "Cancel request")
            is MoneyConfirm.Refund ->
                Triple("Refund this payment?", "All of it goes back to their card. This can't be undone.", "Refund")
        }
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("chatMoneyCard.confirm"),
        title = { Text(title) },
        text = { Text(body) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("chatMoneyCard.confirm.yes")) { Text(action) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not now") } },
    )
}
