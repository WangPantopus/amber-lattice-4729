@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.pay

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.businesses.MoneyLineDto
import app.pantopus.android.data.api.models.businesses.PaidReviewDto
import app.pantopus.android.data.api.models.businesses.PaidScreenDto
import app.pantopus.android.data.api.models.businesses.PayeeBusinessDto
import app.pantopus.android.data.api.models.reviews.ReviewableDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.receipts.ReceiptPdfs
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.shareFile
import app.pantopus.android.ui.screens.businesses.money.MoneyCard
import app.pantopus.android.ui.screens.businesses.money.MoneyLineRow
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.contentdetail.InvoiceTipSelector
import app.pantopus.android.ui.screens.contentdetail.InvoiceTipState
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import com.stripe.android.paymentsheet.rememberPaymentSheet
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Paying a business in the app, at its counter or by its payment link; then the green screen to show the staff. */
@Composable
fun PayCheckoutScreen(
    onBack: () -> Unit,
    onOpenChat: (GigOpenChatEvent) -> Unit,
    viewModel: PayCheckoutViewModel = hiltViewModel(),
    review: BusinessReviewViewModel = hiltViewModel(),
    receipts: ReceiptShareViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val sheet by viewModel.sheet.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val paymentSheet = rememberPaymentSheet { viewModel.onOutcome(StripePaymentSheets.checkoutOutcome(it)) }
    LaunchedEffect(Unit) { viewModel.chats.collect(onOpenChat) }
    LaunchedEffect(sheet) {
        val params = sheet ?: return@LaunchedEffect
        viewModel.sheetShown()
        paymentSheet.presentWithPaymentIntent(
            paymentIntentClientSecret = params.clientSecret.orEmpty(),
            configuration =
                StripePaymentSheets.paymentConfiguration(
                    context = context,
                    customerId = params.customerId,
                    ephemeralKey = params.ephemeralKey,
                    publishableKey = params.publishableKey,
                ),
        )
    }
    val paid = ui.paid
    val leave = {
        if (paid != null) viewModel.done()
        onBack()
    }
    BackHandler(onBack = leave)
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("payCheckout")) {
        ContentDetailTopBar(title = if (paid != null) "Paid" else "Pay", onBack = leave)
        val closed = ui.closed
        when {
            ui.loading ->
                Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    repeat(3) { Shimmer(width = 328.dp, height = 72.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
                }
            paid != null -> {
                PaidPage(
                    screen = paid,
                    ui = ui,
                    receipts = receipts,
                    review = { ReviewAsk(review, paid.problem?.businessUserId ?: ui.business?.id, paid.businessName, paid.review) },
                    onProblem = viewModel::reportProblem,
                    onDone = leave,
                    onPayAgain = viewModel::payAgain,
                )
            }
            closed != null ->
                EmptyState(
                    icon = PantopusIcon.CreditCard,
                    headline = ui.business?.name ?: "Payment",
                    subcopy = closed,
                    ctaTitle = "Try again".takeIf { ui.canRetry },
                    onCta = viewModel::load,
                    modifier = Modifier.testTag("payCheckout.closed"),
                )
            ui.unheard -> UnheardPage(ui, onCheck = viewModel::checkAgain)
            else -> PayPage(ui, viewModel)
        }
    }
    BusinessReviewSheetHost(review)
}

@Composable
private fun PayPage(
    ui: PayCheckoutUi,
    viewModel: PayCheckoutViewModel,
) {
    val focus = LocalFocusManager.current
    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier =
                Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .padding(vertical = Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(modifier = Modifier.padding(horizontal = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                ui.business?.let { PayeeCard(it) }
                if (ui.isCounter) {
                    MoneyCard {
                        PantopusTextField(
                            label = "Amount ($)",
                            value = ui.amountText,
                            onValueChange = viewModel::setAmount,
                            placeholder = "0.00",
                            keyboardType = KeyboardType.Decimal,
                            enabled = !ui.paying,
                            fieldTestTag = "payCheckout.amount",
                        )
                        PantopusTextField(
                            label = "What it's for (optional)",
                            value = ui.memo,
                            onValueChange = viewModel::setMemo,
                            enabled = !ui.paying,
                            fieldTestTag = "payCheckout.memo",
                        )
                    }
                }
                ui.linkMemo?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 13.sp) }
            }
            ui.tip?.let {
                InvoiceTipSelector(
                    state = it,
                    onSelect = viewModel::selectTip,
                    onCustomText = viewModel::setCustomTip,
                    onQuoteCustom = viewModel::quoteCustomTip,
                )
            }
            Column(modifier = Modifier.padding(horizontal = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                QuoteCard(ui)
            }
        }
        HorizontalDivider(color = PantopusColors.appBorder)
        // Beside the button, never under the fold.
        ui.error?.let { PayProblem(it, onRetry = viewModel::priceAgain.takeIf { ui.quote == null && !ui.quoting }) }
        PrimaryButton(
            title =
                when {
                    ui.checking -> "Checking your payment"
                    ui.chosen != null && ui.totalText != null -> "Pay ${ui.totalText}"
                    ui.tip != null -> "Choose a tip to continue"
                    else -> "Pay"
                },
            onClick = {
                focus.clearFocus()
                viewModel.pay()
            },
            isLoading = ui.paying || ui.checking,
            isEnabled = ui.canPay,
            modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(Spacing.s4).testTag("payCheckout.pay"),
        )
    }
}

/** Why it didn't go, above Pay; [onRetry] while there is no price to pay. */
@Composable
private fun PayProblem(
    text: String,
    onRetry: (() -> Unit)?,
) {
    Column(
        modifier =
            Modifier.fillMaxWidth().background(
                PantopusColors.appSurface,
            ).padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3),
    ) {
        Text(text, color = PantopusColors.error, fontSize = 13.5.sp, modifier = Modifier.testTag("payCheckout.error"))
        onRetry?.let { GhostButton(title = "Try again", onClick = it, modifier = Modifier.fillMaxWidth()) }
    }
}

/** Who is being paid. */
@Composable
private fun PayeeCard(business: PayeeBusinessDto) {
    MoneyCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Box(
                modifier = Modifier.size(44.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.businessBg),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Building2, contentDescription = null, size = 20.dp, tint = PantopusColors.business)
                business.logoUrl?.let { AsyncImage(model = it, contentDescription = null, modifier = Modifier.fillMaxSize()) }
            }
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Text(
                        business.name ?: "This business",
                        color = PantopusColors.appText,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (business.verified) {
                        PantopusIconImage(
                            icon = PantopusIcon.BadgeCheck,
                            contentDescription = "Verified",
                            size = 16.dp,
                            tint = PantopusColors.business,
                        )
                    }
                }
                business.place?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp) }
            }
        }
    }
}

/** The link's lines, then the server's own: a coupon, tax, the total. */
@Composable
private fun QuoteCard(ui: PayCheckoutUi) {
    val quote = ui.quote
    if (quote == null) {
        if (ui.quoting) Shimmer(width = 328.dp, height = 72.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        return
    }
    MoneyCard(modifier = Modifier.testTag("payCheckout.lines")) {
        ui.items.forEach { item ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(
                    if (item.quantity > 1) "${item.quantity} × ${item.description}" else item.description,
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    modifier = Modifier.weight(1f),
                )
                Text(item.amountText, color = PantopusColors.appText, fontSize = 14.sp)
            }
        }
        if (ui.items.isNotEmpty()) HorizontalDivider(color = PantopusColors.appBorderSubtle)
        linesOf(ui.tip, quote).forEach { MoneyLineRow(it) }
        quote.noFeeText?.takeIf { ui.tip == null }?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp) }
    }
}

/** The server's lines for what is chosen: a tip picked from its choices goes above the total, which then carries it. */
private fun linesOf(
    tip: InvoiceTipState?,
    quote: InvoicePayQuoteDto,
): List<MoneyLineDto> {
    tip?.customQuote?.let { return it.lines }
    val picked = tip?.tipText
    return quote.lines.flatMap { line ->
        when {
            line.key != "total" || tip == null -> listOf(line)
            picked == null -> listOf(line.copy(text = tip.totalText))
            else -> listOf(MoneyLineDto(key = "tip", label = "Tip", text = picked), line.copy(text = tip.totalText))
        }
    }
}

/** The card went through and the server hasn't said so: nothing is paid twice while it finds out. */
@Composable
private fun UnheardPage(
    ui: PayCheckoutUi,
    onCheck: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4).testTag("payCheckout.unheard"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ui.business?.let { PayeeCard(it) }
        MoneyCard {
            Text("We're checking your payment", color = PantopusColors.appText, fontSize = 16.sp, fontWeight = FontWeight.Bold)
            Text(
                "We haven't heard back from the bank yet. Please don't pay again: if your card went through, " +
                    "it shows here and in your receipts.",
                color = PantopusColors.appTextSecondary,
                fontSize = 14.sp,
            )
            PrimaryButton(title = "Check again", onClick = onCheck, isLoading = ui.checking, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** The green screen: what was paid, when and by whom, to show the staff; then the receipt and a review. */
@Composable
private fun PaidPage(
    screen: PaidScreenDto,
    ui: PayCheckoutUi,
    receipts: ReceiptShareViewModel,
    review: @Composable () -> Unit,
    onProblem: () -> Unit,
    onDone: () -> Unit,
    onPayAgain: () -> Unit,
) {
    val refunded = screen.state == "refunded"
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4).testTag("payCheckout.paid"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(if (refunded) PantopusColors.appTextSecondary else PantopusColors.success)
                    .padding(Spacing.s5),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.CheckCircle,
                contentDescription = null,
                size = 44.dp,
                tint = PantopusColors.appTextInverse,
            )
            PaidText(screen.amountText.ifBlank { "Paid" }, size = 28, bold = true)
            screen.businessName?.let { PaidText("to $it", size = 16) }
            screen.payer?.let { PaidText(it, size = 18, bold = true) }
            screen.paidText?.let { PaidText(it, size = 15) }
            if (!refunded) screen.showStaffText?.let { PaidText(it, size = 13) }
        }
        screen.refundedText?.let { Text(it, color = PantopusColors.appTextStrong, fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
        MoneyCard {
            screen.lines.forEach { MoneyLineRow(it) }
            val detail = listOfNotNull(screen.methodText, screen.reference?.let { "Reference $it" }).joinToString(" · ")
            if (detail.isNotBlank()) Text(detail, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp)
        }
        review()
        screen.invoiceId?.let { id -> ReceiptButton(ReceiptPdfs.invoice(id), "receipt-${screen.reference ?: id.take(8)}", receipts) }
        PrimaryButton(title = "Done", onClick = onDone, modifier = Modifier.fillMaxWidth().testTag("payCheckout.done"))
        if (ui.isCounter) {
            GhostButton(
                title = "Pay again",
                onClick = onPayAgain,
                modifier = Modifier.fillMaxWidth().testTag("payCheckout.payAgain"),
            )
        }
        screen.problem?.text?.let { words ->
            Text(
                words,
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button, onClick = onProblem)
                        .padding(Spacing.s3)
                        .testTag("payCheckout.problem"),
            )
        }
        ui.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.5.sp, modifier = Modifier.testTag("payCheckout.error")) }
    }
}

@Composable
private fun PaidText(
    text: String,
    size: Int,
    bold: Boolean = false,
) {
    Text(
        text,
        color = PantopusColors.appTextInverse,
        fontSize = size.sp,
        lineHeight = (size * 1.25f).sp,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Medium,
        textAlign = TextAlign.Center,
    )
}

/** Asks for a review of what was just paid, once: stars until it is posted, then thanks. [BusinessReviewSheetHost] shows the sheet. */
@Composable
internal fun ReviewAsk(
    review: BusinessReviewViewModel,
    businessId: String?,
    businessName: String?,
    asked: PaidReviewDto?,
) {
    var posted by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(review) { review.posted.collect { posted = true } }
    val post = asked?.takeIf { it.eligible }?.post
    when {
        posted || asked?.alreadyReviewed == true ->
            Text("Thanks for your review.", color = PantopusColors.appTextSecondary, fontSize = 13.5.sp)
        asked != null && post != null && businessId != null ->
            StarsAsk(prompt = asked.prompt ?: "How was ${businessName ?: "it"}?") { stars ->
                review.open(businessId, ReviewableDto(post, asked.prompt, asked.detailText, asked.paidCustomer), stars)
            }
    }
}

/** Five stars, none given yet; a tap opens the review with that many already given. */
@Composable
private fun StarsAsk(
    prompt: String,
    onPick: (Int) -> Unit,
) {
    MoneyCard(modifier = Modifier.testTag("payCheckout.review")) {
        Text(prompt, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            for (star in 1..5) {
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clickable(role = Role.Button) { onPick(star) }
                            .semantics { contentDescription = if (star == 1) "1 star" else "$star stars" }
                            .testTag("payCheckout.star.$star"),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Star,
                        contentDescription = null,
                        size = 28.dp,
                        tint = PantopusColors.appBorderStrong,
                    )
                }
            }
        }
    }
}

// ---- receipts ----

data class ReceiptShareUi(
    /** The paper being fetched, by its path. */
    val fetching: String? = null,
    val error: String? = null,
)

/** Fetches a receipt's PDF and hands it to the share sheet, wherever a receipt is shown. */
@HiltViewModel
class ReceiptShareViewModel
    @Inject
    constructor(
        private val pdfs: ReceiptPdfs,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(ReceiptShareUi())
        val ui: StateFlow<ReceiptShareUi> = _ui.asStateFlow()

        private val _ready = MutableStateFlow<Uri?>(null)

        /** A fetched PDF, until the share sheet has it. */
        val ready: StateFlow<Uri?> = _ready.asStateFlow()

        fun share(
            path: String,
            name: String,
        ) {
            if (_ui.value.fetching != null) return
            _ui.value = ReceiptShareUi(fetching = path)
            viewModelScope.launch {
                when (val result = pdfs.fetch(path, name)) {
                    is NetworkResult.Success -> {
                        _ready.value = result.data
                        _ui.value = ReceiptShareUi()
                    }
                    is NetworkResult.Failure -> _ui.value = ReceiptShareUi(error = ReceiptPdfs.message(result.error))
                }
            }
        }

        fun shared() {
            _ready.value = null
        }

        fun errorShown() = _ui.update { it.copy(error = null) }
    }

/** Hands each fetched PDF to the share sheet. Once on a screen that has [ReceiptButton]s or shares papers itself. */
@Composable
internal fun ReceiptShareHost(viewModel: ReceiptShareViewModel) {
    val ready by viewModel.ready.collectAsStateWithLifecycle()
    val context = LocalContext.current
    LaunchedEffect(ready) {
        val uri = ready ?: return@LaunchedEffect
        viewModel.shared()
        context.shareFile(uri, "application/pdf", "Share receipt")
    }
}

@Composable
private fun ReceiptButton(
    path: String,
    name: String,
    viewModel: ReceiptShareViewModel,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    ReceiptShareHost(viewModel)
    GhostButton(
        title = "Share receipt (PDF)",
        onClick = { viewModel.share(path, name) },
        isLoading = ui.fetching == path,
        modifier = Modifier.fillMaxWidth().testTag("payCheckout.receipt"),
    )
    ui.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp) }
}
