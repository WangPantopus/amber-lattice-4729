@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "CyclomaticComplexMethod", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import java.math.BigDecimal

/** The form's answers while the sheet is open; [changes] is only what differs from what is saved. */
internal data class OrderSettingsForm(
    val ordering: Boolean,
    val payAtPickup: Boolean,
    val capText: String,
    val prepaid: Boolean,
    val autoAccept: Boolean,
    val prepMinutes: Int,
    val acceptMinutes: Int,
    val taxText: String,
    val instructions: String,
    val sms: Boolean,
    val phone: String,
) {
    constructor(saved: CommerceSettingsDto) : this(
        ordering = saved.orderingEnabled,
        payAtPickup = saved.payAtPickupEnabled != false,
        capText = MoneyText.dollarsField(saved.payAtPickupCapCents ?: DEFAULT_CAP).removeSuffix(".00"),
        prepaid = saved.prepaidEnabled != false,
        autoAccept = saved.autoAcceptPrepaid == true,
        prepMinutes = saved.defaultPrepMinutes ?: DEFAULT_MINUTES,
        acceptMinutes = saved.acceptTimeoutMinutes ?: DEFAULT_MINUTES,
        taxText = percentText(saved.taxRateBps ?: 0),
        instructions = saved.pickupInstructions.orEmpty(),
        sms = saved.smsAlertEnabled == true,
        phone = saved.smsAlertPhone.orEmpty(),
    )

    val capCents: Int? get() = MoneyText.centsFromDollars(capText)?.takeIf { it in MIN_CAP..MAX_CAP }

    /** "8.5" percent is 850; null when it isn't a rate from 0 to 20. */
    val taxBps: Int?
        get() {
            val typed = taxText.trim().removeSuffix("%").trim().ifEmpty { "0" }
            val bps = runCatching { BigDecimal(typed).movePointRight(2).intValueExact() }.getOrNull()
            return bps?.takeIf { it in 0..MAX_TAX_BPS }
        }

    val phoneDigits: String? get() =
        phone.filter {
            it.isDigit() || it == '+'
        }.let { if (it.length == US_DIGITS) "+1$it" else it }.ifEmpty { null }

    val valid: Boolean get() = (!payAtPickup || capCents != null) && taxBps != null && (!sms || phoneDigits != null)

    fun changes(saved: CommerceSettingsDto): Map<String, Any?> {
        val before = OrderSettingsForm(saved)
        return buildMap {
            if (ordering != before.ordering) put("ordering_enabled", ordering)
            if (payAtPickup != before.payAtPickup) put("pay_at_pickup_enabled", payAtPickup)
            capCents?.takeIf { it != (saved.payAtPickupCapCents ?: DEFAULT_CAP) }?.let { put("pay_at_pickup_cap_cents", it) }
            if (prepMinutes != before.prepMinutes) put("default_prep_minutes", prepMinutes)
            if (acceptMinutes != before.acceptMinutes) put("accept_timeout_minutes", acceptMinutes)
            if (instructions.trim() != before.instructions.trim()) put("pickup_instructions", instructions.trim().ifEmpty { null })
            if (saved.canEditMoney == true) {
                if (prepaid != before.prepaid) put("prepaid_enabled", prepaid)
                if (autoAccept != before.autoAccept) put("auto_accept_prepaid", autoAccept)
                taxBps?.takeIf { it != (saved.taxRateBps ?: 0) }?.let { put("tax_rate_bps", it) }
            }
            if (saved.smsAlertAvailable == true) {
                if (phoneDigits != before.phoneDigits) put("sms_alert_phone_e164", phoneDigits)
                if (sms != before.sms) put("sms_alert_enabled", sms)
            }
        }
    }

    companion object {
        private const val DEFAULT_CAP = 5_000
        private const val DEFAULT_MINUTES = 15
        private const val MIN_CAP = 1_000
        private const val MAX_CAP = 20_000
        private const val MAX_TAX_BPS = 2_000
        private const val US_DIGITS = 10

        fun percentText(bps: Int): String = BigDecimal.valueOf(bps.toLong(), 2).stripTrailingZeros().toPlainString()
    }
}

private val PREP_OPTIONS = listOf(5, 10, 15, 20, 30, 45, 60)
private val ACCEPT_OPTIONS = listOf(5, 10, 15, 30, 60)
private const val MAX_INSTRUCTIONS = 300

/** How the business takes orders: what is on, how it is paid, how long it needs, and where the customer goes. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun OrderSettingsSheet(
    saved: CommerceSettingsDto,
    saving: Boolean,
    error: String?,
    viewModel: BusinessOrdersViewModel,
) {
    var form by remember(saved) { mutableStateOf(OrderSettingsForm(saved)) }
    val canEdit = saved.canEdit == true
    val canEditMoney = canEdit && saved.canEditMoney == true
    val changes = form.changes(saved)
    OrdersSheetFrame(
        title = "Order settings",
        onDismiss = { if (!saving) viewModel.open(null) },
        tag = "businessOrders.settings",
        error = error,
    ) {
        if (!canEdit) CommerceBanner("Only the owner or an admin can change these.", CommerceTone.Plain)
        CommerceCard {
            MoneySwitchRow(
                title = "Take pickup orders",
                subtitle = "Customers order from your page",
                checked = form.ordering,
                onCheckedChange = { form = form.copy(ordering = it) },
                testTag = "businessOrders.settings.ordering",
                enabled = canEdit,
            )
            HorizontalDivider(color = commercePalette.borderSubtle)
            MoneySwitchRow(
                title = "Pay at pickup",
                subtitle = "For people signed in to Pantopus, paid at your counter",
                checked = form.payAtPickup,
                onCheckedChange = { form = form.copy(payAtPickup = it) },
                testTag = "businessOrders.settings.payAtPickup",
                enabled = canEdit,
            )
            if (form.payAtPickup) {
                PantopusTextField(
                    label = "Largest pay-at-pickup order ($10 to $200)",
                    value = form.capText,
                    onValueChange = { form = form.copy(capText = it) },
                    keyboardType = KeyboardType.Decimal,
                    enabled = canEdit,
                    state = if (form.capCents == null) PantopusFieldState.Error("Enter $10 to $200.") else PantopusFieldState.Default,
                    fieldTestTag = "businessOrders.settings.cap",
                )
            }
            HorizontalDivider(color = commercePalette.borderSubtle)
            MoneySwitchRow(
                title = "Card and Google Pay",
                subtitle =
                    if (saved.payoutReady == true) {
                        "Charged only when you accept the order"
                    } else {
                        "Starts once your payouts are set up (Payments on your dashboard)"
                    },
                checked = form.prepaid,
                onCheckedChange = { form = form.copy(prepaid = it) },
                testTag = "businessOrders.settings.prepaid",
                enabled = canEditMoney,
            )
            if (form.prepaid && saved.payoutReady == true) {
                MoneySwitchRow(
                    title = "Accept paid orders for me",
                    subtitle = "Card orders skip the Accept button",
                    checked = form.autoAccept,
                    onCheckedChange = { form = form.copy(autoAccept = it) },
                    testTag = "businessOrders.settings.autoAccept",
                    enabled = canEditMoney,
                )
            }
        }
        CommerceCard {
            CommerceLabel("Usual prep time")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (PREP_OPTIONS + form.prepMinutes).distinct().sorted().forEach { minutes ->
                    CommerceChip(
                        text = "$minutes min",
                        selected = minutes == form.prepMinutes,
                        onClick = { form = form.copy(prepMinutes = minutes) },
                        enabled = canEdit,
                        modifier = Modifier.testTag("businessOrders.settings.prep.$minutes"),
                    )
                }
            }
            CommerceLabel("Time to accept an order")
            Text(
                "After this the order is cancelled and the customer's card hold is let go.",
                color = commercePalette.textSecondary,
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (ACCEPT_OPTIONS + form.acceptMinutes).distinct().sorted().forEach { minutes ->
                    CommerceChip(
                        text = "$minutes min",
                        selected = minutes == form.acceptMinutes,
                        onClick = { form = form.copy(acceptMinutes = minutes) },
                        enabled = canEdit,
                    )
                }
            }
        }
        CommerceCard {
            PantopusTextField(
                label = "Pickup instructions",
                value = form.instructions,
                onValueChange = { form = form.copy(instructions = it.take(MAX_INSTRUCTIONS)) },
                placeholder = "e.g. Walk straight to the left counter",
                enabled = canEdit,
                minLines = 2,
                fieldTestTag = "businessOrders.settings.instructions",
            )
            PantopusTextField(
                label = "Sales tax (%)",
                value = form.taxText,
                onValueChange = { form = form.copy(taxText = it) },
                placeholder = "8.5",
                keyboardType = KeyboardType.Decimal,
                enabled = canEditMoney,
                state = if (form.taxBps == null) PantopusFieldState.Error("Enter a rate from 0 to 20.") else PantopusFieldState.Default,
                fieldTestTag = "businessOrders.settings.tax",
            )
        }
        if (saved.smsAlertAvailable == true) {
            CommerceCard {
                MoneySwitchRow(
                    title = "Text me when an order waits",
                    subtitle = "If nobody answers within 2 minutes",
                    checked = form.sms,
                    onCheckedChange = { form = form.copy(sms = it) },
                    testTag = "businessOrders.settings.sms",
                    enabled = canEdit,
                )
                if (form.sms) {
                    PantopusTextField(
                        label = "Phone number to text",
                        value = form.phone,
                        onValueChange = { form = form.copy(phone = it) },
                        keyboardType = KeyboardType.Phone,
                        enabled = canEdit,
                        fieldTestTag = "businessOrders.settings.phone",
                    )
                }
            }
        }
        if (canEdit) {
            CommerceButton(
                title = "Save",
                onClick = { viewModel.saveSettings(changes) },
                loading = saving,
                enabled = form.valid && changes.isNotEmpty(),
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.settings.save"),
            )
        }
    }
}
