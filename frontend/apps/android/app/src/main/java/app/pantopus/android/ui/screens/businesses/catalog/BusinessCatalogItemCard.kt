@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.ItemBatchDto
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.business_profile.storefront.onlyAtWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/** An item's photo, cropped to a rounded square; a list row and the item's editor draw it. */
@Composable
internal fun CatalogItemPicture(
    url: String,
    size: Dp,
    modifier: Modifier = Modifier,
) {
    AsyncImage(
        model = url,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier =
            modifier
                .size(size)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg),
    )
}

/**
 * One catalog row: reorder chevrons · photo · name + badges + meta · price · what else can be done with it. A null
 * action hides its control.
 */
@Composable
internal fun BusinessCatalogItemCard(
    row: BusinessCatalogItemRow,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onEdit: (() -> Unit)?,
    onMove: ((BusinessCatalogMoveDirection) -> Unit)?,
    onCopy: (() -> Unit)?,
    onStatus: ((BusinessCatalogStatus) -> Unit)?,
    onDelete: (() -> Unit)?,
    onLink: (() -> Unit)? = null,
    /** Its batch, or the way to offer one; null for what can't be one. */
    onBatch: (() -> Unit)? = null,
    storefront: CatalogStorefrontActions? = null,
    /** Where the business sells: says which of them have the item. */
    places: List<StorefrontPlace> = emptyList(),
) {
    CatalogCard(testTag = "businessCatalog.item.${row.id}") {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            if (onMove != null) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    ReorderChevron(
                        icon = PantopusIcon.ChevronUp,
                        enabled = canMoveUp,
                        description = "Move ${row.name} up",
                        testTag = "businessCatalog.moveUp.${row.id}",
                        onClick = { onMove(BusinessCatalogMoveDirection.Up) },
                    )
                    ReorderChevron(
                        icon = PantopusIcon.ChevronDown,
                        enabled = canMoveDown,
                        description = "Move ${row.name} down",
                        testTag = "businessCatalog.moveDown.${row.id}",
                        onClick = { onMove(BusinessCatalogMoveDirection.Down) },
                    )
                }
            }
            Row(
                modifier = Modifier.weight(1f).then(if (onEdit != null) Modifier.clickable(onClick = onEdit) else Modifier),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                row.imageUrl?.let { CatalogItemPicture(it, 44.dp) }
                ItemWords(row, places, Modifier.weight(1f))
                row.priceLabel?.let {
                    val isDonation = row.kind == BusinessCatalogKind.Donation
                    Text(
                        text = it,
                        color = if (isDonation) PantopusColors.appTextSecondary else PantopusColors.appText,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
            if (listOfNotNull(onBatch, onLink, onCopy, onStatus, onDelete).isNotEmpty()) {
                MoreMenu(row, canMoveUp, canMoveDown, onMove, onCopy, onStatus, onDelete, onLink, onBatch)
            }
        }
        // A batch that is over isn't in stock, whatever its count says.
        val hasStock = row.batch?.isOpen != false && (row.orderable == true || row.syncedBy != null)
        if (storefront != null && hasStock) {
            CatalogItemStock(row, storefront, onBatch)
        } else {
            row.optionCounts?.let { CatalogSizeLine(it, Modifier.testTag("businessCatalog.sizes.${row.id}")) }
        }
    }
}

/** An archived item, and the way back. */
@Composable
internal fun BusinessCatalogArchivedCard(
    row: BusinessCatalogItemRow,
    onPutBack: (() -> Unit)?,
) {
    CatalogCard(testTag = "businessCatalog.archived.${row.id}") {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            row.imageUrl?.let { CatalogItemPicture(it, 44.dp, Modifier.alpha(0.6f)) }
            Column(modifier = Modifier.weight(1f)) {
                Text(text = row.name, color = PantopusColors.appText, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    text = listOfNotNull(row.metaLabel, row.priceLabel).joinToString(" · "),
                    color = PantopusColors.appTextSecondary,
                    fontSize = 11.sp,
                )
            }
            TextButton(
                onClick = { onPutBack?.invoke() },
                enabled = onPutBack != null,
                modifier =
                    Modifier
                        .semantics { contentDescription = "Put ${row.name} back on your page" }
                        .testTag("businessCatalog.putBack.${row.id}"),
            ) {
                Text(text = "Put back", color = PantopusColors.business, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun CatalogCard(
    testTag: String,
    content: @Composable () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .testTag(testTag),
    ) { content() }
}

@Composable
private fun ItemWords(
    row: BusinessCatalogItemRow,
    places: List<StorefrontPlace>,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                text = row.name,
                color = PantopusColors.appText,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = (-0.1).sp,
                maxLines = 2,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (row.kind == BusinessCatalogKind.Donation) CatalogBadge("Donation", PantopusColors.business, PantopusColors.businessBg)
            if (row.isFeatured) {
                PantopusIconImage(
                    icon = PantopusIcon.Star,
                    contentDescription = "Featured",
                    size = 12.dp,
                    strokeWidth = 2.2f,
                    tint = PantopusColors.warning,
                )
            }
            if (row.taxDeductible) CatalogBadge("Tax-deductible", PantopusColors.success, PantopusColors.successBg)
            if (row.status == BusinessCatalogStatus.Draft) CatalogBadge("Draft", PantopusColors.warning, PantopusColors.warningBg)
        }
        Text(text = row.metaLabel, color = PantopusColors.appTextSecondary, fontSize = 11.sp)
        row.categoryName?.takeIf { it.isNotEmpty() }?.let {
            Text(text = it, color = PantopusColors.appTextMuted, fontSize = 10.5.sp)
        }
        if (places.isNotEmpty() && row.soldAt.isNotEmpty()) {
            if (places.none { it.id in row.soldAt }) {
                Text(
                    text = "Its location was removed. Open it to choose where it's sold.",
                    color = PantopusColors.warning,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            } else {
                onlyAtWords(row.soldAt, places)?.let { Text(text = it, color = PantopusColors.appTextSecondary, fontSize = 11.sp) }
            }
        }
        row.batch?.let {
            val until =
                when {
                    it.stateNow() == ItemBatchDto.OFF -> "Orders stopped"
                    it.isOpen -> it.orderWords
                    else -> it.closedWords
                }
            Text(
                text = "Batch: ${it.pickupLine}\n$until",
                color = if (it.isOpen) PantopusColors.appText else PantopusColors.appTextMuted,
                fontSize = 11.sp,
                modifier = Modifier.testTag("businessCatalog.batch.${row.id}"),
            )
        }
    }
}

/** Everything else, by name: a bin alone said nothing of what it did. */
@Composable
private fun MoreMenu(
    row: BusinessCatalogItemRow,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onMove: ((BusinessCatalogMoveDirection) -> Unit)?,
    onCopy: (() -> Unit)?,
    onStatus: ((BusinessCatalogStatus) -> Unit)?,
    onDelete: (() -> Unit)?,
    onLink: (() -> Unit)?,
    onBatch: (() -> Unit)?,
) {
    var isOpen by remember { mutableStateOf(false) }

    @Composable
    fun line(
        text: String,
        color: Color = PantopusColors.appText,
        action: () -> Unit,
    ) = DropdownMenuItem(
        text = { Text(text = text, color = color) },
        onClick = {
            isOpen = false
            action()
        },
    )
    Box {
        Box(
            modifier =
                Modifier
                    .size(width = 36.dp, height = 44.dp)
                    .clickable { isOpen = true }
                    .semantics { contentDescription = "More for ${row.name}" }
                    .testTag("businessCatalog.more.${row.id}"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MoreVertical,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
        DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
            onBatch?.let { line(if (row.batch == null) "Offer a batch" else "Batch", action = it) }
            onLink?.let { line("Link and code", action = it) }
            onCopy?.let { line("Copy into a new item", action = it) }
            onStatus?.let { set ->
                if (row.status == BusinessCatalogStatus.Draft) {
                    line("Show on your page") { set(BusinessCatalogStatus.Active) }
                } else {
                    line("Hide from your page") { set(BusinessCatalogStatus.Draft) }
                }
            }
            if (onMove != null && canMoveUp) line("Move to the top") { onMove(BusinessCatalogMoveDirection.Top) }
            if (onMove != null && canMoveDown) line("Move to the end") { onMove(BusinessCatalogMoveDirection.End) }
            onDelete?.let { line("Archive", PantopusColors.error, it) }
        }
    }
}

@Composable
private fun ReorderChevron(
    icon: PantopusIcon,
    enabled: Boolean,
    description: String,
    testTag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(width = 26.dp, height = 20.dp)
                .alpha(if (enabled) 1f else 0.35f)
                .clickable(enabled = enabled, onClick = onClick)
                .semantics { contentDescription = description }
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 16.dp,
            strokeWidth = 2.2f,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun CatalogBadge(
    text: String,
    tint: Color,
    background: Color,
) {
    Box(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.xs))
                .background(background)
                .padding(horizontal = 6.dp, vertical = 1.dp),
    ) {
        Text(text = text, color = tint, fontSize = 9.5.sp, fontWeight = FontWeight.SemiBold)
    }
}
