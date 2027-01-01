@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceThumb
import app.pantopus.android.ui.screens.orders.catalogKindIcon
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Spacing

/** "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM" and "Order until Fri, Jan 1, 12:00 PM", as the server says them. */
@Composable
internal fun BatchWords(
    batch: ItemBatchDto,
    modifier: Modifier = Modifier,
    size: TextUnit = 12.5.sp,
) {
    val palette = commercePalette
    Column(modifier = modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(batch.pickupWords, color = palette.text, fontSize = size, fontWeight = FontWeight.SemiBold)
        Text(batch.orderWords, color = palette.textSecondary, fontSize = size)
    }
}

/** What the link of a batch opens once it is sold out, too late, or stopped by its shop: always under its name. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun StorefrontItemGone(
    item: StorefrontItem,
    businessName: String?,
    onDismiss: () -> Unit,
    /** The way to be told when it is back, on the shop's own page. */
    watch: @Composable () -> Unit,
) {
    val palette = commercePalette
    val batch = item.batch ?: return
    val shop = businessName ?: shopNameHere() ?: "this business"
    val happened =
        when (batch.stateNow()) {
            ItemBatchDto.CLOSED -> batch.closedWords
            ItemBatchDto.OFF -> "$shop isn't offering this right now"
            else -> "Sold out"
        }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = palette.surface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5)
                    .testTag("storefront.itemGone"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                CommerceThumb(imageUrl = item.imageUrl, icon = catalogKindIcon(item.kind), size = 72.dp, modifier = Modifier.alpha(0.5f))
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Text(
                        item.name,
                        color = palette.text,
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.semantics { heading() },
                    )
                    // What happened first. A next step for what can't be had goes below it, above the way to the rest of the shop.
                    Text(
                        happened,
                        color = palette.text,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.testTag("storefront.itemGone.why"),
                    )
                    Text(item.priceLabel, color = palette.textSecondary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            if (batch.stateNow() != ItemBatchDto.OFF) {
                Text(
                    "It was for ${batch.pickupWords.replaceFirst("Pickup", "pickup")}.",
                    color = palette.textSecondary,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
            Text(
                "Keep the link: when $shop offers it again, it opens here.",
                color = palette.textSecondary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
            watch()
            CommerceButton(
                title = if (businessName == null && sellsMoreHere(item.id)) "See what else $shop has" else "Close",
                onClick = onDismiss,
                minHeight = 52.dp,
                modifier = Modifier.fillMaxWidth().testTag("storefront.itemGone.more"),
            )
        }
    }
}
