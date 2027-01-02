@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.DeliverySlotDto
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Which of their homes a bag goes to, who it is for, how to find the door, and when. No street is typed: it is the home's own. What is
 * typed is kept in memory alone, goes to the server with this bag, and is gone when the bag closes.
 */
@Composable
internal fun DeliverTo(
    ui: StorefrontCheckoutUi,
    delivery: BagDelivery,
) {
    val state = ui.delivery
    val enabled = !ui.placing
    when {
        state.homes == null && state.homesFailed ->
            CommerceBanner(
                "We couldn’t load your homes.",
                CommerceTone.Bad,
                action = {
                    CommerceButton(
                        "Try again",
                        delivery::readHomes,
                        style = CommerceButtonStyle.Outline,
                        minHeight = 44.dp,
                        modifier = Modifier.testTag("checkout.delivery.homes.retry"),
                    )
                },
            )
        // Nothing is known of this store yet, and why is said below.
        state.homes.isNullOrEmpty() && ui.failed != null ->
            CommerceButton(
                "Pick it up instead",
                { delivery.getBy(BY_PICKUP) },
                style = CommerceButtonStyle.Outline,
                modifier = Modifier.fillMaxWidth().testTag("checkout.delivery.pickup"),
            )
        state.homes.isNullOrEmpty() ->
            Shimmer(width = 328.dp, height = 150.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
        else ->
            CommerceCard(modifier = Modifier.testTag("checkout.delivery")) {
                val home = state.home
                if (home == null) {
                    Homes(state, enabled, delivery::goTo)
                } else {
                    Chosen(state, home, enabled) { delivery.goTo(null) }
                    if (state.typing) Details(state, enabled, delivery) else ChangeDetails(state, enabled, delivery::startTyping)
                }
                if (state.isShipped) {
                    Leaves(ui.preview?.fulfillment?.leavesText)
                } else if (!state.typing) {
                    DeliveryTime(state, enabled, delivery)
                }
                Quiet("Only staff filling this order see the address. It’s erased 30 days after delivery.")
            }
    }
}

/** A shipped one has no time to choose: only when it leaves. */
@Composable
private fun Leaves(words: String?) {
    val palette = commercePalette
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("checkout.delivery.leaves")) {
        PantopusIconImage(icon = PantopusIcon.Clock, contentDescription = null, size = 16.dp, tint = palette.accent)
        Text(
            listOfNotNull(words?.let { "$it." }, "You’ll get tracking if the shop adds it.").joinToString(" "),
            color = palette.text,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )
    }
}

@Composable
private fun Quiet(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp, modifier = modifier)

@Composable
private fun Link(
    text: String,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    TextButton(
        onClick = onClick,
        enabled = enabled,
        contentPadding = PaddingValues(0.dp),
        modifier = Modifier.heightIn(min = 48.dp).testTag("checkout.delivery.$tag"),
    ) { Text(text, color = commercePalette.accent, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold) }
}

// ---- where ----

@Composable
private fun Homes(
    state: BagDeliveryUi,
    enabled: Boolean,
    onChoose: (BagHome) -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            if (state.isShipped) "Where to ship" else "Where to deliver",
            color = palette.text,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        state.homes.orEmpty().forEach { home ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(shape)
                        .border(1.dp, palette.border, shape)
                        .clickable(enabled = enabled, role = Role.Button) { onChoose(home) }
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                        .testTag("checkout.delivery.home"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(home.title, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                    Quiet(home.line)
                }
                PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
            }
        }
        Quiet(
            "They ${if (state.isShipped) "ship" else "bring"} orders to homes you’ve added in Pantopus." +
                if (state.hasWaitingHome) " One of yours isn’t confirmed yet." else "",
        )
    }
}

@Composable
private fun Chosen(
    state: BagDeliveryUi,
    home: BagHome,
    enabled: Boolean,
    onChange: () -> Unit,
) {
    val palette = commercePalette
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        PantopusIconImage(icon = PantopusIcon.Truck, contentDescription = null, size = 20.dp, tint = palette.accent)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
            Text(
                "${if (state.isShipped) "Ship" else "Deliver"} to ${home.title}",
                color = palette.text,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Bold,
            )
            Quiet(home.line)
            if (!state.typing && state.recipient.isNotEmpty()) Quiet(state.forWhom)
            state.refused?.takeIf { it.field == null }?.let {
                Text(
                    it.text,
                    color = palette.down,
                    fontSize = 13.sp,
                    lineHeight = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("checkout.delivery.refused"),
                )
            }
        }
        if (state.homes.orEmpty().size > 1 && !state.typing) Link("Change", enabled, "change", onChange)
    }
}

/** "For Ada Moss, (360) 555-0100. Blue door, ring twice". */
private val BagDeliveryUi.forWhom: String
    get() {
        val who = listOfNotNull(recipient, words(AddressField.Phone)?.let(::phoneWords)).joinToString(", ")
        return "For $who" + words(AddressField.WayIn)?.let { ". $it" }.orEmpty()
    }

/** "3605550100" as "(360) 555-0100"; what isn't a number of ten digits as it was typed. */
internal fun phoneWords(typed: String): String {
    val digits = typed.filter(Char::isDigit)
    val whole = digits.length == US_DIGITS + 1 && digits.startsWith("1")
    val own = if (whole) digits.drop(1) else digits
    if (own.length != US_DIGITS || (typed.startsWith("+") && !whole)) return typed
    return "(${own.take(AREA)}) ${own.drop(AREA).take(AREA)}-${own.drop(2 * AREA)}"
}

// ---- who it is for ----

@Composable
private fun ChangeDetails(
    state: BagDeliveryUi,
    enabled: Boolean,
    onType: () -> Unit,
) {
    val more = state.words(AddressField.Phone) != null || state.words(AddressField.WayIn) != null
    Link(if (more) "Change who it’s for or how to find you" else "Add how to find you", enabled, "details", onType)
}

@Composable
private fun Details(
    state: BagDeliveryUi,
    enabled: Boolean,
    delivery: BagDelivery,
) {
    val focus = LocalFocusManager.current
    val refused = state.refused?.field
    val wrong = remember { FocusRequester() }
    // What the server didn't take is the next thing to type in.
    LaunchedEffect(state.refused) { if (refused != null) wrong.requestFocus() }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        AddressField.entries.forEach { field ->
            PantopusTextField(
                label = field.label,
                value = state.draft[field].orEmpty(),
                onValueChange = { delivery.type(field, it) },
                placeholder = if (field == AddressField.WayIn) "Blue door, ring twice" else "",
                state = state.refused?.takeIf { it.field == field }?.text?.let(PantopusFieldState::Error) ?: PantopusFieldState.Default,
                keyboardType = if (field == AddressField.Phone) KeyboardType.Phone else KeyboardType.Text,
                fieldTestTag = "checkout.delivery.${field.key}",
                enabled = enabled,
                cursorAtEnd = true,
                modifier = if (field == refused) Modifier.focusRequester(wrong) else Modifier,
            )
        }
        CommerceButton(
            "Done",
            {
                focus.clearFocus()
                delivery.doneTyping()
            },
            style = CommerceButtonStyle.Outline,
            enabled = enabled,
            modifier = Modifier.fillMaxWidth().testTag("checkout.delivery.done"),
        )
    }
}

private val AddressField.label: String
    get() =
        when (this) {
            AddressField.Recipient -> "Who it is for"
            AddressField.Phone -> "Phone (optional)"
            AddressField.WayIn -> "How to find you (optional)"
        }

// ---- when ----

@Composable
private fun DeliveryTime(
    state: BagDeliveryUi,
    enabled: Boolean,
    delivery: BagDelivery,
) {
    val palette = commercePalette
    var choosing by remember { mutableStateOf(false) }
    val time = state.time
    state.timeProblem?.let {
        CommerceBanner(
            it,
            CommerceTone.Wait,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("checkout.delivery.time.lost"),
        )
    }
    when {
        time == null && state.timeProblem == null ->
            Shimmer(width = 300.dp, height = 48.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        time == null || choosing ->
            Times(state, enabled) {
                choosing = false
                delivery.pick(it)
            }
        else -> {
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(palette.accentBg)
                        .clickable(enabled = enabled, onClickLabel = "Choose another delivery time", role = Role.Button) { choosing = true }
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                        .testTag("checkout.delivery.time"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                PantopusIconImage(icon = PantopusIcon.CalendarClock, contentDescription = null, size = 17.dp, tint = palette.accent)
                Text(
                    time.text,
                    color = palette.text,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Text("Change", color = palette.accent, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            }
            time.orderByText?.let {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    PantopusIconImage(icon = PantopusIcon.Clock, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
                    Quiet("Order by $it.")
                }
            }
        }
    }
}

/** The times the shop brings orders in; a long list is drawn a few at a time. */
@Composable
private fun Times(
    state: BagDeliveryUi,
    enabled: Boolean,
    onPick: (DeliverySlotDto) -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    var all by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            "When",
            color = palette.text,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.selectableGroup()) {
            (if (all) state.times else state.times.take(TIMES_AT_ONCE)).forEach { slot ->
                val chosen = slot.startAt == state.time?.startAt
                Column(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clip(shape)
                            .background(if (chosen) palette.accentBg else palette.surface)
                            .border(1.dp, if (chosen) palette.accent else palette.border, shape)
                            .selectable(selected = chosen, enabled = enabled, role = Role.RadioButton) { onPick(slot) }
                            .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                            .testTag("checkout.delivery.slot.${slot.startAt}"),
                ) {
                    Text(slot.text, color = palette.text, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.SemiBold)
                    slot.orderByText?.let { Text("Order by $it", color = palette.textSecondary, fontSize = 12.5.sp) }
                }
            }
        }
        if (!all && state.times.size > TIMES_AT_ONCE) Link("More times", enabled, "moreTimes") { all = true }
    }
}

private const val TIMES_AT_ONCE = 4
private const val US_DIGITS = 10
private const val AREA = 3
