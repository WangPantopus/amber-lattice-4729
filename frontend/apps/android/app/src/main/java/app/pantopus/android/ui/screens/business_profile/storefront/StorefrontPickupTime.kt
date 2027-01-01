@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.PickupDayDto
import app.pantopus.android.data.api.models.orders.PickupSlotDto
import app.pantopus.android.data.api.models.orders.PickupWindowDto
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/** A refused window kept locally while the server's 30 s cache could still offer it. */
data class LostWindow(
    val full: Boolean,
    val until: Long,
)

/** When the bag is picked up: now, or in a window the store offers. */
data class PickupTimeUi(
    /** The store takes orders for later; false draws nothing at all. */
    val offered: Boolean = false,
    /** "Schedule" is chosen. */
    val later: Boolean = false,
    val days: List<PickupDayDto> = emptyList(),
    val timezone: String? = null,
    val loading: Boolean = false,
    val failed: Boolean = false,
    /** The day whose windows are on screen. */
    val day: String? = null,
    val slot: PickupSlotDto? = null,
    /** Why the window chosen before can't be had: said here, above the others. */
    val gone: String? = null,
    /**
     * Windows the server just refused, by their start, and until when (wall clock, ms). The list of windows is kept
     * for half a minute on its way here, so it can go on offering one that is full or gone meanwhile.
     */
    val lost: Map<Instant, LostWindow> = emptyMap(),
    /** What is in the bag, while one of it is a batch with a pickup window of its own; else nothing. */
    val batchBag: List<String> = emptyList(),
    /** Its window hasn't begun: a time is all there is to choose. */
    val mustChoose: Boolean = false,
    /** Two things in the bag are never picked up at one time: one has to go first. */
    val apart: Boolean = false,
    /**
     * The window was chosen for a batch that isn't one any more, at a store that takes no orders for later: only a yes makes it an
     * order for now.
     */
    val dropped: Boolean = false,
    /** Why there is no time to choose, for a bag with a batch in it. */
    val noneWords: String? = null,
    /** Beside the batches there is something else in the bag: with no time for all of it, one has to go. */
    val mixed: Boolean = false,
) {
    /** No time fits everything in the bag. */
    val noneFits: Boolean get() = mixed && owesTime && days.isEmpty() && !loading && !failed

    /** For later, with no window chosen yet. */
    val owesTime: Boolean get() = later && slot == null && !apart

    /** What the order is sent with; null for now. */
    val chosen: PickupSlotDto? get() = slot?.takeIf { later }

    val shownDay: PickupDayDto? get() = days.firstOrNull { it.date == day } ?: days.firstOrNull()

    /** Whether what was chosen stands while the page is read again: [offered] says that the store takes orders for later. */
    fun stands(offered: Boolean): Boolean = dropped || (this.offered && (offered || batchBag.isNotEmpty()))

    /**
     * As the server's [window] has it: the times are read anew for a bag whose things ([items]) are others by now, empty without a batch.
     * The time that was chosen stays until those say that it can't be had.
     */
    fun within(
        window: PickupWindowDto?,
        items: List<String>,
        offered: Boolean,
        apart: Boolean,
    ): PickupTimeUi {
        val must = window?.isAhead == true
        val same = items == batchBag
        val before = if (same) this else PickupTimeUi(offered = offered, slot = slot.takeIf { offered }, day = day)
        return before.copy(
            // One that was dropped is asked about again as soon as a time can be chosen.
            later = must || (before.offered && later) || (!same && offered && dropped),
            batchBag = items,
            mustChoose = must,
            apart = apart,
            noneWords = window?.noTimesWords(items.size),
            mixed = window != null && window.items.size < items.size,
            // Chosen while a batch was in the bag, and no time can be chosen any more.
            dropped = if (same) dropped else !offered && (chosen != null || dropped),
        )
    }

    /** The store's windows as just read: the chosen one stays only while it is still offered. */
    fun reading(
        fresh: List<PickupDayDto>,
        zone: String?,
        now: Long = System.currentTimeMillis(),
    ): PickupTimeUi {
        val stillLost = lost.filterValues { it.until > now }
        val open = fresh.filter { !it.slots.isNullOrEmpty() }.without(stillLost)
        val kept = open.firstNotNullOfOrNull { day -> day.slots?.firstOrNull { it.sameStart(slot) && it.available != false } }
        val shown =
            open.firstOrNull { it.date == day }
                ?: open.firstOrNull { day -> day.slots.orEmpty().any { it.available != false } }
        // What they chose isn't offered any more: said, not dropped unseen.
        val said = if (chosen != null && kept == null) TIME_GONE else gone
        return copy(
            days = open,
            timezone = zone,
            loading = false,
            failed = false,
            slot = kept,
            day = shown?.date,
            lost = stillLost,
            gone = said,
        )
    }

    /** The window that starts at [startAt] was refused: drawn full ([full]) or left out until [until]. */
    fun losing(
        startAt: String?,
        full: Boolean,
        until: Long,
    ): PickupTimeUi {
        val at = commerceInstant(startAt) ?: return this
        val all = lost + (at to LostWindow(full = full, until = until))
        return copy(lost = all, days = days.without(all))
    }
}

private fun List<PickupDayDto>.without(lost: Map<Instant, LostWindow>): List<PickupDayDto> =
    if (lost.isEmpty()) {
        this
    } else {
        mapNotNull { day ->
            val kept =
                day.slots?.mapNotNull { slot ->
                    val refused = commerceInstant(slot.startAt)?.let(lost::get)
                    when {
                        refused == null -> slot
                        refused.full -> slot.copy(available = false)
                        else -> null
                    }
                }
            if (kept.isNullOrEmpty()) null else day.copy(slots = kept)
        }
    }

/**
 * With the window that starts at [startAt] chosen, when it can be had. When it can't (it filled up, or its time has
 * passed), the order is still for later and [gone] says to choose another: it never turns into "as soon as possible"
 * unasked. As it was when nothing valid was asked for.
 */
internal fun PickupTimeUi.asking(
    startAt: String?,
    gone: String,
): PickupTimeUi {
    val start = startAt?.takeIf { commerceInstant(it) != null } ?: return this
    val wanted = PickupSlotDto(startAt = start)
    val day =
        days.firstOrNull { day -> day.slots.orEmpty().any { it.sameStart(wanted) && it.available != false } }
            ?: return copy(later = true, slot = null, gone = gone, dropped = false)
    return copy(later = true, dropped = false, day = day.date, slot = day.slots.orEmpty().first { it.sameStart(wanted) }, gone = null)
}

/** A closed store that takes orders for later starts on those; a paused one takes none at all. */
internal fun pickupTimeOf(commerce: StorefrontCommerceDto?): PickupTimeUi {
    val paused = commerceInstant(commerce?.pausedUntil)?.isAfter(Instant.now()) == true
    val offered = commerce?.scheduledPickupEnabled == true && !paused
    return PickupTimeUi(offered = offered, later = offered && commerce?.openForOrdersNow == false)
}

/** With a time of theirs still to be found among the store's: no order for now meanwhile. [offered] as far as the page says. */
internal fun PickupTimeUi.owing(offered: Boolean): PickupTimeUi = if (offered) copy(offered = true, later = true) else copy(dropped = true)

/** Two starts that can't be read are not the same window. */
private fun PickupSlotDto.sameStart(other: PickupSlotDto?): Boolean {
    val mine = commerceInstant(startAt) ?: return false
    return mine == commerceInstant(other?.startAt)
}

/** The store's own clock, named when it isn't this phone's: "Times are on the store's clock (Pacific Time)". */
internal fun storeClockNote(
    timezone: String?,
    here: ZoneId = ZoneId.systemDefault(),
    now: Instant = Instant.now(),
): String? {
    val zone = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: return null
    if (zone.rules.getOffset(now) == here.rules.getOffset(now)) return null
    return "Times are on the store's clock (${zone.getDisplayName(TextStyle.FULL, Locale.US)})."
}

/** As soon as possible, or a day and a window. */
@Composable
internal fun PickupTimeCard(
    pickup: PickupTimeUi,
    enabled: Boolean,
    viewModel: StorefrontCheckoutViewModel,
) {
    if (pickup.dropped) return DroppedTime(enabled, viewModel::takeItNow)
    if (!pickup.offered || pickup.apart) return
    val palette = commercePalette
    CommerceCard(modifier = Modifier.testTag("checkout.pickupTime")) {
        CommerceLabel("Pickup time")
        // Before a batch's window begins there is nothing to have as soon as possible.
        if (!pickup.mustChoose) {
            MoneySegmented(
                options = listOf("As soon as possible", "Schedule"),
                selectedIndex = if (pickup.later) 1 else 0,
                onSelect = { if (enabled) viewModel.pickUpLater(it == 1) },
                testTagPrefix = "checkout.pickupTime.mode",
            )
        }
        if (!pickup.later) return@CommerceCard
        pickup.gone?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("checkout.pickupTime.gone")) }
        val slot = pickup.slot
        when {
            slot != null -> ChosenWindow(pickup, slot, enabled, onChange = { viewModel.pickSlot(null) })
            pickup.days.isEmpty() && pickup.loading ->
                Shimmer(width = 300.dp, height = 88.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
            pickup.failed -> {
                Text("Couldn't read the pickup times.", color = palette.down, fontSize = 13.5.sp)
                CommerceButton(
                    "Try again",
                    viewModel::readPickupTimes,
                    style = CommerceButtonStyle.Outline,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("checkout.pickupTime.retry"),
                )
            }
            pickup.days.isEmpty() ->
                Text(
                    pickup.noneWords ?: "There are no pickup times to choose from right now.",
                    color = palette.textSecondary,
                    fontSize = 13.5.sp,
                    modifier = Modifier.testTag("checkout.pickupTime.none"),
                )
            else -> WindowPicker(pickup, enabled, viewModel)
        }
        storeClockNote(pickup.timezone)?.takeIf { pickup.days.isNotEmpty() }?.let {
            Text(it, color = palette.textSecondary, fontSize = 12.5.sp)
        }
    }
}

/** The time they chose was a batch's, and isn't offered any more. */
@Composable
private fun DroppedTime(
    enabled: Boolean,
    onNow: () -> Unit,
) {
    CommerceBanner(
        "The pickup time you chose isn't offered any more.",
        CommerceTone.Wait,
        modifier = Modifier.testTag("checkout.when.gone"),
    ) {
        CommerceButton(
            "Pick it up as soon as it's ready",
            onNow,
            style = CommerceButtonStyle.Outline,
            enabled = enabled,
            minHeight = 44.dp,
            modifier = Modifier.testTag("checkout.when.now"),
        )
    }
}

@Composable
private fun ChosenWindow(
    pickup: PickupTimeUi,
    slot: PickupSlotDto,
    enabled: Boolean,
    onChange: () -> Unit,
) {
    val palette = commercePalette
    val day = pickup.days.firstOrNull { day -> day.slots.orEmpty().any { it.sameStart(slot) } }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Column(modifier = Modifier.weight(1f).testTag("checkout.pickupTime.chosen")) {
            day?.let { Text(it.label, color = palette.textSecondary, fontSize = 13.sp) }
            Text(slot.label, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        }
        CommerceButton(
            "Change",
            onChange,
            style = CommerceButtonStyle.Outline,
            enabled = enabled,
            minHeight = 44.dp,
            modifier = Modifier.testTag("checkout.pickupTime.change"),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WindowPicker(
    pickup: PickupTimeUi,
    enabled: Boolean,
    viewModel: StorefrontCheckoutViewModel,
) {
    val palette = commercePalette
    val day = pickup.shownDay ?: return
    var shown by rememberSaveable(day.date) { mutableIntStateOf(SLOTS_AT_ONCE) }
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        pickup.days.forEach {
            CommerceChip(
                text = it.label,
                selected = it.date == day.date,
                onClick = { viewModel.showPickupDay(it.date) },
                enabled = enabled,
                modifier = Modifier.testTag("checkout.pickupTime.day.${it.date}"),
            )
        }
    }
    val slots = day.slots.orEmpty()
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        slots.take(shown).forEach { slot ->
            val open = slot.available != false
            CommerceChip(
                // The window's start is enough to choose by; what is chosen shows the whole of it.
                text = slot.label.substringBefore(" – ") + if (open) "" else " · full",
                selected = false,
                onClick = { viewModel.pickSlot(slot) },
                filled = false,
                enabled = enabled && open,
                modifier =
                    Modifier
                        .semantics { contentDescription = if (open) slot.label else "${slot.label}, full" }
                        .testTag("checkout.pickupTime.slot.${slot.startAt}"),
            )
        }
    }
    if (slots.size > shown) {
        CommerceButton(
            "Show later times",
            { shown += SLOTS_AT_ONCE * 2 },
            style = CommerceButtonStyle.Outline,
            minHeight = 44.dp,
            modifier = Modifier.fillMaxWidth().testTag("checkout.pickupTime.more"),
        )
    }
    Text("Choose a time to place your order.", color = palette.textSecondary, fontSize = 12.5.sp)
}

private const val TIME_GONE = "That pickup time is no longer available. Choose another time."

/** A long day's windows are drawn this many at a time. */
private const val SLOTS_AT_ONCE = 12

/** The last moment to order passes while the bag is open: it is priced again then, and says so by itself. */
@Composable
internal fun AsksAgainAfter(
    lastMoment: String?,
    onPassed: () -> Unit,
) {
    val passed by rememberUpdatedState(onPassed)
    LaunchedEffect(lastMoment) {
        val left = commerceInstant(lastMoment)?.let { Duration.between(Instant.now(), it).toMillis() } ?: return@LaunchedEffect
        if (left <= 0) return@LaunchedEffect
        delay(left + JUST_AFTER_MS)
        passed()
    }
}

private const val JUST_AFTER_MS = 500L
