@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.money

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.MoneyLineDto
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.shareText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** The owner screens' small uppercase section label, with an optional trailing action. */
@Composable
internal fun MoneySectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(top = 18.dp, bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title.uppercase(),
            color = PantopusColors.appTextSecondary,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.8.sp,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        if (actionLabel != null && onAction != null) {
            Text(
                text = actionLabel,
                color = PantopusColors.business,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clip(RoundedCornerShape(Radii.sm)).clickable(onClick = onAction).padding(Spacing.s1),
            )
        }
    }
}

/** A white rounded card, as the owner screens draw their groups. */
@Composable
internal fun MoneyCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        content = content,
    )
}

/** Equal-width choices in a sunken track; the chosen one is raised. */
@Composable
internal fun MoneySegmented(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    testTagPrefix: String = "money.segment",
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        options.forEachIndexed { index, option ->
            val active = index == selectedIndex
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(Radii.sm))
                        .background(if (active) PantopusColors.appSurface else PantopusColors.appSurfaceSunken)
                        .clickable(role = Role.Tab) { onSelect(index) }
                        .semantics { selected = active }
                        .testTag("$testTagPrefix.$index"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    option,
                    color = if (active) PantopusColors.business else PantopusColors.appTextSecondary,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold,
                    fontSize = 12.5.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = Spacing.s1, vertical = 6.dp),
                )
            }
        }
    }
}

/** A labelled switch row (Accept tips, the counter's tip). */
@Composable
internal fun MoneySwitchRow(
    title: String,
    subtitle: String?,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    testTag: String,
    enabled: Boolean = true,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            subtitle?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.sp) }
        }
        Switch(
            checked = checked,
            enabled = enabled,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.business, checkedThumbColor = Color.White),
            modifier = Modifier.testTag(testTag).semantics { contentDescription = title },
        )
    }
}

/** "Invoice", "Pay-link" or "Counter QR" beside a row. */
@Composable
internal fun KindBadge(kind: String?) {
    val (label, variant) =
        when (kind) {
            "pay_link" -> "Pay-link" to StatusChipVariant.Business
            "counter_qr" -> "Counter QR" to StatusChipVariant.Home
            else -> "Invoice" to StatusChipVariant.Neutral
        }
    StatusChip(text = label, variant = variant)
}

/** An invoice's status, in the colours the Invoices list uses. */
@Composable
internal fun InvoiceStatusChip(status: String) {
    val variant =
        when (status) {
            "paid" -> StatusChipVariant.Success
            "void" -> StatusChipVariant.ErrorVariant
            "overdue" -> StatusChipVariant.Warning
            "sent", "viewed", "partly_refunded" -> StatusChipVariant.Info
            else -> StatusChipVariant.Neutral
        }
    val label =
        when (status) {
            "sent" -> "Sent"
            "viewed" -> "Viewed"
            "paid" -> "Paid"
            "void" -> "Void"
            "overdue" -> "Overdue"
            else -> status.replace('_', ' ').replaceFirstChar(Char::uppercase)
        }
    StatusChip(text = label, variant = variant)
}

/** Where a payment's money is: paid out, on its way, held or refunded. */
@Composable
internal fun PayoutChip(payout: String?) {
    val (label, variant) =
        when (payout) {
            "paid_out" -> "Paid out" to StatusChipVariant.Success
            "disputed" -> "Disputed" to StatusChipVariant.Warning
            "refunded" -> "Refunded" to StatusChipVariant.Neutral
            else -> "On its way" to StatusChipVariant.Info
        }
    StatusChip(text = label, variant = variant)
}

/** Copy link and Share for a pay-link or the counter's link, with an optional "Show QR". */
@Composable
internal fun LinkActions(
    url: String,
    onCopied: () -> Unit,
    modifier: Modifier = Modifier,
    onShowQr: (() -> Unit)? = null,
    testTagPrefix: String = "money.link",
) {
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    Row(modifier = modifier, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        LinkActionButton(PantopusIcon.Copy, "Copy link", "$testTagPrefix.copy") {
            clipboard.setText(AnnotatedString(url))
            onCopied()
        }
        LinkActionButton(PantopusIcon.Share, "Share", "$testTagPrefix.share") { context.shareText(url, "Share payment link") }
        if (onShowQr != null) LinkActionButton(PantopusIcon.QrCode, "QR", "$testTagPrefix.qr", onShowQr)
    }
}

@Composable
private fun LinkActionButton(
    icon: PantopusIcon,
    label: String,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 36.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 6.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 14.dp, tint = PantopusColors.business)
        Text(label, color = PantopusColors.business, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** One of the server's money lines: its label and text, the total ones bold, deductions muted. */
@Composable
internal fun MoneyLineRow(
    line: MoneyLineDto,
    emphasized: Boolean = line.key in setOf("yours", "total", "paid"),
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).testTag("money.line.${line.key}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            line.label,
            color = if (line.cents < 0) PantopusColors.appTextSecondary else PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = if (emphasized) FontWeight.Bold else FontWeight.Normal,
            modifier = Modifier.weight(1f),
        )
        Text(
            line.text,
            color = if (line.cents < 0) PantopusColors.appTextSecondary else PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = if (emphasized) FontWeight.Bold else FontWeight.Normal,
        )
    }
}

/** A plain label / value row for the statement's tables. */
@Composable
internal fun MoneyValueRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    sub: String? = null,
    bold: Boolean = false,
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(label, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
            sub?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp) }
        }
        Text(value, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal)
    }
}
