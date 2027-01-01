@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.mail_offers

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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.QrCameraPreview
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Wave E: "Scan coupon" from the business home's header. The camera reads the customer's QR, or staff type the code
 * under it. A valid coupon shows what it is and asks before it is used up: what was spent is one tap, typed, or left out.
 * Why a coupon can't be used is said in the server's words, the same on every app.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScanCouponSheet(
    viewModel: ScanCouponViewModel,
    /** Whose counter this is; left out of the words when it isn't known. */
    businessName: String,
    onDismiss: () -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.reset() }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s5)
                    .padding(bottom = Spacing.s5)
                    .testTag("scanCoupon"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            when (val shown = state) {
                is ScanCouponUiState.Entry -> ScanEntry(shown, viewModel)
                is ScanCouponUiState.Confirm -> ScanConfirm(shown, businessName, viewModel)
                is ScanCouponUiState.Redeemed ->
                    ScanResult(
                        icon = PantopusIcon.CheckCircle,
                        tone = PantopusColors.success,
                        fill = PantopusColors.successBg,
                        headline = shown.result.headline.ifBlank { "Redeemed" },
                        body = "${shown.result.offer.name.ifBlank { "This coupon" }} is used up. The customer's screen now says Redeemed.",
                        testTag = "scanCoupon.redeemed",
                        onAgain = viewModel::reset,
                        onDone = onDismiss,
                    )
                is ScanCouponUiState.Refused -> ScanRefused(shown) { viewModel.goOn(shown.refusal) }
            }
        }
    }
}

@Composable
private fun ScanEntry(
    state: ScanCouponUiState.Entry,
    viewModel: ScanCouponViewModel,
) {
    val context = LocalContext.current
    var hasCamera by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    val askCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> hasCamera = granted }
    LaunchedEffect(Unit) { if (!hasCamera) askCamera.launch(Manifest.permission.CAMERA) }

    SheetTitle()
    Box(
        modifier =
            Modifier.fillMaxWidth().height(
                260.dp,
            ).clip(RoundedCornerShape(Radii.xl)).background(Color.Black).testTag("scanCoupon.camera"),
        contentAlignment = Alignment.Center,
    ) {
        if (hasCamera) {
            QrCameraPreview(isPaused = state.checking) { payload -> viewModel.onScanned(payload) }
        } else {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                modifier = Modifier.padding(Spacing.s5),
            ) {
                PantopusIconImage(PantopusIcon.Camera, contentDescription = null, tint = PantopusColors.appTextInverse)
                Text(
                    "Allow the camera to scan a customer's code, or type it below.",
                    color = PantopusColors.appTextInverse,
                    fontSize = 14.sp,
                    textAlign = TextAlign.Center,
                )
                Text(
                    "Allow camera",
                    color = PantopusColors.appTextInverse,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    modifier =
                        Modifier
                            .clip(RoundedCornerShape(Radii.pill))
                            .border(1.dp, PantopusColors.appTextInverse, RoundedCornerShape(Radii.pill))
                            .clickable(role = Role.Button) { askCamera.launch(Manifest.permission.CAMERA) }
                            .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                            .testTag("scanCoupon.allowCamera"),
                )
            }
        }
    }
    Text("Point the camera at the customer's Pantopus QR.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
    PantopusTextField(
        label = "Or type the code under it",
        value = state.code,
        onValueChange = viewModel::setCode,
        placeholder = "BO-7K9M-2P4X",
        keyboardOptions =
            KeyboardOptions(
                capitalization = KeyboardCapitalization.Characters,
                keyboardType = KeyboardType.Ascii,
                imeAction = ImeAction.Done,
            ),
        fieldTestTag = "scanCoupon.code",
    )
    state.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("scanCoupon.error")) }
    PrimaryButton(
        title = "Check code",
        onClick = viewModel::submitCode,
        isLoading = state.checking,
        isEnabled = !state.checking && state.code.isNotBlank(),
        modifier = Modifier.fillMaxWidth().testTag("scanCoupon.check"),
    )
}

/** Before the coupon is used up: what it is, what was spent in one tap or typed (or not at all), and "Use this coupon". */
@Composable
private fun ScanConfirm(
    state: ScanCouponUiState.Confirm,
    businessName: String,
    viewModel: ScanCouponViewModel,
) {
    val offer = state.coupon.offer
    SheetTitle()
    ResultsCard(Modifier.testTag("scanCoupon.offer")) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PantopusIconImage(PantopusIcon.Check, contentDescription = null, size = 20.dp, tint = PantopusColors.success)
            Text("This coupon is good", color = PantopusColors.success, fontSize = 17.sp, fontWeight = FontWeight.Bold)
        }
        Text(
            offer.name,
            color = PantopusColors.appText,
            fontSize = 19.sp,
            lineHeight = 24.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            listOfNotNull(
                "One use",
                MoneyText.dayLabel(offer.expiresAt)?.let { "through $it" },
                offer.minPurchaseText?.takeIf { it.isNotBlank() }?.let { "$it minimum" },
                businessName.takeIf { it.isNotBlank() && it != "Your business" }?.let { "for $it" },
            ).joinToString(" · "),
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )
    }
    val amounts = state.coupon.usualAmountsCents
    ResultsCard(Modifier.testTag("scanCoupon.spent")) {
        Text(
            "What did they spend, before the discount?",
            color = PantopusColors.appText,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        if (amounts.isNotEmpty()) Amounts(amounts, MoneyText.centsFromDollars(state.subtotal), viewModel::pickAmount)
        PantopusTextField(
            label = if (amounts.isEmpty()) "The amount" else "Exact amount",
            value = state.subtotal,
            onValueChange = viewModel::setSubtotal,
            placeholder = "0.00",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
            fieldTestTag = "scanCoupon.subtotal",
        )
        DiscountLine(state)
    }
    state.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("scanCoupon.confirmError")) }
    PrimaryButton(
        title = "Use this coupon",
        onClick = viewModel::redeem,
        isLoading = state.redeeming,
        isEnabled = !state.redeeming,
        modifier = Modifier.fillMaxWidth().testTag("scanCoupon.redeem"),
    )
    GhostButton(
        title = "Cancel, don’t use it",
        onClick = viewModel::reset,
        isEnabled = !state.redeeming,
        modifier = Modifier.fillMaxWidth().testTag("scanCoupon.cancel"),
    )
    NoteLine("info", "It works without an amount too. With one, your results are closer to the truth.${usualWords(amounts.size)}")
}

private fun usualWords(count: Int): String =
    when (count) {
        1 -> " The amount comes from your usual sales."
        2 -> " The two amounts come from your usual sales."
        3 -> " The three amounts come from your usual sales."
        else -> ""
    }

/** What this business usually sells for, one tap each; a second tap on one clears it. */
@Composable
private fun Amounts(
    amounts: List<Int>,
    picked: Int?,
    onPick: (Int) -> Unit,
) {
    val button: @Composable (Int, Modifier) -> Unit = { cents, modifier ->
        val on = picked == cents
        val shape = RoundedCornerShape(Radii.md)
        Box(
            contentAlignment = Alignment.Center,
            modifier =
                modifier
                    .clip(shape)
                    .background(if (on) PantopusColors.primary50 else PantopusColors.appSurface)
                    .border(if (on) 1.5.dp else 1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorderStrong, shape)
                    .selectable(selected = on, role = Role.RadioButton) { onPick(cents) }
                    .heightIn(min = 48.dp)
                    .testTag("scanCoupon.amount.${cents / 100}"),
        ) {
            Text(
                MoneyText.money(cents).removeSuffix(".00"),
                color = if (on) PantopusColors.primary600 else PantopusColors.appText,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
    if (hugeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) { amounts.forEach { button(it, Modifier.fillMaxWidth()) } }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) { amounts.forEach { button(it, Modifier.weight(1f)) } }
    }
}

/** What comes off the amount shown, why nothing does, or where it will show. */
@Composable
private fun DiscountLine(state: ScanCouponUiState.Confirm) {
    val discount = state.coupon.discount
    // A free item or a two-for-one names no price: the amount only counts the sale.
    val priced = state.coupon.offer.discountType.let { it == null || it == "percentage" || it == "fixed" }
    val (text, color) =
        when {
            state.pricing -> "Working out the discount…" to PantopusColors.appTextSecondary
            discount?.ok == true ->
                listOfNotNull(discount.discountText?.let { "$it off." }, discount.netText?.let { "They pay $it." }).joinToString(" ") to
                    PantopusColors.success
            discount != null ->
                (discount.refusal?.body ?: discount.text ?: "This coupon doesn’t apply to that amount.") to PantopusColors.warningStrong
            !priced -> "It counts the sale in your results." to PantopusColors.appTextSecondary
            state.coupon.usualAmountsCents.isEmpty() -> "Type it and the discount shows here." to PantopusColors.appTextSecondary
            else -> "Pick one and the discount shows here." to PantopusColors.appTextSecondary
        }
    Text(
        text,
        color = color,
        fontSize = if (discount?.ok == true) 15.sp else 13.sp,
        fontWeight = if (discount?.ok == true) FontWeight.SemiBold else FontWeight.Normal,
        modifier = Modifier.testTag("scanCoupon.discount"),
    )
}

/** Why the counter can't take it, in the server's words, and the one thing to do about it. */
@Composable
private fun ScanRefused(
    state: ScanCouponUiState.Refused,
    onGoOn: () -> Unit,
) {
    SheetTitle()
    ResultsCard(Modifier.testTag("scanCoupon.refused.${state.refusal.kind}")) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PantopusIconImage(
                PantopusIcon.X,
                contentDescription = null,
                size = 20.dp,
                tint = PantopusColors.error,
                modifier = Modifier.padding(top = 1.dp),
            )
            Text(
                state.refusal.title,
                color = PantopusColors.error,
                fontSize = 17.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() }.testTag("scanCoupon.result.headline"),
            )
        }
        Text(state.refusal.body, color = PantopusColors.appText, fontSize = 14.sp, lineHeight = 21.sp)
        GhostButton(
            title = state.refusal.button.ifBlank { "Scan another" },
            onClick = onGoOn,
            isLoading = state.checking,
            isEnabled = !state.checking,
            modifier = Modifier.fillMaxWidth().testTag("scanCoupon.goOn"),
        )
    }
}

@Composable
private fun SheetTitle() {
    Text(
        "Scan coupon",
        color = PantopusColors.appText,
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun ScanResult(
    icon: PantopusIcon,
    tone: Color,
    fill: Color,
    headline: String,
    body: String,
    testTag: String,
    onAgain: () -> Unit,
    onDone: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl2))
                .background(fill)
                .padding(vertical = Spacing.s8, horizontal = Spacing.s5)
                .testTag(testTag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon, contentDescription = null, size = 56.dp, tint = tone)
        Text(
            headline,
            color = tone,
            fontSize = 26.sp,
            fontWeight = FontWeight.Black,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() }.testTag("scanCoupon.result.headline"),
        )
        Text(body, color = PantopusColors.appText, fontSize = 14.sp, textAlign = TextAlign.Center)
    }
    PrimaryButton(title = "Scan another", onClick = onAgain, modifier = Modifier.fillMaxWidth().testTag("scanCoupon.again"))
    GhostButton(title = "Done", onClick = onDone, modifier = Modifier.fillMaxWidth().testTag("scanCoupon.done"))
}
