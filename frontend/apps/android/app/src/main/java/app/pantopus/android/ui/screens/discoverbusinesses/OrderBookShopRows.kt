@file:Suppress("MagicNumber", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.discoverbusinesses

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoveryItem
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSearchListing
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.screens.businesses.create_business.BusinessCategory
import app.pantopus.android.ui.screens.businessmap.BusinessLogo
import app.pantopus.android.ui.screens.businessmap.BusinessRowMark
import app.pantopus.android.ui.screens.businessmap.ClosestLine
import app.pantopus.android.ui.screens.businessmap.PantopusBusiness
import app.pantopus.android.ui.screens.businessmap.asOpening
import app.pantopus.android.ui.screens.businessmap.asPin
import app.pantopus.android.ui.screens.businessmap.distanceWords
import app.pantopus.android.ui.screens.businessmap.placeWords
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// What answers a search on "Order, book & shop": what businesses sell, the businesses on Pantopus, the nearest places
// not on it yet, and what to say when there is none of them.

/** Everything under the page's chips. */
internal fun LazyListScope.shopResults(
    state: OrderBookShopState,
    viewModel: OrderBookShopViewModel,
    routes: OrderBookShopRoutes,
    useMyLocation: () -> Unit,
    changeArea: () -> Unit,
) {
    val askLocalPros = routes.onAskLocalPros.takeIf { state.intent == ShopIntent.Quote }
    if (askLocalPros != null) item(key = "dispatch") { AskLocalProsCard(askLocalPros) }
    areaRow(state, changeArea)
    val items = state.shownItems
    val businesses = state.shownBusinesses
    val nothing = state.showsNothing
    when {
        state.loading || (nothing && state.readingPlaces && !state.failed && !state.needsPlace) ->
            items(SKELETON_ROWS, key = { "skeleton$it" }) { RowSkeleton() }
        state.needsPlace -> {
            item(key = "needsPlace") { WhereToLook(state, useMyLocation, changeArea, routes.onAddHome) }
            marketplace(routes)
            item(key = "globalSearch") { SearchEverything(state, routes) }
        }
        else -> {
            if (state.refreshFailed) {
                item(key = "stale") {
                    RefreshFailedLine(RefreshNotice(state.readAt, viewModel::refresh), Modifier.padding(horizontal = Spacing.s4))
                }
            }
            itemRows(items, state, viewModel, routes)
            state.closestLine?.let { line -> item(key = "closest") { ClosestLine(line, Modifier.padding(horizontal = Spacing.s4)) } }
            if (state.noneFit) item(key = "noneFit") { NoneFit(state.intent, onShowAll = { viewModel.pick(null) }) }
            businessRows(businesses, state, viewModel, routes)
            if (state.unread) item(key = "failed") { CouldNotSearch(hasRows = !nothing, onRetry = viewModel::refresh) }
            if (state.showsFewFound) {
                item(key = "fewFound") { FewFound(state.searched, state.near, routes.onMap, Modifier.padding(horizontal = Spacing.s4)) }
            }
            placeRows(state, routes)
            if (nothing && !state.unread && !state.noneFit) {
                item(key = "empty") { NothingHere(state, viewModel::clearFilters, routes.onInviteBusiness) }
                marketplace(routes)
            }
            item(key = "globalSearch") { SearchEverything(state, routes) }
        }
    }
}

/** Where it looks, for a person with no home. */
private fun LazyListScope.areaRow(
    state: OrderBookShopState,
    changeArea: () -> Unit,
) {
    val area = state.area?.takeIf { !state.needsPlace } ?: return
    item(key = "area") { ShopAreaLine(area.name, changeArea, Modifier.padding(horizontal = Spacing.s4)) }
}

private fun LazyListScope.itemRows(
    items: List<ItemSearchHitDto>,
    state: OrderBookShopState,
    viewModel: OrderBookShopViewModel,
    routes: OrderBookShopRoutes,
) {
    // Said, so that nobody takes it for none.
    if (state.itemsFailed && !state.unread) {
        item(key = "itemsFailed") {
            val words = "Couldn't look for items just now. Try again"
            ShopLink(words, PantopusIcon.RefreshCw, "orderBookShop.itemsRetry", viewModel::refresh)
        }
    }
    if (items.isEmpty()) return
    item(key = "items") { SectionHeading("Items") }
    items(if (state.showsAllItems) items else items.take(FIRST_ITEMS), key = { "item.${it.id}" }) { hit ->
        ItemCard(hit) { routes.onItem(hit.business.id, hit.id, hit.isOrderable == true, hit.business.location?.id) }
    }
    val folded = !state.showsAllItems && items.size > FIRST_ITEMS
    if (folded || state.hasMoreItems) {
        item(key = "items.more") {
            val words =
                when {
                    state.addingItems -> "Loading more…"
                    folded && !state.hasMoreItems -> "Show all ${items.size} items"
                    else -> "Show more items"
                }
            ShopLink(words, PantopusIcon.ChevronDown, "orderBookShop.allItems", viewModel::moreItems)
        }
    }
}

private fun LazyListScope.businessRows(
    businesses: List<BusinessDiscoveryItem>,
    state: OrderBookShopState,
    viewModel: OrderBookShopViewModel,
    routes: OrderBookShopRoutes,
) {
    if (businesses.isNotEmpty()) {
        item(key = "businesses") { SectionHeading(if (state.searched.isEmpty()) "Businesses near you" else "Businesses on Pantopus") }
        items(businesses, key = { "business.${it.businessUserId}" }) { business ->
            BusinessCard(business, business.leadAction(state.intent)) { routes.onBusiness(business.businessUserId) }
        }
    }
    if (state.hasMoreBusinesses) {
        item(key = "businesses.more") {
            val words = if (state.addingBusinesses) "Loading more…" else "Show more businesses"
            ShopLink(words, PantopusIcon.ChevronDown, "orderBookShop.moreBusinesses", viewModel::moreBusinesses)
        }
    }
}

/** The nearest places not on Pantopus yet: what they take isn't known, so each only opens, on the map. */
private fun LazyListScope.placeRows(
    state: OrderBookShopState,
    routes: OrderBookShopRoutes,
) {
    val onMap = routes.onMap ?: return
    if (state.places.isEmpty()) return
    item(key = "places") { SectionHeading(if (state.placesFarther) "Farther away" else "More businesses nearby") }
    items(state.places, key = { "place.${it.id}" }) { place -> PlaceCard(place) { onMap(place.asOpening(state.near)) } }
    item(key = "places.map") {
        ShopLink("See all on the map", PantopusIcon.Map, "orderBookShop.seeAll") { onMap(state.mapOpening(state.searched)) }
    }
    item(key = "places.sources") {
        Text(
            PLACES_SOURCES,
            fontSize = 11.sp,
            color = PantopusColors.appTextMuted,
            modifier = Modifier.padding(horizontal = Spacing.s4),
        )
    }
}

/** "Testwell Bakery · $9.00 · 0.3 mi"; of a business with several places the one that has it, and the rest under it. */
private fun ItemSearchHitDto.facts(): List<String> {
    val shop = listOfNotNull(business.name, business.location?.name)
    val rest = listOfNotNull(priceText, distanceWords(business.distanceMiles))
    val known = if (business.location?.name == null) listOf(shop + rest) else listOf(shop, rest)
    return known.map { it.joinToString(" · ") }.filter { it.isNotEmpty() }
}

/** When it can be picked up and until when ordered, how sure it is to be there, and what only the shop says of it. */
private fun ItemSearchHitDto.sentences(): List<String> =
    listOfNotNull(
        readyText,
        orderByText,
        "Few left".takeIf { lowStock == true },
        // The shop's own page says it of an old count too.
        "May have run out".takeIf { stockUnsure == true },
        saysSoText,
    ).filter { it.isNotEmpty() }

@Composable
private fun ItemCard(
    hit: ItemSearchHitDto,
    onClick: () -> Unit,
) {
    ShopCard(
        title = hit.name,
        lines = hit.facts(),
        sentences = hit.sentences(),
        wrapsLines = LocalDensity.current.fontScale >= LARGE_TEXT,
        action = hit.leadAction(),
        tag = "orderBookShop.item",
        onClick = onClick,
    ) { CommerceThumb(imageUrl = hit.imageUrl, icon = catalogKindIcon(hit.kind), size = 44.dp) }
}

@Composable
private fun BusinessCard(
    business: BusinessDiscoveryItem,
    action: ShopAction?,
    onClick: () -> Unit,
) {
    val facts =
        listOfNotNull(
            distanceWords(business.distanceMiles.takeIf { it > 0.0 }),
            "Open now".takeIf { business.isOpenNow == true },
            business.categories.firstOrNull()?.let(::categoryWords),
            business.averageRating?.takeIf { business.reviewCount > 0 }?.let { "★ %.1f (%d)".format(it, business.reviewCount) },
        ).joinToString(" · ")
    // What it sells that fits the words says more than what it says of itself.
    val match = business.matchedItems?.firstOrNull()?.let { listOfNotNull(it.name, it.priceText).joinToString(" · ") }
    ShopCard(
        title = business.name,
        lines = listOfNotNull(facts, match ?: business.description?.trim()).filter { it.isNotEmpty() },
        action = action,
        tag = "orderBookShop.business",
        onClick = onClick,
    ) { BusinessLogo(business.forLogo(), size = 44.dp, square = true) }
}

@Composable
private fun PlaceCard(
    place: BusinessSearchListing,
    onClick: () -> Unit,
) {
    ShopCard(
        title = place.name,
        lines = listOf(listOfNotNull(place.category, placeWords(place), "Open now".takeIf { place.openNow == true }).joinToString(" · ")),
        action = null,
        tag = "orderBookShop.listing",
        onClick = onClick,
    ) { BusinessRowMark(place.asPin()) }
}

/**
 * A row: what it is, a line or two about it, and the one thing to do there. [sentences] stand under them and are never cut: a day or an hour is their
 * point. [wrapsLines]: nor are [lines].
 */
@Composable
private fun ShopCard(
    title: String,
    lines: List<String>,
    action: ShopAction?,
    tag: String,
    onClick: () -> Unit,
    sentences: List<String> = emptyList(),
    wrapsLines: Boolean = false,
    mark: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4)
                .fillMaxWidth()
                .firstTapClosesKeyboard()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderSubtle, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(Spacing.s3)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        mark()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                title,
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            lines.forEach { line ->
                Text(
                    line,
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                    maxLines = if (wrapsLines) Int.MAX_VALUE else 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            sentences.forEach { Text(it, color = PantopusColors.appTextSecondary, fontSize = 13.sp) }
        }
        CommercePill(action?.words ?: "View", action.tone)
    }
}

private val ShopAction?.tone: CommerceTone
    get() =
        when (this) {
            ShopAction.Order -> CommerceTone.Good
            ShopAction.SoldOut -> CommerceTone.Bad
            ShopAction.Book -> CommerceTone.Business
            ShopAction.AskQuote -> CommerceTone.Wait
            null -> CommerceTone.Plain
        }

@Composable
private fun SectionHeading(words: String) {
    Text(
        words.uppercase(),
        style = PantopusTextStyle.overline,
        color = PantopusColors.appTextMuted,
        modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2).semantics { heading() },
    )
}

@Composable
private fun ShopLink(
    words: String,
    icon: PantopusIcon,
    tag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s2)
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Text(words, color = PantopusColors.primary600, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** Under "No businesses nearby yet": the way on. It never says that something is for sale, because this page hasn't looked. */
private fun LazyListScope.marketplace(routes: OrderBookShopRoutes) {
    val onOpen = routes.onMarketplace ?: return
    item(key = "marketplace") {
        ShopLink("See what people sell in the Marketplace", PantopusIcon.Tag, "orderBookShop.marketplace", onOpen)
    }
}

/** People, homes, tasks and more: Search as it is, on the words typed here. */
@Composable
private fun SearchEverything(
    state: OrderBookShopState,
    routes: OrderBookShopRoutes,
) = ShopLink("Search people, homes and more", PantopusIcon.Search, "orderBookShop.globalSearch") {
    routes.onSearchAll(state.text.trim())
}

/** "Ask for a quote" while What do you need? is on for the person: one ask that finds the pros. */
@Composable
private fun AskLocalProsCard(onClick: () -> Unit) {
    Row(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s4)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.magicBg)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(Spacing.s3)
                .testTag("orderBookShop.dispatch"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(PantopusIcon.Sparkles, contentDescription = null, size = 18.dp, tint = PantopusColors.magic)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("What do you need?", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text("Ask Pantopus to match local pros, privately", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
private fun RowSkeleton() {
    Shimmer(
        width = 328.dp,
        height = 72.dp,
        cornerRadius = Radii.lg,
        modifier = Modifier.padding(horizontal = Spacing.s4).fillMaxWidth(),
    )
}

@Composable
private fun CouldNotSearch(
    hasRows: Boolean,
    onRetry: () -> Unit,
) {
    if (hasRows) {
        ShopLink("Couldn't load every business. Try again", PantopusIcon.RefreshCw, "orderBookShop.retry", onRetry)
        return
    }
    EmptyState(
        icon = PantopusIcon.AlertCircle,
        headline = "Couldn't search right now",
        subcopy = "Check your connection and try again.",
        modifier = Modifier.padding(vertical = Spacing.s6).testTag("orderBookShop.failed"),
        ctaTitle = "Try again",
        onCta = onRetry,
    )
}

/** There are results, none of them for the intent picked. */
@Composable
private fun NoneFit(
    intent: ShopIntent?,
    onShowAll: () -> Unit,
) {
    Column(Modifier.testTag("orderBookShop.noneFit")) {
        Text(
            "None of these businesses show “${intent?.label.orEmpty()}” yet.",
            color = PantopusColors.appTextSecondary,
            fontSize = 14.sp,
            modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3),
        )
        ShopLink("Show all", PantopusIcon.X, "orderBookShop.showAll", onShowAll)
    }
}

/** A person with no home whose phone doesn't share where it is: there is nowhere to look around yet. */
@Composable
private fun WhereToLook(
    state: OrderBookShopState,
    useMyLocation: () -> Unit,
    chooseArea: () -> Unit,
    onAddHome: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s6).testTag("orderBookShop.needsPlace"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        EmptyState(
            icon = PantopusIcon.MapPin,
            headline = "Where should we look?",
            subcopy = "Use your location, choose an area, or add your home, to see shops and services near you.",
            ctaTitle = if (state.locating) "Finding you…" else "Use my location",
            onCta = useMyLocation,
        )
        GhostButton(
            title = "Choose an area",
            onClick = chooseArea,
            modifier = Modifier.padding(horizontal = Spacing.s6).testTag("orderBookShop.changeArea"),
        )
        GhostButton(
            title = "Add your home",
            onClick = onAddHome,
            // The empty state above keeps its button inside this space; this one lines up with it.
            modifier = Modifier.padding(horizontal = Spacing.s6).testTag("orderBookShop.addHome"),
        )
        state.noLocation?.let { reason ->
            Text(
                reason.words,
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = Spacing.s6).testTag("orderBookShop.locationOff"),
            )
        }
    }
}

@Composable
private fun NothingHere(
    state: OrderBookShopState,
    onClearFilters: () -> Unit,
    onInvite: () -> Unit,
) {
    val words = state.searched
    val open = state.filters.openNow
    val headline =
        when {
            open && words.isEmpty() -> "No business near you is open right now"
            open -> "Nothing that matches “$words” is open right now"
            words.isEmpty() -> "No businesses nearby yet"
            else -> "Nothing matches “$words” here yet"
        }
    EmptyState(
        icon = PantopusIcon.Compass,
        headline = headline,
        subcopy =
            if (state.filtered) {
                "Your filters leave some businesses out."
            } else {
                "Look farther with the filters, or invite a business you trust. It shows up here once it joins."
            },
        modifier = Modifier.padding(vertical = Spacing.s6).testTag("orderBookShop.empty"),
        ctaTitle = if (state.filtered) "Clear filters" else "Invite a business",
        onCta = if (state.filtered) onClearFilters else onInvite,
    )
}

/** A saved category as people read it: a code as words ("lawn_care" is "Lawn care"), an owner's own words as typed. */
private fun categoryWords(saved: String): String =
    BusinessCategory.labelForLegacySlug(saved)
        ?: if (CATEGORY_CODE.matches(saved)) saved.replace('_', ' ').replaceFirstChar { it.uppercase() } else saved

private val CATEGORY_CODE = Regex("[a-z]+(_[a-z]+)*")

private fun BusinessDiscoveryItem.forLogo(): PantopusBusiness =
    PantopusBusiness(
        id = businessUserId,
        username = username,
        name = name,
        pictureUrl = profilePictureUrl,
        verified = false,
        rating = averageRating,
        reviewCount = reviewCount,
        openNow = isOpenNow,
        kind = null,
        group = null,
        point = null,
    )

private const val SKELETON_ROWS = 6
private const val FIRST_ITEMS = 5

/** As the business map names them on its own list. */
internal const val PLACES_SOURCES = "Listings: Overture Maps Foundation, AllThePlaces, © OpenStreetMap contributors"

/** From here on a row of its own is too narrow for a shop and its place. */
private const val LARGE_TEXT = 1.3f
