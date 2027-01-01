@file:Suppress("MagicNumber", "LongMethod", "LongParameterList", "TooManyFunctions", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.discoverbusinesses

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScaffoldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.mailbox.CardSheetKind
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.rewards.LoyaltyCardDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.onHardwareEnter
import app.pantopus.android.ui.screens.businessmap.BusinessMapOpening
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardGoing
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardSearchAnswerRow
import app.pantopus.android.ui.screens.mailbox.cards.sheet.CardSheetViewModel
import app.pantopus.android.ui.screens.mailbox.cards.sheet.cardAnswer
import app.pantopus.android.ui.screens.orders.PickupOrdersViewModel
import app.pantopus.android.ui.screens.place.today.hasLocationPermission
import app.pantopus.android.ui.screens.rewards.RewardsViewModel
import app.pantopus.android.ui.screens.root.PullToRefreshUnderHeader
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.screens.universal_search.GoToRoutes
import app.pantopus.android.ui.screens.universal_search.GoToRows
import app.pantopus.android.ui.screens.universal_search.rememberGoTo
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// "Order, book & shop" (nav simplification spec 2.1b): the one doorway behind Today's and Pulse's 🔍, Today's "Order &
// Book" pill and the side menu's row. From the top: the search box with the business map beside it; the four intents;
// the person's shortcuts, only when they have any; the category chips and the filters; then what fits, each row with the
// one thing to do there (Order · Book · Ask quote · Sold out); and last, the search of everything else.

/** What the page opens; every one is a screen the app already has. */
class OrderBookShopRoutes(
    val onBack: () -> Unit,
    /** A business's own page. */
    val onBusiness: (businessId: String) -> Unit,
    /** Its page on one thing it sells, with the bag next when that can be ordered now. */
    val onItem: (businessId: String, itemId: String, orderable: Boolean, placeId: String?) -> Unit,
    /** The business map, on a place or on the words typed here; null while its switch is off for the person. */
    val onMap: ((BusinessMapOpening) -> Unit)?,
    /** "What do you need?"; null while it is off for the person. */
    val onAskLocalPros: (() -> Unit)?,
    /** Search across people, homes and more, on the words typed here. */
    val onSearchAll: (words: String) -> Unit,
    /** A business's page with its bag filled ("Order again"). */
    val onOpenBag: (businessId: String) -> Unit,
    /** Your punch cards: Orders, bookings & rewards on Rewards. */
    val onOpenRewards: () -> Unit,
    val onAddHome: () -> Unit,
    /** What people sell themselves (founder, 2026-12-27); null while `marketplace` is off. */
    val onMarketplace: (() -> Unit)? = null,
    val onInviteBusiness: () -> Unit,
    /** A card to send ("birthday card"), or with no kind all of them. */
    val onOpenCard: (CardSheetKind?, CardGoing) -> Unit,
    /** A screen of Pantopus the words ask for ("my receipts"). */
    val goTo: GoToRoutes? = null,
)

@Composable
fun OrderBookShopScreen(
    routes: OrderBookShopRoutes,
    viewModel: OrderBookShopViewModel = hiltViewModel(),
    orders: PickupOrdersViewModel = hiltViewModel(),
    rewards: RewardsViewModel = hiltViewModel(),
    cardSheet: CardSheetViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val sheet by cardSheet.search.collectAsStateWithLifecycle()
    // The card the words ask for ("birthday card for my sister"), matched on this phone, over what the shops have.
    val card = remember(state.text, sheet) { cardAnswer(state.text, sheet) }
    // The screens of ours they ask for; this one is open already.
    val goTo = rememberGoTo(state.text, routes.goTo).places.filter { it.key != "shop" }
    val pickups by orders.ui.collectAsStateWithLifecycle()
    val cards by rewards.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LaunchedEffect(Unit) { orders.again.collect(routes.onOpenBag) }
    LaunchedEffect(Unit) { orders.notices.collect { toast.show(it) } }
    LifecycleResumeEffect(Unit) {
        viewModel.takeDraft()
        viewModel.resumed()
        orders.refresh()
        rewards.refresh()
        onPauseOrDispose { }
    }
    // Only the "Use my location" tap asks the system for it, as on Today.
    val context = LocalContext.current
    val locationQuestion =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.any { it }) viewModel.useMyLocation() else viewModel.locationRefused()
        }
    val useMyLocation = {
        if (hasLocationPermission(context)) {
            viewModel.useMyLocation()
        } else {
            locationQuestion.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }
    var choosingArea by rememberSaveable { mutableStateOf(false) }
    if (choosingArea) ShopAreaSheet(onChanged = viewModel::areaChanged, onClose = { choosingArea = false })
    val shortcuts = remember(pickups.past, cards.cards) { ShopShortcuts.from(pickups.past, cards.cards) }
    Box(modifier = Modifier.fillMaxSize().testTag("orderBookShop")) {
        ShopPage(state, viewModel, routes) {
            item(key = "intents") { IntentChips(state, viewModel) }
            if (card != null) {
                item(key = "card") {
                    CardSearchAnswerRow(
                        card,
                        onOpen = routes.onOpenCard,
                        onAll = { routes.onOpenCard(null, CardGoing()) },
                        modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2),
                    )
                }
            }
            if (goTo.isNotEmpty()) {
                item(key = "goTo") {
                    GoToRows(
                        goTo,
                        onOpen = { place -> routes.goTo?.onOpen?.invoke(place) },
                        modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
                    )
                }
            }
            if (shortcuts.any) {
                item(key = "shortcuts") { ShortcutChips(shortcuts, onAgain = orders::orderAgain, onRewards = routes.onOpenRewards) }
            }
            item(key = "categories") { CategoryChips(state.chip, viewModel::pickChip) }
            shopResults(state, viewModel, routes, useMyLocation, changeArea = { choosingArea = true })
        }
        ToastHost(controller = toast)
    }
    if (state.showsFilters) {
        BusinessFilterSheet(
            initialFilters = state.filters,
            onApply = viewModel::applyFilters,
            onDismiss = { viewModel.showFilters(false) },
        )
    }
}

/** The person's own ways back: a shop to order from again, once each, and the punch cards with something on them. */
private class ShopShortcuts(val again: List<BuyerOrderDto>, val punchCards: List<LoyaltyCardDto>) {
    val any: Boolean get() = again.isNotEmpty() || punchCards.isNotEmpty()

    companion object {
        private const val MOST_SHOPS = 3

        fun from(
            past: List<BuyerOrderDto>,
            cards: List<LoyaltyCardDto>,
        ) = ShopShortcuts(
            again =
                past
                    .filter { order -> !order.business?.id.isNullOrBlank() && order.items.orEmpty().any { it.catalogItemId != null } }
                    .distinctBy { it.business?.id }
                    .take(MOST_SHOPS),
            punchCards = cards.filter { !it.progressText.isNullOrBlank() || it.rewardsAvailable > 0 },
        )
    }
}

/** The bar slides away while the page scrolls down; the search box stays, as on the app's other lists. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ShopPage(
    state: OrderBookShopState,
    viewModel: OrderBookShopViewModel,
    routes: OrderBookShopRoutes,
    content: LazyListScope.() -> Unit,
) {
    Scaffold(
        containerColor = PantopusColors.appBg,
        contentWindowInsets = ScaffoldDefaults.contentWindowInsets.only(WindowInsetsSides.Horizontal),
    ) { padding ->
        ScrollAwayHeaderLayout(
            header = {
                CenterAlignedTopAppBar(
                    // The root tab Scaffold already pads the status bar.
                    windowInsets = WindowInsets(0.dp),
                    title = {
                        Text(
                            "Order, book & shop",
                            style = PantopusTextStyle.h3,
                            color = PantopusColors.appText,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    navigationIcon = {
                        IconButton(onClick = routes.onBack) {
                            PantopusIconImage(PantopusIcon.ChevronLeft, contentDescription = "Back", tint = PantopusColors.appText)
                        }
                    },
                    actions = { FiltersButton(state.filters.activeCount) { viewModel.showFilters(true) } },
                    colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = PantopusColors.appSurface),
                )
            },
            modifier = Modifier.padding(padding).fillMaxSize(),
            headerBackground = PantopusColors.appSurface,
            pinned = {
                Column {
                    SearchRow(state, viewModel, routes.onMap)
                    HorizontalDivider(color = PantopusColors.appBorderSubtle)
                }
            },
        ) { top ->
            val list = rememberLazyListState()
            // The list runs down to the bottom bar; its last row still stops above the phone's own strip when the bar is away.
            val under = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
            ScrollAwayHeaderPage(list)
            PullToRefreshUnderHeader(
                isRefreshing = state.refreshing,
                onRefresh = viewModel::refresh,
                top = top,
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    state = list,
                    modifier = Modifier.fillMaxSize().testTag("orderBookShop.list"),
                    contentPadding = PaddingValues(top = top + Spacing.s3, bottom = Spacing.s10 + under),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                    content = content,
                )
            }
        }
    }
}

@Composable
private fun FiltersButton(
    active: Int,
    onClick: () -> Unit,
) {
    Box {
        IconButton(onClick = onClick, modifier = Modifier.testTag("orderBookShop.filters")) {
            PantopusIconImage(
                PantopusIcon.SlidersHorizontal,
                contentDescription = if (active > 0) "Filters, $active active" else "Filters",
                tint = PantopusColors.appText,
            )
        }
        if (active > 0) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = (-6).dp, y = 6.dp)
                        .sizeIn(minWidth = 16.dp, minHeight = 16.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.primary600)
                        .padding(horizontal = Spacing.s1),
                contentAlignment = Alignment.Center,
            ) {
                Text("$active", color = PantopusColors.appTextInverse, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun SearchRow(
    state: OrderBookShopState,
    viewModel: OrderBookShopViewModel,
    onMap: ((BusinessMapOpening) -> Unit)?,
) {
    val text = state.text
    val focus = LocalFocusManager.current
    val search = {
        viewModel.submit()
        focus.clearFocus()
    }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        // The whole rounded box counts as the text box.
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .heightIn(min = 44.dp)
                    .keepsKeyboard()
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(start = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(PantopusIcon.Search, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            BasicTextField(
                value = text,
                onValueChange = viewModel::type,
                singleLine = true,
                textStyle = TextStyle(color = PantopusColors.appText, fontSize = 14.sp),
                cursorBrush = SolidColor(PantopusColors.primary600),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { search() }),
                modifier =
                    Modifier
                        .weight(1f)
                        .onHardwareEnter(search)
                        .semantics { contentDescription = SEARCH_WORDS }
                        .testTag("orderBookShop.field"),
                decorationBox = { inner ->
                    Box(contentAlignment = Alignment.CenterStart) {
                        if (text.isEmpty()) {
                            Text(
                                SEARCH_WORDS,
                                style = PantopusTextStyle.small,
                                color = PantopusColors.appTextMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        inner()
                    }
                },
            )
            if (text.isNotEmpty()) {
                IconButton(
                    onClick = {
                        viewModel.clearText()
                        focus.clearFocus()
                    },
                    modifier = Modifier.testTag("orderBookShop.clear"),
                ) {
                    PantopusIconImage(
                        PantopusIcon.X,
                        contentDescription = "Clear search",
                        size = 16.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                }
            }
        }
        if (onMap != null) {
            Row(
                modifier =
                    Modifier
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.primary50)
                        .clickable(role = Role.Button) { onMap(state.mapOpening(text)) }
                        .padding(horizontal = Spacing.s3)
                        .testTag("orderBookShop.map"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                PantopusIconImage(PantopusIcon.Map, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
                Text("Map", color = PantopusColors.primary600, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun IntentChips(
    state: OrderBookShopState,
    viewModel: OrderBookShopViewModel,
) {
    ChipRow {
        ShopIntent.entries.forEach { intent ->
            ShopChip(
                label = intent.label,
                icon = intent.icon,
                tag = "orderBookShop.intent.${intent.id}",
                on = state.intent == intent,
                onClick = { viewModel.pick(intent) },
            )
        }
        ShopChip(
            label = "Open now",
            icon = PantopusIcon.Clock,
            tag = "orderBookShop.intent.openNow",
            on = state.filters.openNow,
            onClick = viewModel::toggleOpenNow,
        )
    }
}

private val ShopIntent.icon: PantopusIcon
    get() =
        when (this) {
            ShopIntent.Order -> PantopusIcon.ShoppingBag
            ShopIntent.Book -> PantopusIcon.CalendarCheck
            ShopIntent.Quote -> PantopusIcon.FileText
        }

@Composable
private fun ShortcutChips(
    shortcuts: ShopShortcuts,
    onAgain: (BuyerOrderDto) -> Unit,
    onRewards: () -> Unit,
) {
    ChipRow(Modifier.testTag("orderBookShop.shortcuts")) {
        shortcuts.again.forEach { order ->
            ShopChip(
                label = "Order again · ${order.business?.name.orEmpty().ifBlank { "your last order" }}",
                icon = PantopusIcon.RefreshCw,
                tag = "orderBookShop.orderAgain",
                onClick = { onAgain(order) },
            )
        }
        shortcuts.punchCards.forEach { card ->
            ShopChip(
                label = listOfNotNull("Punch card", card.business?.name, card.progressText).joinToString(" · "),
                icon = PantopusIcon.Gift,
                tag = "orderBookShop.punchCard",
                accent = PantopusColors.business,
                onClick = onRewards,
            )
        }
    }
}

/** Discover businesses' categories, as its list has them. */
@Composable
private fun CategoryChips(
    chosen: String,
    onPick: (String) -> Unit,
) {
    ChipRow {
        DiscoverBusinessesChip.ORDER.forEach { id ->
            val on = id == chosen
            Box(
                modifier =
                    Modifier
                        .heightIn(min = 32.dp)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (on) PantopusColors.primary600 else PantopusColors.appSurface)
                        .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .clickable(role = Role.Button) { onPick(id) }
                        .semantics { selected = on }
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s1)
                        .testTag("chip.$id"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    DiscoverBusinessesViewModel.categorySpec(id).label,
                    style = PantopusTextStyle.caption,
                    color = if (on) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
                )
            }
        }
    }
}

@Composable
private fun ChipRow(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Row(
        modifier = modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Spacing.s4),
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

private const val SEARCH_WORDS = "Search food, items, services, or businesses…"
