@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import app.pantopus.android.data.api.models.orders.ItemDeliveryDto
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.screens.business_profile.BusinessProfileUiState
import app.pantopus.android.ui.screens.business_profile.BusinessProfileViewModel
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.ReturnRuleWords
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import javax.inject.Inject

/** The shop an item's sheet is about. */
data class StorefrontShop(
    val businessId: String,
    val name: String,
    val commerce: StorefrontCommerceDto,
    val places: StorefrontPlaces,
)

/** A result's location lives only inside the sheet opened by that result. */
internal val LocalSearchPickup = compositionLocalOf<String?> { null }

/** The shop whose page this is, from the page's own state; null until it is there. */
@Composable
internal fun shopOnThisPage(page: BusinessProfileViewModel = hiltViewModel()): StorefrontShop? {
    val state by page.state.collectAsStateWithLifecycle()
    val content = (state as? BusinessProfileUiState.Loaded)?.content ?: return null
    val shop = content.storefront ?: return null
    val pickup = LocalSearchPickup.current
    val found = shop.places.places.firstOrNull { it.id == pickup }
    val places = if (found == null) shop.places else shop.places.copy(places = listOf(found) + (shop.places.places - found))
    val commerce = shop.commerce
    val hours = found?.let { places.openNow[it.id] }
    val open = hours?.let { it && commerce.pausedUntil == null && (commerce.prepaidAvailable || commerce.payAtPickupAvailable) }
    return StorefrontShop(
        content.businessId,
        content.header.displayName,
        if (open == null) commerce else commerce.copy(openForOrdersNow = open),
        places,
    )
}

/** Its name, on its own page; null over a Moment, where there is no page to ask. */
@Composable
internal fun shopNameHere(): String? = shopOnThisPage()?.name

/** Whether the shop of this page has something else that can be ordered now. */
@Composable
internal fun sellsMoreHere(
    itemId: String,
    page: BusinessProfileViewModel = hiltViewModel(),
): Boolean {
    val state by page.state.collectAsStateWithLifecycle()
    val items = (state as? BusinessProfileUiState.Loaded)?.content?.storefront?.items
    return items.orEmpty().any { it.id != itemId && it.canAdd }
}

/** "How you can get it" on a shop's own page: over the bag, the bag says where and when; over a Moment there is no page to ask. */
@Composable
internal fun HowToGetHere(
    item: StorefrontItem,
    overBag: Boolean,
    overMoment: Boolean,
) {
    if (overBag || overMoment) return
    shopOnThisPage()?.let { StorefrontHowToGet(item, it) }
}

/** The first time an item can be picked up at: its words, or null for none in the next days. */
data class FirstPickup(
    val words: String?,
)

@HiltViewModel
class StorefrontHowToGetViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
    ) : ViewModel() {
        /** Null when the times couldn't be read: then nothing is said of them. */
        suspend fun first(
            businessId: String,
            locationId: String?,
            prepMinutes: Int?,
        ): FirstPickup? {
            val answer = orders.pickupSlots(businessId, locationId = locationId, prepMinutes = prepMinutes)
            val read = (answer as? NetworkResult.Success)?.data ?: return null
            val open = read.days.orEmpty().firstOrNull { one -> one.slots.orEmpty().any { it.available != false } }
            val day = open ?: return FirstPickup(null)
            val slot = day.slots.orEmpty().first { it.available != false }
            return FirstPickup("${day.label}, ${slot.label}${elsewhere(read.timezone, slot.startAt)}")
        }
    }

/** Orders are paused right now, by the clock: a pause that ended while the page was open is over. */
internal val StorefrontCommerceDto.isPaused: Boolean get() = commerceInstant(pausedUntil)?.isAfter(Instant.now()) == true

/** Whether [at] is still to come; it stops being so by itself, and is asked again when they come back to the page. */
@Composable
private fun stillAhead(at: String?): Boolean {
    val end = commerceInstant(at)
    var ahead by remember(at) { mutableStateOf(end?.isAfter(Instant.now()) == true) }
    LifecycleResumeEffect(at) {
        val watching =
            lifecycleScope.launch {
                if (end != null) delay(Duration.between(Instant.now(), end).toMillis().coerceAtLeast(0) + 1)
                ahead = false
            }
        onPauseOrDispose { watching.cancel() }
    }
    return ahead
}

/** " (Pacific Time)" when this phone's clock reads another time there than here. */
private fun elsewhere(
    timezone: String?,
    startAt: String?,
): String =
    runCatching {
        val at = OffsetDateTime.parse(startAt).toInstant()
        val there = ZoneId.of(timezone)
        val same = there.rules.getOffset(at) == ZoneId.systemDefault().rules.getOffset(at)
        if (same) "" else " (${there.getDisplayName(java.time.format.TextStyle.FULL, java.util.Locale.US)})"
    }.getOrDefault("")

/**
 * "Sat, Jan 2 · 11:00 AM–1:00 PM · Free from $50.00 · $15.00 smallest order". A first time that can't be ordered for any more isn't
 * said; [saysTime]: false once that passed on a page that is open.
 */
internal fun broughtWords(
    delivery: ItemDeliveryDto,
    saysTime: Boolean = true,
): String {
    val next = delivery.next
    val ahead = saysTime && commerceInstant(next?.orderBy)?.isAfter(Instant.now()) == true
    return listOfNotNull(
        next?.text?.takeIf { ahead }?.let { "$it${elsewhere(next.timezone, next.startAt)}" },
        delivery.freeFromText?.let { "Free from $it" },
        delivery.minOrderText?.let { "$it smallest order" },
    ).joinToString(" · ")
}

/**
 * "How you can get it": where and when an item can be picked up, how far ahead it has to be ordered, and until when an order
 * can be called off. All of it as the shop set it; what the shop doesn't say isn't here.
 */
@Composable
internal fun StorefrontHowToGet(
    item: StorefrontItem,
    shop: StorefrontShop,
    viewModel: StorefrontHowToGetViewModel = hiltViewModel(),
) {
    val palette = commercePalette
    val commerce = shop.commerce
    val place = shop.places.places.firstOrNull { shop.places.isSold(item.id, it) }
    val prep = item.prepMinutes ?: commerce.defaultPrepMinutes
    // A batch is picked up in its own window, which stands above this.
    val later = commerce.scheduledPickupEnabled == true && !commerce.isPaused && item.batch == null
    val first by produceState<FirstPickup?>(null, shop.businessId, place?.id, prep, later) {
        value = if (later) viewModel.first(shop.businessId, place?.id, prep) else null
    }
    val delivery = item.shownDelivery(commerce.isPaused)
    val inTime = stillAhead(delivery?.next?.orderBy)
    val address =
        if (shop.places.places.size > 1) listOfNotNull(place?.name, place?.address).joinToString(", ") else place?.address
    // The main shop accepting orders does not say whether this branch is open.
    val unknownHours = LocalSearchPickup.current != null && place?.let { shop.places.openNow[it.id] } == null
    val timing =
        if (unknownHours && item.batch == null && commerce.pausedUntil == null) {
            first?.words?.let { "Next time: $it." } ?: "Pickup hours are unavailable. Check with the shop before you go."
        } else {
            whenOf(item, commerce, prep, later, first)
        }
    Column(
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier = Modifier.testTag("storefront.itemSheet.howToGet"),
    ) {
        if (item.stockUnsure) {
            CommerceBanner(
                "${shop.name} counted this a while ago, so it may have run out since.",
                CommerceTone.Wait,
                modifier = Modifier.testTag("storefront.itemSheet.unsure"),
            )
        }
        Text(
            "How you can get it",
            color = palette.text,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Column(
            modifier = Modifier.fillMaxWidth().border(1.dp, palette.border, RoundedCornerShape(Radii.lg)).padding(horizontal = Spacing.s3),
        ) {
            HowRow(PantopusIcon.Store, "Pickup, free", listOf(timing, address.orEmpty()))
            HorizontalDivider(color = palette.borderSubtle)
            delivery?.let { SentRow(PantopusIcon.Truck, "Delivery", it.isFree, it.feeText, broughtWords(it, saysTime = inTime)) }
            item.shownShipping(commerce.isPaused)?.let { SentRow(PantopusIcon.Package, "Shipping", it.isFree, it.feeText, it.text) }
            HowRow(PantopusIcon.Clock, aheadWords(commerce, later, delivery != null), listOf(cancelWords(shop, item)))
        }
        // Whether it can be sent back, said before it is bought.
        item.returns?.let {
            ReturnRuleWords(it, modifier = Modifier.padding(top = Spacing.s2).testTag("storefront.itemSheet.returns"))
        }
    }
}

/** One way it is brought or sent, with what that costs. */
@Composable
private fun SentRow(
    icon: PantopusIcon,
    way: String,
    isFree: Boolean,
    fee: String?,
    line: String?,
) {
    HowRow(icon, "$way, ${if (isFree) "free" else fee.orEmpty()}", listOf(line.orEmpty()))
    HorizontalDivider(color = commercePalette.borderSubtle)
}

@Composable
private fun HowRow(
    icon: PantopusIcon,
    title: String,
    lines: List<String>,
) {
    val palette = commercePalette
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s3).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = palette.accent)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            lines.filter { it.isNotBlank() }.forEach { Text(it, color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp) }
        }
    }
}

private fun whenOf(
    item: StorefrontItem,
    commerce: StorefrontCommerceDto,
    prep: Int?,
    later: Boolean,
    first: FirstPickup?,
): String =
    if (item.batch != null && !commerce.isPaused) {
        "You choose a time in that window when you order."
    } else {
        whenWords(commerce, prep, later, first)
    }

private fun whenWords(
    commerce: StorefrontCommerceDto,
    prep: Int?,
    later: Boolean,
    first: FirstPickup?,
): String {
    if (commerce.isPaused) {
        return clockWords(commerce.pausedUntil)?.let { "Not taking orders right now — back at $it." } ?: "Not taking orders right now."
    }
    val open = commerce.openForOrdersNow
    val ready = prep?.takeIf { open }?.let { "Ready in about $it min." }
    val next =
        when {
            first?.words != null -> if (open) "Or choose a time, from ${first.words}." else "Next time: ${first.words}."
            first != null -> "No pickup times are open in the next few days."
            open || later -> null
            else -> "Closed right now."
        }
    return listOfNotNull(ready, next).joinToString(" ")
}

private fun aheadWords(
    commerce: StorefrontCommerceDto,
    later: Boolean,
    /** A delivery has a notice of its own. */
    brought: Boolean,
): String {
    val notice = commerce.minScheduleLeadMinutes?.takeIf { later } ?: return "Changed your mind?"
    val time = if (brought) "pickup time" else "time"
    return "To choose a $time, order at least ${noticeWords(notice)} before it"
}

private fun cancelWords(
    shop: StorefrontShop,
    item: StorefrontItem,
): String =
    if (shop.commerce.acceptsAtOnce == true && !item.looksFirst) {
        "${shop.name} accepts card orders right away, so you can't cancel after you pay."
    } else {
        "Cancel free until ${shop.name} accepts."
    }

/** "1 hour", "90 min", "24 hours", "2 days". */
private fun noticeWords(minutes: Int): String =
    when {
        minutes % MINUTES_AN_HOUR != 0 -> "$minutes min"
        minutes == MINUTES_AN_HOUR -> "1 hour"
        minutes > MINUTES_A_DAY && minutes % MINUTES_A_DAY == 0 -> "${minutes / MINUTES_A_DAY} days"
        else -> "${minutes / MINUTES_AN_HOUR} hours"
    }

private const val MINUTES_AN_HOUR = 60
private const val MINUTES_A_DAY = 1_440
