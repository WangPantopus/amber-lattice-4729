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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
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
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Wave E: "Scan coupon" from the business home's header. The camera reads the customer's QR, or staff type the code
 * under it. A valid coupon shows what it is and asks before it is used up, with room for the receipt subtotal; then
 * the result fills the sheet: redeemed, already redeemed, or expired.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScanCouponSheet(
    viewModel: ScanCouponViewModel,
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
                is ScanCouponUiState.Confirm -> ScanConfirm(shown, viewModel)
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
                is ScanCouponUiState.Refused ->
                    ScanResult(
                        icon = if (shown.amber) PantopusIcon.AlertTriangle else PantopusIcon.XCircle,
                        tone = if (shown.amber) PantopusColors.warmAmber else PantopusColors.error,
                        fill = if (shown.amber) PantopusColors.warmAmberBg else PantopusColors.errorBg,
                        headline = shown.headline,
                        body = shown.body,
                        testTag = if (shown.amber) "scanCoupon.alreadyRedeemed" else "scanCoupon.refused",
                        onAgain = viewModel::reset,
                        onDone = onDismiss,
                    )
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

    Text(
        "Scan coupon",
        color = PantopusColors.appText,
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.semantics { heading() },
    )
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

/** Before the coupon is used up: what it is, whether it is valid, the receipt subtotal if staff enter one, Redeem. */
@Composable
private fun ScanConfirm(
    state: ScanCouponUiState.Confirm,
    viewModel: ScanCouponViewModel,
) {
    val coupon = state.coupon
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        PantopusIconImage(PantopusIcon.ShieldCheck, contentDescription = null, size = 30.dp, tint = PantopusColors.success)
        Column {
            Text(
                coupon.offer.discountLabel?.takeIf { it.isNotBlank() } ?: "Coupon",
                color = PantopusColors.appText,
                fontSize = 22.sp,
                fontWeight = FontWeight.ExtraBold,
                modifier = Modifier.semantics { heading() }.testTag("scanCoupon.offer"),
            )
            // The server's name leads with the same label ("25% OFF · Your next bakery order"); it is said once.
            val name = coupon.offer.name.removePrefix("${coupon.offer.discountLabel.orEmpty()} · ")
            Text(name, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
        }
    }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        ConfirmLine("Status", coupon.stateText.ifBlank { "Valid · Single-use" }, PantopusColors.success)
        coupon.offer.minPurchaseText?.takeIf { it.isNotBlank() }?.let { ConfirmLine("Minimum purchase", it) }
    }
    PantopusTextField(
        label = "Receipt subtotal (optional)",
        value = state.subtotal,
        onValueChange = viewModel::setSubtotal,
        placeholder = "24.50",
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        fieldTestTag = "scanCoupon.subtotal",
    )
    Row(verticalAlignment = Alignment.CenterVertically) {
        val discount = coupon.discount
        Text(
            text =
                when {
                    discount == null -> "Enter it to see the discount and count this sale for the campaign."
                    discount.ok ->
                        listOfNotNull(
                            discount.discountText?.let { "$it off" },
                            discount.netText?.let { "customer pays $it" },
                        ).joinToString(" · ")
                    else -> discount.text ?: "This coupon doesn't apply to that subtotal."
                },
            color =
                if (discount?.ok == true) {
                    PantopusColors.success
                } else if (discount != null) {
                    PantopusColors.warningStrong
                } else {
                    PantopusColors.appTextSecondary
                },
            fontSize = 13.sp,
            fontWeight = if (discount?.ok == true) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.weight(1f).testTag("scanCoupon.discount"),
        )
        if (state.subtotal.isNotBlank()) {
            Text(
                if (state.pricing) "Working…" else "Work it out",
                color = PantopusColors.primary600,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .clickable(enabled = !state.pricing, role = Role.Button, onClick = viewModel::priceSubtotal)
                        .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                        .testTag("scanCoupon.price"),
            )
        }
    }
    state.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("scanCoupon.confirmError")) }
    PrimaryButton(
        title = "Redeem coupon",
        onClick = viewModel::redeem,
        isLoading = state.redeeming,
        isEnabled = !state.redeeming,
        modifier = Modifier.fillMaxWidth().testTag("scanCoupon.redeem"),
    )
    GhostButton(
        title = "Not now",
        onClick = viewModel::reset,
        isEnabled = !state.redeeming,
        modifier = Modifier.fillMaxWidth().testTag("scanCoupon.cancel"),
    )
    Text("Redeeming uses this coupon up. It can't be undone.", color = PantopusColors.appTextMuted, fontSize = 12.sp)
}

@Composable
private fun ConfirmLine(
    label: String,
    value: String,
    valueColor: Color = PantopusColors.appText,
) {
    Row {
        Text(label, color = PantopusColors.appTextSecondary, fontSize = 14.sp, modifier = Modifier.weight(1f))
        Text(value, color = valueColor, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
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
