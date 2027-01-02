@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BagFulfillmentDto
import app.pantopus.android.data.api.models.orders.FulfillmentOptionDto
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Where a way on from the bag leads, outside of it. */
internal data class BagExits(
    /** Where they verify their home, for pay at pickup. */
    val onVerify: () -> Unit,
    /** Back to the menu; the bag opens for a delivery the next time. */
    val onMore: () -> Unit,
    /** Their homes: to add one, or to see how one that isn't confirmed stands. */
    val onHomes: () -> Unit,
)

/**
 * "How you get it", at a shop that brings or ships orders: pickup, delivery or shipping, each with what this very bag costs that way, and
 * why it can't be had that way with a way on. At any other shop none of it shows.
 */
@Composable
internal fun HowYouGetIt(
    ui: StorefrontCheckoutUi,
    delivery: BagDelivery,
    exits: BagExits,
) {
    val state = ui.delivery
    if (ui.unheard || ui.bag.isEmpty) return
    if (state.ways.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CommerceLabel("How you get it")
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(commercePalette.sunken)
                        .padding(3.dp)
                        .selectableGroup()
                        .testTag("checkout.how"),
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                state.ways.forEach { way ->
                    Way(
                        name = wayName(way.mode),
                        under = state.under(way),
                        chosen = way.mode == (state.how ?: BY_PICKUP),
                        enabled = !ui.placing,
                        modifier = Modifier.weight(1f).testTag("checkout.how.${way.mode}"),
                    ) { delivery.getBy(way.mode) }
                }
            }
            ui.preview?.fulfillment?.takeIf { state.isOn }?.let { FreeDelivery(it) }
        }
    }
    val not = state.not
    if (not != null && !state.isOn) WhyNotDelivered(ui, not, delivery, exits)
}

private fun wayName(mode: String): String =
    when (mode) {
        BY_DELIVERY -> "Delivery"
        BY_SHIPPING -> "Shipping"
        else -> "Pickup"
    }

@Composable
private fun Way(
    name: String,
    under: String,
    chosen: Boolean,
    enabled: Boolean,
    modifier: Modifier,
    onChoose: () -> Unit,
) {
    val palette = commercePalette
    val ink = if (chosen) palette.text else palette.textSecondary
    Column(
        modifier =
            modifier
                .fillMaxHeight()
                .heightIn(min = 50.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(if (chosen) palette.surface else palette.sunken)
                .selectable(selected = chosen, enabled = enabled, role = Role.RadioButton, onClick = onChoose)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(name, color = ink, fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Text(under, color = ink, fontSize = 12.5.sp, textAlign = TextAlign.Center)
    }
}

/** What it comes to that way, or in two words why not. */
private fun BagDeliveryUi.under(way: FulfillmentOptionDto): String {
    // What was said of their home, or of the times, while the bag is for pickup.
    val said = not?.takeIf { !isOn && way.mode == it.how }?.reason?.takeIf { it.isAboutHome || it == NotBroughtFor.NoTime }
    if (way.reason == null && said == null) return if (way.taxKnown) way.totalText else "${way.totalText} + tax"
    return when (NotBroughtFor.of(way.reason) ?: said) {
        NotBroughtFor.BelowMinimum -> way.minOrderCents?.let { "From ${MoneyText.money(it).removeSuffix(".00")}" } ?: "Order more"
        NotBroughtFor.NotDeliverable, NotBroughtFor.NotPickup, NotBroughtFor.NotShippable -> "Not for all of this"
        NotBroughtFor.TooFar -> "Too far"
        NotBroughtFor.OtherState -> "Not to that state"
        NotBroughtFor.DistanceUnknown, NotBroughtFor.TaxUndecided, NotBroughtFor.StateUnknown -> "Not to that home"
        NotBroughtFor.NoTime -> "No time left"
        else -> "Not right now"
    }
}

/** What is missing until delivery or shipping costs nothing, or that it does. Nothing where the shop never does it for free. */
@Composable
private fun FreeDelivery(said: BagFulfillmentDto) {
    val from = said.freeFromCents ?: return
    val left = said.remainingCents ?: return
    val palette = commercePalette
    val modifier = Modifier.testTag("checkout.delivery.free")
    val shipped = said.mode == BY_SHIPPING
    val what = if (shipped) "shipping" else "delivery"
    if (left == 0 && said.isFree) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = modifier) {
            PantopusIconImage(icon = PantopusIcon.CheckCircle, contentDescription = null, size = 16.dp, tint = palette.up)
            Text(
                if (shipped) {
                    "Free shipping: your items are ${MoneyText.money(from)} or more"
                } else {
                    "Free delivery: your items are ${MoneyText.money(from)} or more"
                },
                color = palette.up,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    } else if (left > 0 && said.remainingText != null) {
        Text(
            "${said.remainingText} more and $what is free",
            color = palette.text,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = modifier,
        )
    }
}

/** Why this bag isn't brought or shipped, and at least one way on. */
@Composable
private fun WhyNotDelivered(
    ui: StorefrontCheckoutUi,
    not: NotBrought,
    delivery: BagDelivery,
    exits: BagExits,
) {
    val palette = commercePalette
    val (title, line) = ui.whyNot(not)
    CommerceCard(modifier = Modifier.testTag("checkout.delivery.not")) {
        Column(
            verticalArrangement = Arrangement.spacedBy(3.dp),
            modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.focusable(),
        ) {
            Text(title, color = palette.text, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Bold)
            line?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp) }
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            // One that can't be shipped may still be brought.
            val brought = ui.delivery.way(BY_DELIVERY).takeIf { not.how == BY_SHIPPING && not.reason != NotBroughtFor.NeedsHome }
            brought?.takeIf { it.reason == null }?.let {
                val total = if (it.taxKnown) it.totalText else "${it.totalText} + tax"
                WayRow("Get it delivered", enabled = !ui.placing, tag = "deliver", end = total) { delivery.getBy(BY_DELIVERY) }
            }
            WayOn(ui, not, delivery, exits)
            WayRow(
                "Pick it up",
                enabled = !ui.placing,
                tag = "pickup",
                first = false,
                end = ui.delivery.way(BY_PICKUP)?.totalText,
            ) { delivery.getBy(BY_PICKUP) }
        }
    }
}

@Composable
private fun WayOn(
    ui: StorefrontCheckoutUi,
    not: NotBrought,
    delivery: BagDelivery,
    exits: BagExits,
) {
    val enabled = !ui.placing
    val blocked = ui.notBrought
    val state = ui.delivery
    when (not.reason) {
        NotBroughtFor.BelowMinimum -> WayRow("Add something small", enabled, "more", onClick = exits.onMore)
        NotBroughtFor.TooFar, NotBroughtFor.DistanceUnknown, NotBroughtFor.TaxUndecided,
        NotBroughtFor.OtherState, NotBroughtFor.StateUnknown,
        ->
            if (state.homes.orEmpty().size > 1) {
                WayRow("Choose another home", enabled, "home") { delivery.getBy(not.how) }
            }
        NotBroughtFor.NotDeliverable, NotBroughtFor.NotShippable ->
            if (blocked.isNotEmpty() && blocked.size < ui.bag.lines.size) {
                val what = blocked.singleOrNull()?.name ?: "these"
                val sent = if (not.how == BY_SHIPPING) "shipped" else "delivered"
                WayRow("Take $what out and get the rest $sent", enabled, "takeOut", onClick = delivery::takeOutNotBrought)
            }
        NotBroughtFor.NeedsHome ->
            WayRow(if (state.hasWaitingHome) "See how it stands" else "Add your home", enabled, "addHome", onClick = exits.onHomes)
        else -> Unit
    }
}

/** What only an order that is shipped is refused for, or null. */
private fun StorefrontCheckoutUi.onlyShipped(
    shop: String,
    not: NotBrought,
): Pair<String, String?>? =
    when (not.reason) {
        NotBroughtFor.NotShippable -> notShipped(shop)
        NotBroughtFor.OtherState -> "$shop ships only within its own state" to null
        NotBroughtFor.StateUnknown -> "We can’t tell whether $shop ships to this home" to null
        else -> null
    }

private fun StorefrontCheckoutUi.whyNot(not: NotBrought): Pair<String, String?> {
    val shop = businessName.ifBlank { "The store" }
    val ships = not.how == BY_SHIPPING
    val send = if (ships) "ship" else "deliver"
    return onlyShipped(shop, not) ?: when (not.reason) {
        NotBroughtFor.BelowMinimum -> belowMinimum(shop, not.said)
        NotBroughtFor.NotDeliverable -> notDelivered(shop)
        NotBroughtFor.TooFar ->
            "This home is too far for delivery" to
                not.said?.maxMiles?.let { "$shop delivers up to $it ${if (it == 1) "mile" else "miles"}." }
        NotBroughtFor.DistanceUnknown -> "We can’t tell whether $shop delivers to this home" to null
        NotBroughtFor.TaxUndecided -> "We can’t $send to this home yet" to "We don’t know the sales tax for it."
        NotBroughtFor.NeedsHome -> needsHome(shop, ships)
        NotBroughtFor.NoTime -> "$shop has no delivery time left" to "They bring orders on set days."
        NotBroughtFor.Closed -> "$shop isn’t ${if (ships) "shipping" else "delivering"} right now" to "Your bag is as you left it."
        else -> (not.words ?: "$shop can’t $send this") to null
    }
}

private fun StorefrontCheckoutUi.needsHome(
    shop: String,
    ships: Boolean,
): Pair<String, String?> =
    "$shop ${if (ships) "ships" else "brings"} orders to a home you’ve added in Pantopus" to
        if (delivery.hasWaitingHome) {
            "Your home isn’t confirmed yet. You can choose it once it is."
        } else {
            "Add yours, then come back to this bag."
        }

private fun StorefrontCheckoutUi.notDelivered(shop: String): Pair<String, String?> {
    val names = notBrought.map { it.name }
    return when {
        names.isEmpty() -> "$shop doesn’t bring everything in your bag" to null
        names.size == bag.lines.size -> "$shop doesn’t bring this" to "You can pick it up."
        else -> "$shop doesn’t bring everything in your bag" to "Only for pickup: ${names.joinToString(", ")}."
    }
}

private fun StorefrontCheckoutUi.notShipped(shop: String): Pair<String, String?> {
    val names = notBrought.map { it.name }
    return when {
        names.isEmpty() -> "$shop doesn’t ship everything in your bag" to null
        names.size == bag.lines.size -> "$shop doesn’t ship this" to null
        else -> "$shop doesn’t ship everything in your bag" to "Can’t be shipped: ${names.joinToString(", ")}."
    }
}

private fun StorefrontCheckoutUi.belowMinimum(
    shop: String,
    said: BagFulfillmentDto?,
): Pair<String, String?> {
    val way = delivery.way(BY_DELIVERY)
    val left = way?.toMinimumCents ?: said?.toMinimumCents ?: 0
    val least = way?.minOrderCents ?: said?.minOrderCents
    return (if (left > 0) "${MoneyText.money(left)} more and $shop can deliver" else "A little more and $shop can deliver") to
        least?.let { "Their smallest delivery is ${MoneyText.money(it)}, counted before coupons." }
}

/** A way on, as wide as the card: the [first] is filled. */
@Composable
internal fun WayRow(
    title: String,
    enabled: Boolean,
    tag: String,
    first: Boolean = true,
    end: String? = null,
    onClick: () -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(shape)
                .background(if (first) palette.accentBg else palette.surface)
                .border(1.dp, if (first) palette.accentBg else palette.border, shape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("checkout.delivery.not.$tag"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            title,
            color = palette.text,
            fontSize = 14.sp,
            lineHeight = 19.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.weight(1f),
        )
        end?.let { Text(it, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.Bold) }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
    }
}
