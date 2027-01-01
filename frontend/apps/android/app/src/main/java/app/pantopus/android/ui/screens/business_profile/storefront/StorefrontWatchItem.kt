@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.listings.StartShopWatchBody
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val STOCK = "stock"
private const val PRICE = "price"
private const val PICKUP = "pickup"
private const val LEAST_CENTS = 50

/** A pickup day can be this many days ahead, today included. */
private const val DAYS_AHEAD = 89L
private const val LARGE_TEXT = 1.5f
private val TERMS = listOf(30, 60, 90)
private val PICKED_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** Its sheet opens from the shop's page; one that is sold out can be watched there. */
internal val StorefrontItem.opens: Boolean get() = orderable && priceCents != null

/** The options chosen so far, and the needed one still open. */
internal data class WatchChoice(
    val optionIds: List<String>,
    val missing: String?,
)

/**
 * "Watch this item", in an item's sheet on a shop's own page: we tell the person once when it is back, when one costs no more
 * than their price with tax, or when a pickup time opens on a day. The server decides with the bag's own total, right before it
 * tells.
 */
@Composable
internal fun StorefrontWatchItem(
    item: StorefrontItem,
    choice: WatchChoice,
    /** Closes the sheet this is in. */
    onClose: () -> Unit,
    /** Where to choose the options, for an item that is sold out: its sheet shows none elsewhere. */
    choices: @Composable () -> Unit,
) {
    val shop = shopOnThisPage() ?: return
    val watches: ShopWatchesViewModel = hiltViewModel(key = "watch-${item.id}")
    val state by watches.state.collectAsStateWithLifecycle()
    val palette = commercePalette
    var isOpen by rememberSaveable(item.id) { mutableStateOf(false) }
    var wasThere by rememberSaveable(item.id) { mutableStateOf(false) }
    var showsAll by rememberSaveable(item.id) { mutableStateOf(false) }
    LaunchedEffect(watches) { watches.read() }
    val mine = state.list?.watches.orEmpty().filter { it.itemId == item.id }.sortedBy { it.isOver }
    Column(
        Modifier
            .fillMaxWidth()
            .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
            .padding(horizontal = Spacing.s3)
            .testTag("storefront.itemSheet.watch"),
    ) {
        WatchHead(
            offer = offerWords(item, shop),
            button = if (mine.any { !it.isOver }) "Add another" else "Watch",
            enabled = state.list != null || state.unread,
            onOpen = { isOpen = true }.takeIf { !isOpen },
        )
        if (isOpen) {
            HorizontalDivider(color = palette.borderSubtle)
            WatchForm(
                item = item,
                shop = shop,
                choice = choice,
                state = state,
                choices = choices,
                onStart = { body ->
                    wasThere = false
                    watches.start(body) { updated ->
                        isOpen = false
                        wasThere = updated
                    }
                },
                onChange = { watches.forget(ShopWatchesViewModel.STARTING) },
                onCancel = {
                    isOpen = false
                    watches.forget(ShopWatchesViewModel.STARTING)
                },
            )
        }
        if (wasThere) {
            HorizontalDivider(color = palette.borderSubtle)
            WatchSmall("You had this watch already, so we changed it.", Modifier.padding(vertical = Spacing.s3))
        }
        if (state.unread && state.list == null) {
            HorizontalDivider(color = palette.borderSubtle)
            WatchSmall("We couldn't check what you're watching.", Modifier.padding(top = Spacing.s3))
            WatchButton("Try again", onClick = watches::read)
        }
        mine.forEach { watch ->
            HorizontalDivider(color = palette.borderSubtle)
            ShopWatchRow(watch, state, watches)
        }
        if (!state.list?.watches.isNullOrEmpty()) {
            HorizontalDivider(color = palette.borderSubtle)
            WatchButton("Your watches", tag = "storefront.watch.all") { showsAll = true }
        }
    }
    if (showsAll) {
        ShopWatchesSheet(watches, onDismiss = { showsAll = false }) { link ->
            showsAll = false
            onClose()
            DeepLinkRouter.handle(link)
        }
    }
}

private fun offerWords(
    item: StorefrontItem,
    shop: StorefrontShop,
): String =
    when {
        item.whyNot != null -> "We can tell you once, when it's back."
        shop.takesLater -> "We can tell you once, when it costs less or a pickup time opens."
        else -> "We can tell you once, when it costs less."
    }

private val StorefrontShop.takesLater: Boolean get() = commerce.scheduledPickupEnabled == true && commerce.pausedUntil == null

@Composable
private fun WatchHead(
    offer: String,
    button: String,
    enabled: Boolean,
    onOpen: (() -> Unit)?,
) {
    val opener: @Composable () -> Unit = {
        if (onOpen != null) {
            CommerceButton(
                title = button,
                onClick = onOpen,
                style = CommerceButtonStyle.Outline,
                enabled = enabled,
                modifier = Modifier.testTag("storefront.watch.open"),
            )
        }
    }
    // Beside it, at the largest text the words would be left a column of one or two each.
    val isLarge = LocalDensity.current.fontScale >= LARGE_TEXT
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = PantopusIcon.Bell, contentDescription = null, size = 18.dp, tint = commercePalette.accent)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            WatchTitle("Watch this item")
            WatchSmall("$offer Only you see it, and nothing is bought or held.")
            if (isLarge) opener()
        }
        if (!isLarge) opener()
    }
}

/** What to wait for, and for how long. */
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
@Composable
private fun WatchForm(
    item: StorefrontItem,
    shop: StorefrontShop,
    choice: WatchChoice,
    state: ShopWatchesState,
    choices: @Composable () -> Unit,
    onStart: (StartShopWatchBody) -> Unit,
    onChange: () -> Unit,
    onCancel: () -> Unit,
) {
    val soldOut = item.whyNot != null
    var wish by rememberSaveable { mutableStateOf(if (soldOut) STOCK else PRICE) }
    var price by rememberSaveable { mutableStateOf("") }
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    var days by rememberSaveable { mutableIntStateOf(SHOP_WATCH_DAYS) }
    var wrong by rememberSaveable { mutableStateOf<String?>(null) }
    val place = shop.places.places.firstOrNull { shop.places.isSold(item.id, it) }
    val pick = { one: String ->
        wish = one
        wrong = null
        onChange()
    }
    Column(Modifier.padding(vertical = Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        if (soldOut && item.hasChoices) choices()
        Column {
            WatchTitle("Tell me when")
            if (soldOut) WishRow("It's back in stock", STOCK, wish, pick)
            WishRow(if (soldOut) "It's back and costs no more than my price" else "It costs no more than my price", PRICE, wish, pick)
            if (wish == PRICE) {
                PantopusTextField(
                    label = "The most you'd pay for one, tax included, in dollars",
                    value = price,
                    onValueChange = { price = it.take(MOST_TYPED) },
                    placeholder = "7.50",
                    keyboardType = KeyboardType.Decimal,
                    fieldTestTag = "storefront.watch.price",
                    modifier = Modifier.padding(start = INDENT),
                )
            }
            if (shop.takesLater) {
                val words = if (soldOut) "It's back, with a pickup time on a day I choose" else "A pickup time opens on a day I choose"
                WishRow(words, PICKUP, wish, pick)
                if (wish == PICKUP) DayField(day, place?.timezone) { day = it }
            }
        }
        if (wish != PICKUP) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                WatchTitle("For how long")
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TERMS.forEach { term ->
                        CommerceChip(
                            text = "$term days",
                            selected = days == term,
                            onClick = { days = term },
                            modifier = Modifier.testTag("storefront.watch.$term"),
                        )
                    }
                }
            }
        }
        if (place != null && shop.places.places.size > 1) WatchSmall("For pickup at ${place.name}.")
        wrong?.let { WatchWrong(it) }
        WatchProblem(state, ShopWatchesViewModel.STARTING)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
            CommerceButton(
                title = "Start watching",
                onClick = {
                    val cents = centsOf(price)
                    wrong =
                        when {
                            choice.missing != null -> "Choose ${choice.missing.lowercase(Locale.US)} first."
                            wish == PRICE && (cents ?: 0) < LEAST_CENTS -> "Type a price of $0.50 or more, like 7.50."
                            wish == PICKUP && day == null -> "Choose a day."
                            else -> null
                        }
                    if (wrong == null) {
                        onStart(
                            StartShopWatchBody(
                                itemId = item.id,
                                optionIds = choice.optionIds,
                                locationId = place?.id,
                                wish = wish,
                                maxTotalCents = cents.takeIf { wish == PRICE },
                                pickupDay = day.takeIf { wish == PICKUP },
                                days = days.takeIf { wish != PICKUP },
                            ),
                        )
                    }
                },
                loading = state.busy == ShopWatchesViewModel.STARTING,
                enabled = state.busy == null || state.busy == ShopWatchesViewModel.STARTING,
                modifier = Modifier.weight(1f).testTag("storefront.watch.start"),
            )
            WatchButton("Cancel", tag = "storefront.watch.cancel", onClick = onCancel)
        }
    }
}

@Composable
private fun WishRow(
    words: String,
    wish: String,
    picked: String,
    onPick: (String) -> Unit,
) {
    val palette = commercePalette
    val on = wish == picked
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.RadioButton) { onPick(wish) }
                .semantics { selected = on }
                .testTag("storefront.watch.$wish"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            icon = if (on) PantopusIcon.CheckCircle else PantopusIcon.Circle,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2f,
            tint = if (on) palette.accent else palette.textSecondary,
        )
        Text(
            words,
            color = palette.text,
            fontSize = 14.sp,
            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.weight(1f),
        )
    }
}

/** A day at the shop, by its own clock: near midnight it may be another one than here. */
@Composable
private fun DayField(
    day: String?,
    timezone: String?,
    onPick: (String) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val picked = day?.let(LocalDate::parse)
    Column(Modifier.padding(start = INDENT), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        WatchSmall("The day you'd pick it up, at the shop. The watch ends with it.")
        CommerceButton(
            title = picked?.let(PICKED_DAY::format) ?: "Choose a day",
            onClick = { picking = true },
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.Calendar,
            modifier = Modifier.testTag("storefront.watch.day"),
        )
    }
    if (picking) {
        val zone = runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.systemDefault())
        val today = LocalDate.now(zone)
        FutureDatePickerDialog(
            initial = picked ?: today,
            onSelect = {
                picking = false
                onPick(it.toString())
            },
            onDismiss = { picking = false },
            earliest = today,
            latest = today.plusDays(DAYS_AHEAD),
            confirmLabel = "Choose",
        )
    }
}

/** Under the words of a choice, past its circle. */
private val INDENT = 30.dp
private const val MOST_TYPED = 9
