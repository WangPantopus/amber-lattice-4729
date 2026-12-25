@file:Suppress("MagicNumber", "LongMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.wallet

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.ui.components.QrCameraPreview
import app.pantopus.android.ui.screens.contentdetail.InvoiceDetailViewModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate

// Pay & Wallet's top (nav simplification spec 2.3): Pay · Request · Scan QR, always there, even at $0.00, and the
// "To pay" card while something waits: the first bills, each opening its own page to pay it, then the whole list. Each
// opens a flow the app already has: paying or asking a person happens in your chat with them (the money loop of
// December 3), what you owe is the To pay list, and a business's counter code or a pay link opens its checkout through
// the app's own link router.

/** What the trio and the card open. */
data class PayWalletActionRoutes(
    /** Pay someone: pick the person; their chat opens with its Pay sheet open. */
    val onPay: () -> Unit,
    /** Pay a business: find it (its page has its own Pay / Order), from the Pay choice's "A business". */
    val onPayBusiness: () -> Unit,
    /** Request money: pick the person; their chat opens with its Request money sheet open. */
    val onRequest: () -> Unit,
    /** What you owe: the To pay list. */
    val onOpenToPay: () -> Unit,
    /** One bill or request, by its id: its page, where it is paid. */
    val onOpenBill: (String) -> Unit,
)

/**
 * The trio and, while something is owed, the To pay card: [bills] by who, amount and Pay. Until they are read, or when
 * that read fails, the card is the one line [toPayCount] fills.
 */
@Composable
fun PayWalletActions(
    toPayCount: Int,
    bills: List<BusinessInvoiceDto>,
    routes: PayWalletActionRoutes,
    modifier: Modifier = Modifier,
    /** "pay" or "scan", asked for by a search ("pay someone"): what that button opens is up with the page, once. */
    opening: String? = null,
) {
    var scanning by remember { mutableStateOf(false) }
    var choosingPay by remember { mutableStateOf(false) }
    var hasOpened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (hasOpened) return@LaunchedEffect
        hasOpened = true
        choosingPay = opening == "pay"
        scanning = opening == "scan"
    }
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(top = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth()) {
            ActionTile(PantopusIcon.Send, "Pay", "payWallet.pay", Modifier.weight(1f)) { choosingPay = true }
            ActionTile(PantopusIcon.ReceiptText, "Request", "payWallet.request", Modifier.weight(1f), routes.onRequest)
            ActionTile(PantopusIcon.ScanLine, "Scan QR", "payWallet.scan", Modifier.weight(1f)) { scanning = true }
        }
        if (bills.isNotEmpty()) {
            ToPayBills(bills, routes)
        } else if (toPayCount > 0) {
            ToPayCard(toPayCount, routes.onOpenToPay)
        }
    }
    if (choosingPay) {
        PayChoiceSheet(
            onPerson = {
                choosingPay = false
                routes.onPay()
            },
            onBusiness = {
                choosingPay = false
                routes.onPayBusiness()
            },
            onDismiss = { choosingPay = false },
        )
    }
    if (scanning) {
        PayQrScannerDialog(
            onRoute = { link ->
                scanning = false
                DeepLinkRouter.handle(link)
            },
            onClose = { scanning = false },
        )
    }
}

/** Under the balance (spec 2.3): the saved cards, and the receipts of what was paid. Both open where they already live. */
@Composable
fun PayWalletLinks(
    onPaymentMethods: () -> Unit,
    onReceipts: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)),
    ) {
        LinkRow(PantopusIcon.CreditCard, "Payment methods", "payWallet.paymentMethods", onPaymentMethods)
        HorizontalDivider(color = PantopusColors.appBorderSubtle)
        LinkRow(PantopusIcon.ReceiptText, "Receipts", "payWallet.receipts", onReceipts)
    }
}

@Composable
private fun LinkRow(
    icon: PantopusIcon,
    title: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 52.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
        Text(
            title,
            color = PantopusColors.appText,
            fontSize = 14.5.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
private fun ActionTile(
    icon: PantopusIcon,
    label: String,
    tag: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Column(
        modifier =
            modifier
                .heightIn(min = 76.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(vertical = Spacing.s3)
                .testTag(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
    ) {
        Box(
            modifier = Modifier.size(36.dp).clip(CircleShape).background(PantopusColors.personalBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, strokeWidth = 2.2f, tint = PantopusColors.primary600)
        }
        Text(label, color = PantopusColors.appText, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
    }
}

/** Pay: a person (their chat's Pay sheet) or a business (find it; its page takes the payment). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PayChoiceSheet(
    onPerson: () -> Unit,
    onBusiness: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = PantopusColors.appSurface) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(bottom = Spacing.s6).testTag("payWallet.payChoice"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text("Pay", color = PantopusColors.appText, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            ChoiceRow(PantopusIcon.User, "A person", "Pick someone, then pay them in your chat", "payWallet.payChoice.person", onPerson)
            ChoiceRow(PantopusIcon.Store, "A business", "Find the business and pay on its page", "payWallet.payChoice.business", onBusiness)
        }
    }
}

@Composable
private fun ChoiceRow(
    icon: PantopusIcon,
    title: String,
    line: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 60.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(36.dp).clip(CircleShape).background(PantopusColors.personalBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(line, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

/** What the person was asked to pay: the first three (what is past due before the rest), then "See all N". */
@Composable
private fun ToPayBills(
    bills: List<BusinessInvoiceDto>,
    routes: PayWalletActionRoutes,
) {
    val first =
        remember(bills) {
            val today = LocalDate.now()
            bills.sortedByDescending { ReceivedInvoicesViewModel.isOverdue(it, today) }.take(BILLS_SHOWN)
        }
    Column(modifier = Modifier.fillMaxWidth().testTag("payWallet.toPay")) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "To pay",
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Text(
                if (bills.size > BILLS_SHOWN) "See all ${bills.size}" else "See all",
                color = PantopusColors.primary600,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Bold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.md))
                        .clickable(role = Role.Button, onClickLabel = "Open To pay", onClick = routes.onOpenToPay)
                        .heightIn(min = 48.dp)
                        .wrapContentHeight()
                        .padding(horizontal = Spacing.s2)
                        .testTag("payWallet.toPay.seeAll"),
            )
        }
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg)),
        ) {
            first.forEachIndexed { index, bill ->
                if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                BillRow(bill) { routes.onOpenBill(bill.id) }
            }
        }
    }
}

private const val BILLS_SHOWN = 3

/** Who asked and what it is for, the amount, and Pay: the bill's own page, where it is paid. */
@Composable
private fun BillRow(
    bill: BusinessInvoiceDto,
    onOpen: () -> Unit,
) {
    // What it is for when the bill says so: its note, else its only line.
    val what = (bill.memo ?: bill.lineItems.singleOrNull()?.description)?.trim()?.takeIf { it.isNotEmpty() }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onOpen)
                .heightIn(min = 60.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("payWallet.toPay.row"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            icon = if (bill.isPersonRequest) PantopusIcon.User else PantopusIcon.ReceiptText,
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.warningStrong,
        )
        Column(modifier = Modifier.weight(1f)) {
            Text(
                listOfNotNull(bill.askerName, what).joinToString(" · "),
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(InvoiceDetailViewModel.Projection.money(bill.totalCents), color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }
        Text(
            "Pay",
            color = PantopusColors.appTextInverse,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Bold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .padding(horizontal = Spacing.s4, vertical = 6.dp),
        )
    }
}

/** "1 bill to pay", or "N to pay", while the bills themselves aren't read: the To pay list, where each one is paid. */
@Composable
private fun ToPayCard(
    count: Int,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClickLabel = "Open To pay", onClick = onOpen)
                .heightIn(min = 52.dp)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("payWallet.toPay"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(PantopusColors.warning))
        Text(
            if (count == 1) "1 bill to pay" else "$count to pay",
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        Text("Pay", color = PantopusColors.warning, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.warning)
    }
}

/**
 * Scan QR: the camera reads a code on the device; a Pantopus link (a business's counter code, a pay link, a coupon or
 * a receipt link) opens where the app's link router sends it, anything else says so. The person allows the camera.
 */
@Composable
private fun PayQrScannerDialog(
    onRoute: (String) -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    var hasCamera by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    var locked by remember { mutableStateOf(false) }
    var notOurs by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { hasCamera = it }
    LaunchedEffect(Unit) { if (!hasCamera) permission.launch(Manifest.permission.CAMERA) }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("payWallet.scanner")) {
            Row(
                modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onClose, modifier = Modifier.testTag("payWallet.scanner.close")) {
                    PantopusIconImage(icon = PantopusIcon.X, contentDescription = "Close scanner", tint = PantopusColors.appText)
                }
                Text(
                    "Scan QR",
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appText,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f),
                )
                Spacer(modifier = Modifier.size(Spacing.s10 + Spacing.s2))
            }
            Box(modifier = Modifier.weight(1f).fillMaxWidth().background(Color.Black)) {
                if (hasCamera) {
                    QrCameraPreview(isPaused = locked) { payload ->
                        if (locked) return@QrCameraPreview
                        locked = true
                        if (DeepLinkRouter.canRoute(payload)) onRoute(payload) else notOurs = true
                    }
                } else {
                    Text(
                        "Camera access is off. Allow it to scan a business's counter code or a coupon.",
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextInverse,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.align(Alignment.Center).padding(Spacing.s5),
                    )
                }
                Column(
                    modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    Text(
                        if (notOurs) {
                            "This isn't a Pantopus code. Try a business's counter code or a coupon."
                        } else {
                            "Point your camera at a business's counter code, a pay link or a coupon."
                        },
                        style = PantopusTextStyle.caption,
                        color = PantopusColors.appTextInverse,
                        textAlign = TextAlign.Center,
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .background(Color.Black.copy(alpha = 0.55f))
                                .padding(Spacing.s3)
                                .testTag("payWallet.scanner.hint"),
                    )
                    if (notOurs) {
                        Button(
                            onClick = {
                                notOurs = false
                                locked = false
                            },
                            colors =
                                ButtonDefaults.buttonColors(
                                    containerColor = PantopusColors.primary600,
                                    contentColor = PantopusColors.appTextInverse,
                                ),
                            modifier = Modifier.padding(bottom = Spacing.s5).testTag("payWallet.scanner.again"),
                        ) { Text("Scan again", style = PantopusTextStyle.body) }
                    }
                }
            }
        }
    }
}
