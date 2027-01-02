@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "CyclomaticComplexMethod", "MatchingDeclarationName", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.LocationWordsDto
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
    /** Pickup on a later day; each is drawn only where the server has it. */
    val scheduling: Boolean,
    val daysAhead: Int,
    val noticeMinutes: Int,
    val windowMinutes: Int,
    /** Empty: no limit. */
    val perWindowText: String,
    /** People may ask for a table. */
    val tables: Boolean = true,
    /** Orders are brought out to the car, and where to park; drawn only where the server has it. */
    val car: Boolean = false,
    val parkAt: String = "",
    /** What each location says for itself; empty for a shop with one. */
    val places: List<LocationWordsDto> = emptyList(),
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
        scheduling = saved.scheduledPickupEnabled == true,
        daysAhead = saved.maxScheduleDays ?: DEFAULT_DAYS,
        noticeMinutes = saved.minScheduleLeadMinutes ?: DEFAULT_NOTICE,
        windowMinutes = saved.slotIntervalMinutes ?: DEFAULT_MINUTES,
        perWindowText = saved.maxOrdersPerSlot?.toString().orEmpty(),
        tables = saved.tableRequestsOff != true,
        car = saved.carSideEnabled == true,
        parkAt = saved.carSideInstructions.orEmpty(),
        places = saved.locationWords.orEmpty(),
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

    /** How many orders a pickup window takes; null for no limit. */
    val perWindow: Int? get() = perWindowText.trim().toIntOrNull()?.takeIf { it in 1..MAX_PER_WINDOW }

    val perWindowWrong: Boolean get() = perWindowText.isNotBlank() && perWindow == null

    val parkMissing: Boolean get() = car && parkAt.isBlank()

    val valid: Boolean
        get() =
            (!payAtPickup || capCents != null) && taxBps != null && (!sms || phoneDigits != null) && (!scheduling || !perWindowWrong) &&
                !parkMissing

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
            if (saved.scheduledPickupEnabled != null) {
                if (scheduling != before.scheduling) put("scheduled_pickup_enabled", scheduling)
                if (daysAhead != before.daysAhead) put("max_schedule_days", daysAhead)
                if (noticeMinutes != before.noticeMinutes) put("min_schedule_lead_minutes", noticeMinutes)
                if (windowMinutes != before.windowMinutes) put("slot_interval_minutes", windowMinutes)
                if (!perWindowWrong && perWindow != saved.maxOrdersPerSlot) put("max_orders_per_slot", perWindow)
            }
            if (saved.tableRequestsOff != null && tables != before.tables) put("table_requests_off", !tables)
            if (saved.carSideEnabled != null) {
                if (car != before.car) put("car_side_enabled", car)
                if (parkAt.trim() != before.parkAt.trim()) put("car_side_instructions", parkAt.trim().ifEmpty { null })
            }
            val texts = if (saved.carSideEnabled != null && car) LocationText.entries else listOf(LocationText.Come)
            wordsChanges(before.places, places, texts).takeIf { it.isNotEmpty() }?.let { put("location_words", it) }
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
        private const val DEFAULT_DAYS = 7
        private const val DEFAULT_NOTICE = 60
        private const val MAX_PER_WINDOW = 100

        fun percentText(bps: Int): String = BigDecimal.valueOf(bps.toLong(), 2).stripTrailingZeros().toPlainString()
    }
}

private val PREP_OPTIONS = listOf(5, 10, 15, 20, 30, 45, 60)
private val ACCEPT_OPTIONS = listOf(5, 10, 15, 30, 60)
private val DAYS_AHEAD_OPTIONS = listOf(1, 3, 7, 14)
private val NOTICE_OPTIONS = listOf(15, 30, 60, 120, 240, 1_440, 2_880, 4_320, 5_760)
private val WINDOW_OPTIONS = listOf(15, 30, 60)
private const val HOUR = 60
private const val DAY = 1_440

/** "45 min", "1 hour", "2 hours", "1 day". */
internal fun lengthWords(minutes: Int): String =
    when {
        minutes % DAY == 0 -> if (minutes == DAY) "1 day" else "${minutes / DAY} days"
        minutes % HOUR == 0 -> if (minutes == HOUR) "1 hour" else "${minutes / HOUR} hours"
        else -> "$minutes min"
    }

private const val MAX_INSTRUCTIONS = 300

/** How the business takes orders: what is on, how it is paid, how long it needs, and where the customer goes. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList") // the form's own, and one view model for each page it leads to
internal fun OrderSettingsSheet(
    saved: CommerceSettingsDto,
    saving: Boolean,
    error: String?,
    /** What differs from what is saved, by the server's names. */
    onSave: (Map<String, Any?>) -> Unit,
    onDismiss: () -> Unit,
    deliverySettings: DeliverySettingsViewModel = hiltViewModel(),
    shippingSettings: ShippingSettingsViewModel = hiltViewModel(),
    returnSettings: ReturnSettingsViewModel = hiltViewModel(),
) {
    val delivery by deliverySettings.ui.collectAsStateWithLifecycle()
    val shipping by shippingSettings.ui.collectAsStateWithLifecycle()
    val returns by returnSettings.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) {
        deliverySettings.look()
        shippingSettings.look()
        returnSettings.look()
    }
    var form by remember(saved) { mutableStateOf(OrderSettingsForm(saved)) }
    val canEdit = saved.canEdit == true
    val canEditMoney = canEdit && saved.canEditMoney == true
    val changes = form.changes(saved)
    OrdersSheetFrame(
        title = "Order settings",
        onDismiss = { if (!saving) onDismiss() },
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
                subtitle = payAtPickupWords(saved),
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
        if (saved.scheduledPickupEnabled != null) {
            CommerceCard(modifier = Modifier.testTag("businessOrders.settings.scheduled")) { ScheduledPickup(form, canEdit) { form = it } }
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
            if (saved.addressPrivate == true) {
                Text(
                    "Your street is private, so customers don't see it. Say here where to come, or send it in the chat " +
                        "once you accept an order. Anybody filling a bag can read this.",
                    color = commercePalette.textSecondary,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    modifier = Modifier.testTag("businessOrders.settings.addressPrivate"),
                )
            }
            LocationWords(LocationText.Come, form.instructions, form.places, canEdit) { form = form.copy(places = it) }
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
        if (saved.carSideEnabled != null) CarSideSetting(form, canEdit) { form = it }
        DeliverySettingsWayIn(delivery, onOpen = deliverySettings::open)
        ShippingSettingsWayIn(shipping, onOpen = shippingSettings::open)
        ReturnSettingsWayIn(returns, onOpen = returnSettings::open)
        // Here once somebody has turned them off (contract 15, section 6.4).
        if (saved.tableRequestsOff != null) {
            CommerceCard {
                MoneySwitchRow(
                    title = "Table requests",
                    subtitle = "People can ask you for a table. You see a first name and the group's size.",
                    checked = form.tables,
                    onCheckedChange = { form = form.copy(tables = it) },
                    testTag = "businessOrders.settings.tables",
                    enabled = canEdit,
                )
            }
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
                onClick = { onSave(changes) },
                loading = saving,
                enabled = form.valid && changes.isNotEmpty(),
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.settings.save"),
            )
        }
    }
    if (delivery.open) DeliverySettingsSheet(delivery, deliverySettings)
    if (shipping.open) ShippingSettingsSheet(shipping, shippingSettings)
    if (returns.open) ReturnSettingsSheet(returns, returnSettings)
}

/** Pickup on a later day: how far ahead, how much notice, how long each window is and how many orders it takes. */
@Composable
private fun ScheduledPickup(
    form: OrderSettingsForm,
    canEdit: Boolean,
    onChange: (OrderSettingsForm) -> Unit,
) {
    MoneySwitchRow(
        title = "Scheduled pickup",
        subtitle = "Customers can order for a later time, also while you're closed",
        checked = form.scheduling,
        onCheckedChange = { onChange(form.copy(scheduling = it)) },
        testTag = "businessOrders.settings.scheduling",
        enabled = canEdit,
    )
    if (!form.scheduling) return
    Text(
        "Pickup times follow your opening hours (Locations & Hours).",
        color = commercePalette.textSecondary,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    )
    SettingChips("How far ahead", DAYS_AHEAD_OPTIONS, form.daysAhead, canEdit, "days", { if (it == 1) "1 day" else "$it days" }) {
        onChange(form.copy(daysAhead = it))
    }
    SettingChips("Least notice you need", NOTICE_OPTIONS, form.noticeMinutes, canEdit, "notice", ::lengthWords) {
        onChange(form.copy(noticeMinutes = it))
    }
    SettingChips("Length of each pickup window", WINDOW_OPTIONS, form.windowMinutes, canEdit, "window", ::lengthWords) {
        onChange(form.copy(windowMinutes = it))
    }
    PantopusTextField(
        label = "Most orders in one window",
        value = form.perWindowText,
        onValueChange = { typed -> onChange(form.copy(perWindowText = typed.filter(Char::isDigit).take(MAX_PER_WINDOW_DIGITS))) },
        placeholder = "No limit",
        keyboardType = KeyboardType.Number,
        enabled = canEdit,
        state = if (form.perWindowWrong) PantopusFieldState.Error("Enter 1 to 100, or leave it empty.") else PantopusFieldState.Default,
        fieldTestTag = "businessOrders.settings.perWindow",
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SettingChips(
    label: String,
    options: List<Int>,
    chosen: Int,
    enabled: Boolean,
    tag: String,
    words: (Int) -> String,
    onChoose: (Int) -> Unit,
) {
    CommerceLabel(label)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        (options + chosen).distinct().sorted().forEach { option ->
            CommerceChip(
                text = words(option),
                selected = option == chosen,
                onClick = { onChoose(option) },
                enabled = enabled,
                modifier = Modifier.testTag("businessOrders.settings.$tag.$option"),
            )
        }
    }
}

private const val MAX_PER_WINDOW_DIGITS = 3

/** Who may pay at pickup, in the words the customer meets; without cards, only they can order. */
private fun payAtPickupWords(saved: CommerceSettingsDto): String {
    val who =
        when (saved.payAtPickupNeeds) {
            null -> return "For people signed in to Pantopus, paid at your counter"
            "phone_or_home" -> "phone number or home"
            else -> "home"
        }
    val words = "For people who confirmed their $who on Pantopus, paid at your counter."
    return if (saved.payoutReady == true) words else "$words Until card payments are set up, only they can order."
}
