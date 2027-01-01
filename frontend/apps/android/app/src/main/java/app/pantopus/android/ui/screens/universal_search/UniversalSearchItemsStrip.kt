@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.universal_search

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.ui.screens.businessmap.actionWords
import app.pantopus.android.ui.screens.businessmap.distanceWords
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

internal fun ItemSearchHitDto.destination() =
    UniversalSearchDestination.Item(
        businessId = business.id,
        itemId = id,
        orderable = isOrderable == true && inStock != false,
        placeId = business.location?.id,
    )

/** "Items nearby": a few things local businesses sell that fit the search, side by side above the other results. */
@Composable
internal fun ItemsNearbyStrip(
    items: UniversalSearchItems,
    onOpen: (UniversalSearchDestination) -> Unit,
    onSeeAll: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().testTag("universalSearchItems"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.ShoppingBag, contentDescription = null, size = 14.dp, tint = PantopusColors.business)
            Text(
                text = "Items nearby",
                style = PantopusTextStyle.overline,
                color = PantopusColors.appTextStrong,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            if (items.total > items.rows.size) {
                Box(
                    modifier =
                        Modifier
                            .heightIn(min = 44.dp)
                            .clickable(role = Role.Button, onClick = onSeeAll)
                            .testTag("universalSearchItemsSeeAll"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("See all ${items.total}", color = PantopusColors.primary600, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            items(items.rows, key = { it.id }) { hit -> ItemCard(hit) { onOpen(hit.destination()) } }
        }
    }
}

@Composable
private fun ItemCard(
    hit: ItemSearchHitDto,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            Modifier
                .width(164.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable(role = Role.Button, onClick = onClick)
                .testTag("universalSearchItem_${hit.id}"),
    ) {
        Box(
            modifier = Modifier.fillMaxWidth().height(92.dp).background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = catalogKindIcon(hit.kind), contentDescription = null, size = 28.dp, tint = PantopusColors.business)
            hit.imageUrl?.takeIf { it.isNotBlank() }?.let {
                AsyncImage(model = it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
        }
        Column(modifier = Modifier.padding(Spacing.s3), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                hit.name,
                color = PantopusColors.appText,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(hit.priceText ?: "Ask for the price", color = PantopusColors.appText, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            SellerLine(hit)
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s1),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(distanceWords(hit.business.distanceMiles).orEmpty(), color = PantopusColors.appTextSecondary, fontSize = 12.sp)
                actionWords(hit.isOrderable, hit.inStock, hit.bookable)?.let { (words, tone) -> CommercePill(words, tone) }
            }
        }
    }
}

/** The business's name, with the mark of a verified one. */
@Composable
private fun SellerLine(hit: ItemSearchHitDto) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            hit.business.name.orEmpty(),
            color = PantopusColors.appTextSecondary,
            fontSize = 12.5.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (hit.business.verified == true) {
            PantopusIconImage(
                icon = PantopusIcon.BadgeCheck,
                contentDescription = "Verified business",
                size = 14.dp,
                tint = PantopusColors.business,
            )
        }
    }
}
