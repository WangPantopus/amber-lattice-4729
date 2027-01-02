@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.orders.ShopWayDto
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.business_profile.BusinessServiceBooking
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.ways.LocalServiceWayOpener
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.saved.MarkedOnPage
import app.pantopus.android.ui.screens.saved.SaveProductButton
import app.pantopus.android.ui.screens.saved.showing
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** A menu this long gets a search box of its own. */
private const val SEARCH_FROM = 20

/** The page isn't a lazy list: a long menu is drawn this many rows at a time. */
private const val ROWS_AT_ONCE = 12

/** What tapping a row's button does; null actions (the business's own team, its preview) draw no buttons. */
data class StorefrontActions(
    val bag: StorefrontBag,
    /** Puts one in the bag as it is. */
    val onAdd: (StorefrontItem) -> Unit,
    /** Opens the item: its choices, a note, how many. */
    val onOpen: (StorefrontItem) -> Unit,
    val onBook: (BusinessServiceBooking) -> Unit,
    val onAskForQuote: (itemId: String) -> Unit,
    val menu: StorefrontMenuPlace? = null,
    /** Reads the page again, after what it sells couldn't be read. */
    val onReload: (() -> Unit)? = null,
)

/** What can be ordered couldn't be read: its items where at least they could be, and never a shop with nothing to sell. */
@Composable
private fun StorefrontUnread(
    storefront: StorefrontContent,
    onReload: (() -> Unit)?,
) {
    val words =
        if (storefront.items.isEmpty()) {
            "We couldn't load what they sell."
        } else {
            "We couldn't check what is in stock, so nothing can be ordered at the moment."
        }
    CommerceBanner(words, CommerceTone.Wait, modifier = Modifier.testTag("storefront.unread")) {
        onReload?.let {
            CommerceButton(
                title = "Try again",
                onClick = it,
                style = CommerceButtonStyle.Outline,
                minHeight = 44.dp,
                modifier = Modifier.testTag("storefront.reload"),
            )
        }
    }
}

/** Where the menu is on its page, so a link that came here to order opens at it and not at the top. */
@OptIn(ExperimentalFoundationApi::class)
class StorefrontMenuPlace {
    private val place = BringIntoViewRequester()

    internal val marker: Modifier = Modifier.bringIntoViewRequester(place)

    /** Scrolls the page until [view], measured from the menu's top, is on screen. */
    suspend fun show(view: Rect) = place.bringIntoView(view)
}

/** Everything the business sells, by category, each with the one thing a customer does with it. */
@Composable
internal fun StorefrontMenu(
    storefront: StorefrontContent,
    actions: StorefrontActions?,
    modifier: Modifier = Modifier,
    /** The one a link or Saved asked for. */
    markedId: String? = null,
    /** Said before anything else, such as that the item they came for couldn't be read. */
    note: (@Composable () -> Unit)? = null,
) {
    val palette = commercePalette
    var category by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var shown by rememberSaveable(category, query) { mutableIntStateOf(ROWS_AT_ONCE) }
    val categories = storefront.categories
    val rows =
        remember(storefront.items, category, query, markedId) {
            val typed = TypedWords(query)
            storefront.items
                .showing(markedId, ROWS_AT_ONCE) { it.id }
                .filter { (category == null || it.category == category) && typed.foundIn(it.name, it.description) }
        }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .then(actions?.menu?.marker ?: Modifier)
                .testTag("storefront.menu"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        note?.invoke()
        if (storefront.isUnread) StorefrontUnread(storefront, actions?.onReload)
        if (storefront.items.isEmpty()) return@Column
        storefront.closedText?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("storefront.closed")) }
        storefront.readyText?.let {
            Text(
                it,
                color = palette.up,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.testTag("storefront.ready"),
            )
        }
        ShopWays(storefront.commerce.ways.orEmpty())
        if (categories.size > 1) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                CommerceChip(
                    text = "All items",
                    selected = category == null,
                    onClick = { category = null },
                    modifier = Modifier.testTag("storefront.category.all"),
                )
                categories.forEach { name ->
                    CommerceChip(
                        text = name,
                        selected = category == name,
                        onClick = { category = name },
                        modifier = Modifier.testTag("storefront.category.$name"),
                    )
                }
            }
        }
        if (storefront.items.size >= SEARCH_FROM) {
            PantopusTextField(
                label = "Find an item",
                value = query,
                onValueChange = { query = it },
                placeholder = "Sourdough, latte, gift card…",
                fieldTestTag = "storefront.search",
            )
        }
        if (rows.isEmpty()) {
            Text(
                "Nothing here by that name.",
                color = palette.textSecondary,
                fontSize = 14.sp,
                modifier = Modifier.padding(vertical = Spacing.s4),
            )
            return@Column
        }
        val shape = RoundedCornerShape(Radii.lg)
        Column(modifier = Modifier.fillMaxWidth().clip(shape).background(palette.surface).border(1.dp, palette.border, shape)) {
            rows.take(shown).forEachIndexed { index, item ->
                if (index > 0) HorizontalDivider(color = palette.borderSubtle, modifier = Modifier.padding(horizontal = Spacing.s3))
                MarkedOnPage(marked = item.id == markedId) { StorefrontRow(item, actions) }
            }
        }
        if (rows.size > shown) {
            CommerceButton(
                title = "Show more (${rows.size - shown})",
                onClick = { shown += ROWS_AT_ONCE * 2 },
                style = CommerceButtonStyle.Outline,
                modifier = Modifier.fillMaxWidth().testTag("storefront.more"),
            )
        }
    }
}

/** The ways beside pickup: what each costs, from when it is free and the smallest order. */
@Composable
private fun ShopWays(ways: List<ShopWayDto>) {
    if (ways.isEmpty()) return
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(palette.surface)
                .border(1.dp, palette.border, shape)
                .padding(Spacing.s3)
                .testTag("storefront.ways"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        ways.forEach { way ->
            Row(modifier = Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                val icon = if (way.kind == "delivery") PantopusIcon.Truck else PantopusIcon.Package
                PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = palette.accent)
                Text(way.text, color = palette.text, fontSize = 13.sp, lineHeight = 18.sp)
            }
        }
    }
}

@Composable
private fun StorefrontRow(
    item: StorefrontItem,
    actions: StorefrontActions?,
) {
    val palette = commercePalette
    val inBag = actions?.bag?.lines?.filter { it.itemId == item.id }?.sumOf { it.quantity } ?: 0
    // One that is sold out can be watched there.
    val opens = actions != null && item.opens
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (opens) Modifier.clickable(onClickLabel = "Open ${item.name}") { actions?.onOpen?.invoke(item) } else Modifier)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag("storefront.item.${item.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        CommerceThumb(imageUrl = item.imageUrl, icon = catalogKindIcon(item.kind))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(item.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
            item.description?.let {
                Text(
                    it,
                    color = palette.textSecondary,
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            item.onlyAt?.let {
                Text(
                    it,
                    color = palette.textSecondary,
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.testTag("storefront.onlyAt.${item.id}"),
                )
            }
            item.waysText?.let {
                Text(
                    it,
                    color = palette.textSecondary,
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                    modifier = Modifier.testTag("storefront.ways.${item.id}"),
                )
            }
            val line =
                listOfNotNull(item.priceLabel, "Few left".takeIf { item.canAdd && item.fewLeft }, "$inBag in your bag".takeIf { inBag > 0 })
            Text(line.joinToString(" · "), color = palette.text, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            item.batch?.takeIf { item.whyNot == null }?.let { BatchWords(it) }
        }
        // Over the button, so the words keep the row's width.
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            SaveProductButton(item.id, item.name)
            StorefrontRowControl(item, actions)
        }
    }
}

/** What can be done with it: into the bag, its choices, a time, a quote; or "Sold out". */
@Composable
private fun StorefrontRowControl(
    item: StorefrontItem,
    actions: StorefrontActions?,
) {
    when {
        item.orderable && item.whyNot != null ->
            CommercePill(item.whyNot.orEmpty(), if (item.inStock) CommerceTone.Plain else CommerceTone.Bad)
        !item.canAdd && item.ways.isNotEmpty() -> WaysButton(item)
        actions == null -> Unit
        item.canAdd && item.hasChoices -> RowButton("Options", "storefront.options.${item.id}") { actions.onOpen(item) }
        item.canAdd -> RowButton("Add", "storefront.add.${item.id}", PantopusIcon.Plus) { actions.onAdd(item) }
        item.booking != null -> RowButton("Book", "storefront.book.${item.id}", quiet = true) { actions.onBook(item.booking) }
        item.quotable -> RowButton("Ask for a quote", "storefront.quote.${item.id}", quiet = true) { actions.onAskForQuote(item.id) }
    }
}

/** One way is its own button; several open in a sheet. */
@Composable
private fun WaysButton(item: StorefrontItem) {
    val opener = LocalServiceWayOpener.current
    val only = item.ways.singleOrNull()
    if (only != null) {
        RowButton(only.label, "storefront.way.${item.id}", quiet = true) { opener?.open(item.id, only) }
    } else {
        RowButton("Choose how", "storefront.ways.${item.id}", quiet = true) { opener?.choosing = item.id }
    }
}

@Composable
private fun RowButton(
    title: String,
    tag: String,
    icon: PantopusIcon? = null,
    quiet: Boolean = false,
    onClick: () -> Unit,
) {
    CommerceButton(
        title = title,
        onClick = onClick,
        icon = icon,
        style = if (quiet) CommerceButtonStyle.Outline else CommerceButtonStyle.Filled,
        minHeight = 44.dp,
        modifier = Modifier.testTag(tag),
    )
}

/** Over the page's dock: what is in the bag and what it comes to, one tap from checkout. */
@Composable
internal fun StorefrontBagBar(
    bag: StorefrontBag,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (bag.isEmpty) return
    val palette = commercePalette
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .background(palette.surface)
                .padding(horizontal = 14.dp, vertical = Spacing.s2),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(palette.accent)
                    .clickable(role = Role.Button, onClick = onOpen)
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                    .testTag("storefront.bagBar"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "View bag (${bag.count})",
                color = palette.onAccent,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f),
            )
            Text(MoneyText.money(bag.subtotalCents), color = palette.onAccent, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        }
    }
}
