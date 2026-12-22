@file:Suppress("MagicNumber", "LongMethod", "LongParameterList", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.discoverbusinesses

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.businessmap.ClosestLine
import app.pantopus.android.ui.screens.orders.PickupOrdersViewModel
import app.pantopus.android.ui.screens.rewards.RewardsViewModel
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// "Order, book & shop" (nav simplification spec 2.1b): the one doorway behind Today's and Pulse's 🔍, Today's
// "Order & Book" pill and the side menu's "Order, book & shop". It is Discover businesses' list (the businesses near
// the person, by name or what they sell, category chips and filters, `GET /api/businesses/search`) under a header of
// its own: the full search, the map, four intents, and the person's shortcuts only when they have any.

/** What the doorway's header opens. */
data class OrderBookShopRoutes(
    val onBack: () -> Unit,
    val onSelect: (DiscoverBusinessesTarget) -> Unit,
    /** Search everything (All · Businesses · Items · People). */
    val onSearchAll: () -> Unit,
    /** What businesses sell, with Order · Book · Sold out on each (Search's Items). */
    val onSearchItems: () -> Unit,
    /** The business map; null while its switch is off for the person. */
    val onMap: (() -> Unit)?,
    /** "Ask for a quote": What do you need? while it is on, else the businesses search. */
    val onAskQuote: () -> Unit,
    /** A business's page with its bag filled ("Order again"). */
    val onOpenBag: (String) -> Unit,
    /** Your punch cards: Orders, bookings & rewards on Rewards. */
    val onOpenRewards: () -> Unit,
)

@Composable
fun OrderBookShopScreen(
    routes: OrderBookShopRoutes,
    viewModel: DiscoverBusinessesViewModel = hiltViewModel(),
    orders: PickupOrdersViewModel = hiltViewModel(),
    rewards: RewardsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val chipStrip by viewModel.chipStrip.collectAsStateWithLifecycle()
    val searchBar by viewModel.searchBar.collectAsStateWithLifecycle()
    val topBarAction by viewModel.topBarAction.collectAsStateWithLifecycle()
    val showFilterSheet by viewModel.showFilterSheet.collectAsStateWithLifecycle()
    val filters by viewModel.filters.collectAsStateWithLifecycle()
    val closest by viewModel.closest.collectAsStateWithLifecycle()
    val past by orders.ui.collectAsStateWithLifecycle()
    val cards by rewards.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) {
        viewModel.onSelect = routes.onSelect
        viewModel.load()
    }
    LaunchedEffect(Unit) { orders.again.collect(routes.onOpenBag) }
    LifecycleResumeEffect(Unit) {
        orders.refresh()
        rewards.refresh()
        onPauseOrDispose { }
    }
    // "Order again" from the newest past pickup order, and each punch card with its progress: only what exists.
    val again = past.past.firstOrNull { !it.business?.id.isNullOrBlank() && !it.items.isNullOrEmpty() }
    val punch = cards.cards.filter { !it.progressText.isNullOrBlank() || it.rewardsAvailable > 0 }
    Box(modifier = Modifier.fillMaxSize().testTag("orderBookShop")) {
        ListOfRowsScreen(
            title = "Order, book & shop",
            state = state,
            onRefresh = { viewModel.refresh() },
            onEndReached = {},
            topBarAction = topBarAction,
            onBack = routes.onBack,
            searchBar = searchBar.copy(placeholder = "Search food, items, services, or businesses…"),
            chipStrip = chipStrip,
            customHeader = {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    ChipRow {
                        ShopChip("Search everything", PantopusIcon.Search, "orderBookShop.searchAll", onClick = routes.onSearchAll)
                        routes.onMap?.let { ShopChip("Map", PantopusIcon.Map, "orderBookShop.map", onClick = it) }
                    }
                    ChipRow {
                        ShopChip("Order pickup", PantopusIcon.ShoppingBag, "orderBookShop.intent.order", onClick = routes.onSearchItems)
                        ShopChip("Book a service", PantopusIcon.CalendarCheck, "orderBookShop.intent.book", onClick = routes.onSearchItems)
                        ShopChip("Ask for a quote", PantopusIcon.FileText, "orderBookShop.intent.quote", onClick = routes.onAskQuote)
                        ShopChip(
                            "Open now",
                            PantopusIcon.Clock,
                            "orderBookShop.intent.open",
                            on = filters.openNow,
                            onClick = { viewModel.applyFilters(filters.copy(openNow = !filters.openNow)) },
                        )
                    }
                    if (again != null || punch.isNotEmpty()) {
                        ChipRow {
                            again?.let { order ->
                                ShopChip(
                                    "Order again · ${order.business?.name.orEmpty().ifBlank { "your last order" }}",
                                    PantopusIcon.RefreshCw,
                                    "orderBookShop.orderAgain",
                                    onClick = { orders.orderAgain(order) },
                                )
                            }
                            punch.forEach { card ->
                                ShopChip(
                                    listOfNotNull("Punch card", card.business?.name, card.progressText).joinToString(" · "),
                                    PantopusIcon.Gift,
                                    "orderBookShop.punchCard.${card.id}",
                                    accent = PantopusColors.business,
                                    onClick = routes.onOpenRewards,
                                )
                            }
                        }
                    }
                    closest?.let { ClosestLine(it, Modifier.padding(horizontal = Spacing.s4)) }
                }
            },
        )
    }
    if (showFilterSheet) {
        BusinessFilterSheet(
            initialFilters = filters,
            onApply = { viewModel.applyFilters(it) },
            onDismiss = { viewModel.dismissFilters() },
        )
    }
}

@Composable
private fun ChipRow(content: @Composable () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Spacing.s4),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

@Composable
private fun ShopChip(
    label: String,
    icon: PantopusIcon,
    tag: String,
    on: Boolean = false,
    accent: Color = PantopusColors.primary600,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 40.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (on) accent else PantopusColors.appSurface)
                .border(1.dp, if (on) accent else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { selected = on }
                .padding(horizontal = Spacing.s3, vertical = 8.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 15.dp,
            strokeWidth = 2.2f,
            tint = if (on) PantopusColors.appTextInverse else accent,
        )
        Text(
            label,
            color = if (on) PantopusColors.appTextInverse else PantopusColors.appText,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
