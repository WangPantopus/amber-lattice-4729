@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderShippingDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.ShippingState
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** A carrier the app doesn't name: the shop chose "Another carrier". */
private const val OTHER_CARRIER = "other"

private val SHIP_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

private fun shipDay(iso: String?): String? = commerceInstant(iso)?.atZone(ZoneId.systemDefault())?.format(SHIP_DAY)

private val OrderShippingDto.knownCarrier: String?
    get() = carrierName?.takeIf { carrier != OTHER_CARRIER && it.isNotBlank() }

/** Where a shipped order is, in a sentence. When it arrives isn't known, and isn't said. */
internal fun shippingSays(
    order: BuyerOrderDto,
    shipping: OrderShippingDto,
): String? {
    val shop = order.businessName
    return when {
        shipping.isCalledOff == true -> null
        order.status == OrderStatus.COMPLETED -> shipDay(shipping.deliveredAt)?.let { "It arrived $it." }
        shipping.state == ShippingState.OUT ->
            listOfNotNull(
                "$shop shipped it${shipDay(shipping.shippedAt)?.let { " $it" }.orEmpty()}.",
                shipping.knownCarrier?.let { "$it has it." },
            ).joinToString(" ")
        shipping.state == ShippingState.HERE && order.status in BEFORE_IT_LEFT && shipping.line == null ->
            listOfNotNull(shipping.leavesByText?.let { "$it." }, "You’ll hear when it ships.").joinToString(" ")
        else -> null
    }
}

private val BEFORE_IT_LEFT = setOf(OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY)

private val ENDED_UNSENT = setOf(OrderStatus.DECLINED, OrderStatus.EXPIRED, OrderStatus.CANCELLED)

/** The parcel: its carrier, its number and the carrier's own page for it; and, for whoever ordered it, whether it arrived. */
@Composable
internal fun OrderShippingCard(
    order: BuyerOrderDto,
    arriving: Boolean,
    onArrived: () -> Unit,
    /** Opens what can be done when it didn't come; null where there is nothing to say. */
    onMissing: (() -> Unit)?,
    onCopied: () -> Unit,
) {
    val shipping = order.shipping ?: return
    val sent = order.status !in ENDED_UNSENT && shipping.shippedAt != null
    val asks = shipping.canConfirm == true
    if (!sent && !asks) return
    CommerceCard(modifier = Modifier.testTag("orderTracker.shipping")) {
        if (sent) Parcel(order.businessName, shipping, onCopied)
        if (sent && asks) HorizontalDivider(color = commercePalette.borderSubtle)
        if (asks) DidItArrive(order.businessName, arriving, onArrived, onMissing)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Parcel(
    shop: String,
    shipping: OrderShippingDto,
    onCopied: () -> Unit,
) {
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val known = shipping.knownCarrier
    val number = shipping.trackingNumber?.takeIf { it.isNotBlank() }
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PantopusIconImage(icon = PantopusIcon.Package, contentDescription = null, size = 20.dp, tint = commercePalette.accent)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                known?.let { "$it tracking number" } ?: "Tracking number",
                color = commercePalette.textSecondary,
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
            )
            if (number != null) {
                ParcelWords(number, bold = true, modifier = Modifier.testTag("orderTracker.shipping.number"))
            } else {
                ParcelWords("$shop didn’t add one. Ask them if it takes too long.")
            }
        }
    }
    if (number == null) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        shipping.trackingUrl?.takeIf { it.startsWith("https://") }?.let { url ->
            CommerceButton(
                title = known?.let { "Track on $it" } ?: "Track it",
                onClick = { runCatching { links.openUri(url) } },
                style = CommerceButtonStyle.Outline,
                icon = PantopusIcon.ExternalLink,
                minHeight = 44.dp,
                modifier = Modifier.testTag("orderTracker.shipping.track"),
            )
        }
        CommerceButton(
            title = "Copy number",
            onClick = {
                context.copyTrackingNumber(number)
                onCopied()
            },
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.Copy,
            minHeight = 44.dp,
            modifier = Modifier.testTag("orderTracker.shipping.copy"),
        )
    }
}

@Composable
private fun ParcelWords(
    words: String,
    modifier: Modifier = Modifier,
    bold: Boolean = false,
) = Text(
    words,
    color = commercePalette.text,
    fontSize = 15.sp,
    lineHeight = 21.sp,
    fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
    modifier = modifier,
)

private fun Context.copyTrackingNumber(number: String) {
    getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Tracking number", number))
}

/** "Yes, it arrived" is asked once more: the shop is paid for it after that. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DidItArrive(
    shop: String,
    arriving: Boolean,
    onArrived: () -> Unit,
    onMissing: (() -> Unit)?,
) {
    var confirming by remember { mutableStateOf(false) }
    ParcelWords("Did it arrive?", bold = true, modifier = Modifier.semantics { heading() })
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CommerceButton(
            title = "Yes, it arrived",
            onClick = { confirming = true },
            loading = arriving,
            minHeight = 44.dp,
            modifier = Modifier.testTag("orderTracker.shipping.arrived"),
        )
        onMissing?.let {
            CommerceButton(
                title = "It didn’t arrive",
                onClick = it,
                style = CommerceButtonStyle.Outline,
                enabled = !arriving,
                minHeight = 44.dp,
                modifier = Modifier.testTag("orderTracker.shipping.missing"),
            )
        }
    }
    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text("Did everything arrive?") },
            text = { Text("$shop is paid 48 hours after this.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirming = false
                        onArrived()
                    },
                    modifier = Modifier.testTag("orderTracker.shipping.arrived.confirm"),
                ) { Text("Yes, it arrived") }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Not yet") } },
        )
    }
}
