@file:Suppress("MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.inbox.conversation

import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.SupportLinkedText
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.quotes.QuoteBillSheet
import app.pantopus.android.ui.screens.businesses.quotes.QuoteBillViewModel
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheet
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetViewModel
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.PantopusColors
import com.stripe.android.paymentsheet.rememberPaymentSheet
import kotlinx.coroutines.launch
import java.time.OffsetDateTime

/** Which of a quote's lasting actions is waiting for a yes. */
internal sealed interface QuoteConfirm {
    val card: BusinessQuoteCardDto

    data class Accept(override val card: BusinessQuoteCardDto) : QuoteConfirm

    data class Decline(override val card: BusinessQuoteCardDto) : QuoteConfirm

    data class Withdraw(override val card: BusinessQuoteCardDto) : QuoteConfirm

    /** The customer's "Cancel job", on a job whose visit was unscheduled. */
    data class CancelJob(override val card: BusinessQuoteCardDto) : QuoteConfirm
}

/** What a chat's quotes have open over it: the quote sheet, the final bill or a question. */
@Stable
internal class ChatQuotesState(
    val viewModel: ChatQuotesViewModel,
) {
    /** The business's quote sheet is up: a new quote, or a change to this one. */
    var composing by mutableStateOf(false)
        private set
    var changing by mutableStateOf<BusinessQuoteCardDto?>(null)
        private set
    var billing by mutableStateOf<BusinessQuoteCardDto?>(null)
    var confirm by mutableStateOf<QuoteConfirm?>(null)

    /** "Book a visit" is choosing a day and time for this job. */
    var bookingVisit by mutableStateOf<BusinessQuoteCardDto?>(null)

    fun compose(change: BusinessQuoteCardDto? = null) {
        viewModel.closeDetail()
        changing = change
        composing = true
    }

    fun closeSheet() {
        composing = false
    }

    /** What the cards' buttons do. [busy] is the view model's, so a tap that is going through draws at once. */
    fun actions(
        busy: Set<String>,
        context: Context,
        onSeeNew: (String) -> Unit,
    ) = ChatQuoteCardActions(
        busy = busy,
        onOpen = viewModel::openDetail,
        // A deposit's card sheet is its own question; a plain yes asks first.
        onAccept = { card -> if (card.actions?.payDeposit == true) viewModel.accept(card) else confirm = QuoteConfirm.Accept(card) },
        onDecline = { confirm = QuoteConfirm.Decline(it) },
        onRevise = { compose(change = it) },
        onWithdraw = { confirm = QuoteConfirm.Withdraw(it) },
        onBill = { card ->
            viewModel.closeDetail()
            billing = card
        },
        onDone = viewModel::done,
        onCalendar = { context.addQuoteToCalendar(it) },
        onBookVisit = { card ->
            viewModel.closeDetail()
            bookingVisit = card
        },
        onCancelJob = { confirm = QuoteConfirm.CancelJob(it) },
        onSeeNew = { messageId ->
            viewModel.closeDetail()
            onSeeNew(messageId)
        },
    )
}

@Composable
internal fun rememberChatQuotes(viewModel: ChatQuotesViewModel = hiltViewModel(key = "chatQuotes")): ChatQuotesState =
    remember(viewModel) { ChatQuotesState(viewModel) }

/**
 * Everything a chat's quotes open over it, with the deposit's card sheet. [businessId] and [customer] are set in a
 * business's chat with a customer, read as the business. [onSent] runs after the server wrote something into the chat.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatQuotesOverlay(
    state: ChatQuotesState,
    businessId: String?,
    customer: ChatInvoiceCustomer?,
    actions: ChatQuoteCardActions,
    snackbar: SnackbarHostState,
    onSent: () -> Unit,
    onOpenPayouts: (String) -> Unit,
) {
    val viewModel = state.viewModel
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val sent by rememberUpdatedState(onSent)
    val hub by viewModel.hub.collectAsStateWithLifecycle()
    val canOpenPayouts by viewModel.canOpenPayouts.collectAsStateWithLifecycle()
    val detail by viewModel.detail.collectAsStateWithLifecycle()
    val paymentSheet = rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    // A refusal that says "Contact Pantopus support" is asked in a dialog, where those words can open support's mail.
    var supportNotice by remember { mutableStateOf<ChatQuoteEvent.Notice?>(null) }
    QuoteAsides(state = state, supportNotice = supportNotice, onSupportClosed = { supportNotice = null })
    LaunchedEffect(businessId) { businessId?.let(viewModel::bindBusiness) }
    LaunchedEffect(viewModel) {
        viewModel.events.collect { event ->
            when (event) {
                // Never hold up the next event for a line that is still on screen.
                is ChatQuoteEvent.Notice ->
                    if (event.supportUrl != null) supportNotice = event else scope.launch { snackbar.showNotice(event) }
                is ChatQuoteEvent.PresentCheckout ->
                    paymentSheet.presentWithPaymentIntent(
                        paymentIntentClientSecret = event.payment.clientSecret.orEmpty(),
                        configuration =
                            StripePaymentSheets.paymentConfiguration(
                                context = context,
                                customerId = event.payment.customerId,
                                ephemeralKey = event.payment.ephemeralKey,
                                publishableKey = event.payment.publishableKey,
                            ),
                    )
            }
        }
    }
    detail?.let { open ->
        ChatQuoteDetailSheet(open = open, actions = actions, onRetry = viewModel::retryDetail, onDismiss = viewModel::closeDetail)
    }
    if (state.composing && businessId != null && customer != null) {
        val sheet: QuoteSheetViewModel = hiltViewModel(key = "chatQuoteSheet")
        LaunchedEffect(businessId, customer, state.changing) {
            sheet.open(businessId, customer.userId, customer.name, change = state.changing)
        }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = state::closeSheet,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
        ) {
            QuoteSheet(
                viewModel = sheet,
                taxOffered = hub?.switches?.invoiceTips == true,
                canOpenPayouts = canOpenPayouts,
                onOpenPayouts = {
                    state.closeSheet()
                    onOpenPayouts(businessId)
                },
                onSent = {
                    state.closeSheet()
                    scope.launch { snackbar.showSnackbar("Quote sent.") }
                    sent()
                },
            )
        }
    }
    val bill = state.billing
    if (bill != null && businessId != null) {
        val sheet: QuoteBillViewModel = hiltViewModel(key = "chatQuoteBill")
        LaunchedEffect(businessId, bill.id) { sheet.open(businessId, bill) }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { state.billing = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
        ) {
            QuoteBillSheet(
                viewModel = sheet,
                canOpenPayouts = canOpenPayouts,
                onOpenPayouts = {
                    state.billing = null
                    onOpenPayouts(businessId)
                },
                onSent = {
                    state.billing = null
                    scope.launch { snackbar.showSnackbar("Bill sent.") }
                    sent()
                },
            )
        }
    }
    state.confirm?.let { confirm ->
        QuoteConfirmDialog(
            confirm = confirm,
            onDismiss = { state.confirm = null },
            onConfirm = { reason ->
                state.confirm = null
                when (confirm) {
                    is QuoteConfirm.Accept -> viewModel.accept(confirm.card)
                    is QuoteConfirm.Decline -> viewModel.decline(confirm.card, reason)
                    is QuoteConfirm.Withdraw -> viewModel.withdraw(confirm.card)
                    is QuoteConfirm.CancelJob -> viewModel.cancelJob(confirm.card)
                }
            },
        )
    }
}

/** A refund still on its way offers "Try again", which sends the same request; anything else is just said. */
private suspend fun SnackbarHostState.showNotice(event: ChatQuoteEvent.Notice) {
    val retry = event.retry
    if (retry == null) {
        showSnackbar(event.message)
        return
    }
    if (showSnackbar(event.message, actionLabel = "Try again", withDismissAction = true) == SnackbarResult.ActionPerformed) retry()
}

/** The support dialog for a refusal that names support, and Book a visit's day and time. */
@Composable
private fun QuoteAsides(
    state: ChatQuotesState,
    supportNotice: ChatQuoteEvent.Notice?,
    onSupportClosed: () -> Unit,
) {
    supportNotice?.let { notice ->
        AlertDialog(
            onDismissRequest = onSupportClosed,
            text = {
                SupportLinkedText(
                    text = notice.message,
                    supportUrl = notice.supportUrl,
                    style = TextStyle(fontSize = 15.sp),
                    color = PantopusColors.appText,
                )
            },
            confirmButton = { TextButton(onClick = onSupportClosed) { Text("OK") } },
            modifier = Modifier.testTag("chatQuoteCard.supportNotice"),
        )
    }
    state.bookingVisit?.let { card ->
        FutureDateTimePickerDialogs(
            initial = null,
            onPicked = {
                state.bookingVisit = null
                state.viewModel.bookVisit(card, it)
            },
            onDismiss = { state.bookingVisit = null },
        )
    }
}

@Composable
private fun QuoteConfirmDialog(
    confirm: QuoteConfirm,
    onDismiss: () -> Unit,
    onConfirm: (reason: String) -> Unit,
) {
    var reason by remember(confirm) { mutableStateOf("") }
    val total = confirm.card.totalText?.takeIf { it.isNotBlank() }
    val (title, yes, no) =
        when (confirm) {
            is QuoteConfirm.Accept ->
                Triple(total?.let { "Accept this quote for $it?" } ?: "Accept this quote?", "Accept", "Not yet")
            is QuoteConfirm.Decline -> Triple("Decline this quote?", "Decline", "Keep it")
            is QuoteConfirm.Withdraw ->
                if (confirm.card.cancelsTheJob) {
                    Triple("Cancel this job?", "Cancel the job", "Keep it")
                } else {
                    Triple("Withdraw this quote?", "Withdraw", "Keep it")
                }
            is QuoteConfirm.CancelJob -> Triple("Cancel this job?", "Cancel the job", "Keep it")
        }
        // What calling the job off gives back, in the server's words ("Priya gets $96.00 back.").
        val gives = confirm.card.cancelText?.takeIf { it.isNotBlank() && (confirm is QuoteConfirm.CancelJob || confirm.card.cancelsTheJob) }
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.closesKeyboardOnTapOrScroll().testTag("chatQuoteCard.confirm"),
        title = { Text(title) },
        text =
            if (gives != null && confirm !is QuoteConfirm.Decline) {
                { Text(gives) }
            } else if (confirm is QuoteConfirm.Decline) {
                {
                    PantopusTextField(
                        label = "Tell them why (optional)",
                        value = reason,
                        onValueChange = { reason = it.take(MAX_DECLINE_REASON) },
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        fieldTestTag = "chatQuoteCard.confirm.reason",
                    )
                }
            } else {
                null
            },
        confirmButton = {
            TextButton(onClick = { onConfirm(reason) }, modifier = Modifier.testTag("chatQuoteCard.confirm.yes")) { Text(yes) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(no) } },
    )
}

private const val MAX_DECLINE_REASON = 300

/** Adds the quote's visit to the person's own calendar, through their calendar app. */
private fun Context.addQuoteToCalendar(card: BusinessQuoteCardDto) {
    val start = card.startAt?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } ?: return
    val with = if (card.viewerIsBusiness) card.customer?.name else card.business?.name
    val intent =
        Intent(Intent.ACTION_INSERT)
            .setData(CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.Events.TITLE, listOfNotNull(card.title, with).joinToString(" · "))
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start.toEpochMilli())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    card.timeZone?.let { intent.putExtra(CalendarContract.Events.EVENT_TIMEZONE, it) }
    card.durationMin?.let { intent.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, start.plusSeconds(it * 60L).toEpochMilli()) }
    runCatching { startActivity(intent) }
}
