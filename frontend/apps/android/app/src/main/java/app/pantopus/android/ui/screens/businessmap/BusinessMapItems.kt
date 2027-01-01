@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.businessmap

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.data.api.models.businessdiscovery.MatchedItemDto
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.flow.distinctUntilChanged

/** What a customer does with it: order it, book it, ask about it, or nothing now that it is sold out. */
internal fun actionWords(
    orderable: Boolean?,
    inStock: Boolean?,
    bookable: Boolean?,
    quotable: Boolean? = null,
): Pair<String, CommerceTone>? =
    when {
        orderable == true && inStock == false -> "Sold out" to CommerceTone.Bad
        orderable == true -> "Order" to CommerceTone.Good
        bookable == true -> "Book" to CommerceTone.Business
        quotable == true -> "Ask for a quote" to CommerceTone.Plain
        else -> null
    }

/** Under a business's row: what it sells that fits the search, each a tap from its page ("Sourdough Loaf · $9.00 · Order"). */
@Composable
internal fun MatchedItemRows(
    business: PantopusBusiness,
    items: List<MatchedItemDto>,
    actions: BusinessCardActions,
) {
    Column(modifier = Modifier.padding(start = 68.dp, end = 16.dp, bottom = 8.dp)) {
        items.forEach { item ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 44.dp)
                        .clickable(role = Role.Button) { actions.openItem(business.id, item.id) }
                        .testTag("businessMap.matched.${item.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    listOfNotNull(item.name, item.priceText).joinToString(" · "),
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.weight(1f),
                )
                actionWords(item.isOrderable, item.inStock, item.bookable)?.let { (words, tone) -> CommercePill(words, tone) }
            }
        }
    }
}

/** "Items nearby": the things that fit the search, nearest good match first. */
@Composable
internal fun BusinessItemResults(
    state: BusinessMapState,
    viewModel: BusinessMapViewModel,
    actions: BusinessCardActions,
    modifier: Modifier,
) {
    val items = state.items
    when {
        state.searched == null ->
            Notice(
                modifier,
                icon = PantopusIcon.ShoppingBag,
                headline = "Find the thing itself",
                body = "Type what you want to buy or book: sourdough, latte, haircut, AC tune-up.",
            )
        items.rows.isEmpty() && (items.loading || !items.read) -> RowsLoading(modifier)
        items.rows.isEmpty() && items.failed ->
            Notice(
                modifier,
                PantopusIcon.WifiOff,
                "Couldn't search for items",
                "Check your connection and try again.",
                "Try again",
                viewModel::retryItems,
            )
        items.rows.isEmpty() ->
            Notice(
                modifier,
                PantopusIcon.SearchX,
                "No “${state.searched}” to order nearby",
                "Try another word, or look at the businesses instead.",
                "Show businesses",
                viewModel::toggleItems,
            )
        else -> ItemRows(items, viewModel, actions, modifier)
    }
}

@Composable
private fun ItemRows(
    items: BusinessItemList,
    viewModel: BusinessMapViewModel,
    actions: BusinessCardActions,
    modifier: Modifier,
) {
    val lazy = rememberLazyListState()
    val atEnd by remember {
        derivedStateOf { (lazy.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= lazy.layoutInfo.totalItemsCount - 5 }
    }
    val more by rememberUpdatedState(viewModel::moreItems)
    LaunchedEffect(lazy) { snapshotFlow { atEnd }.distinctUntilChanged().collect { if (it) more() } }
    LazyColumn(state = lazy, modifier = modifier.testTag("businessMap.items"), contentPadding = PaddingValues(bottom = 24.dp)) {
        items(items.rows, key = { it.id }) { hit ->
            ItemRow(hit) { actions.openItem(hit.business.id, hit.id) }
            HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(start = 80.dp))
        }
        if (items.hasMore) {
            item(key = "more") { RowSkeleton() }
        }
    }
}

@Composable
internal fun ItemRow(
    hit: ItemSearchHitDto,
    tag: String = "businessMap.item.${hit.id}",
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 72.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        CommerceThumb(imageUrl = hit.imageUrl, icon = catalogKindIcon(hit.kind))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                listOfNotNull(hit.name, hit.priceText).joinToString(" · "),
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                businessLine(hit),
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        actionWords(hit.isOrderable, hit.inStock, hit.bookable, hit.canAskQuote)?.let { (words, tone) -> CommercePill(words, tone) }
    }
}

/** "Juniper Bakery · Verified · 4.9 (31) · 1.2 mi". */
private fun businessLine(hit: ItemSearchHitDto): String {
    val business = hit.business
    val reviews = business.reviewCount ?: 0
    return listOfNotNull(
        business.name,
        "Verified".takeIf { business.verified == true },
        business.averageRating?.takeIf { reviews > 0 }?.let { "%.1f ($reviews)".format(it) },
        distanceWords(business.distanceMiles),
        "Closed now".takeIf { business.openNow == false },
    ).joinToString(" · ")
}

/** "1.2 mi". */
internal fun distanceWords(miles: Double?): String? = miles?.let { if (it < NEAREST_MILES) "under 0.1 mi" else "%.1f mi".format(it) }

private const val NEAREST_MILES = 0.1
