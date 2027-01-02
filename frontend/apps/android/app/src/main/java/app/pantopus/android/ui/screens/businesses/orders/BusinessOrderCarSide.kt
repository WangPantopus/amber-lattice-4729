@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

private const val MAX_PARK_AT = 300

/** On the ticket: the order goes out to a car, and once its customer said they are there, what to look for. */
@Composable
internal fun TicketCarSide(order: BusinessOrderDto) {
    val side = order.carSide?.takeIf { order.status !in OrderStatus.CLOSED } ?: return
    val at = side.hereAt
    if (at != null) {
        val name = order.customer?.firstName?.takeIf { it.isNotBlank() } ?: "Your customer"
        CommerceBanner(
            title = "$name is here, in the car" + (clockWords(at)?.let { " · $it" } ?: ""),
            text = "Look for: ${side.word.orEmpty()}",
            tone = CommerceTone.Good,
            // Somebody is at the door: it is read out as it comes.
            modifier = Modifier.testTag("businessOrders.ticket.car").semantics { liveRegion = LiveRegionMode.Polite },
        )
        return
    }
    Row(
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.ticket.car"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Car, contentDescription = null, size = 18.dp, tint = commercePalette.accent)
        Text(
            "Bring it out to the car. They tap “I'm here” when they arrive.",
            color = commercePalette.text,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/** Whoever waits in a car comes first, the longest waiting at the top; the others stay as they were. */
internal fun carsFirst(orders: List<BusinessOrderDto>): List<BusinessOrderDto> {
    val (waiting, others) = orders.partition { it.carSide?.hereAt != null }
    return waiting.sortedBy { it.carSide?.hereAt } + others
}

/** " · 1 in a car", beside "Ready", while somebody waits there. */
internal fun BusinessOrdersUi.inCarWords(tab: OrdersQueueTab): String {
    val waiting = if (tab == OrdersQueueTab.Ready) orders(tab).count { it.carSide?.hereAt != null } else 0
    return if (waiting > 0) " · $waiting in a car" else ""
}

/** "Bring orders to the car" in the order settings, with where to park. */
@Composable
internal fun CarSideSetting(
    form: OrderSettingsForm,
    canEdit: Boolean,
    onChange: (OrderSettingsForm) -> Unit,
) = CommerceCard {
    MoneySwitchRow(
        title = "Bring orders to the car",
        subtitle = "People can choose it in their bag. When their order is ready they tell you they're here, and what to look for.",
        checked = form.car,
        onCheckedChange = { onChange(form.copy(car = it)) },
        testTag = "businessOrders.settings.car",
        enabled = canEdit,
    )
    if (form.car) {
        PantopusTextField(
            label = "Where to park",
            value = form.parkAt,
            onValueChange = { onChange(form.copy(parkAt = it.take(MAX_PARK_AT))) },
            placeholder = "e.g. The two spots by the side door",
            enabled = canEdit,
            minLines = 2,
            state =
                if (form.parkMissing) {
                    PantopusFieldState.Error("Say where to park, so that you find each other.")
                } else {
                    PantopusFieldState.Default
                },
            fieldTestTag = "businessOrders.settings.car.parkAt",
        )
        Text(
            "Anybody filling a bag can read this.",
            color = commercePalette.textSecondary,
            fontSize = 13.sp,
            lineHeight = 18.sp,
        )
        LocationWords(LocationText.Park, form.parkAt, form.places, canEdit) { onChange(form.copy(places = it)) }
    }
}
