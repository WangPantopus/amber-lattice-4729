@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontPlace
import app.pantopus.android.ui.screens.businesses.create_business.steps.BusinessSearchField
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/** A catalog longer than this gets a search box; a shorter one is read at a glance. */
private const val LONG_CATALOG = 8

/** What is listed, and what else can be done with an item. A null action hides its line. */
internal data class CatalogMoreActions(
    val filter: BusinessCatalogFilter,
    val onFilter: (BusinessCatalogFilter) -> Unit,
    val archived: BusinessCatalogArchive,
    val onRetryArchived: () -> Unit,
    val onCopy: ((BusinessCatalogItemRow) -> Unit)?,
    val onStatus: ((BusinessCatalogItemRow, BusinessCatalogStatus) -> Unit)?,
    /** Opens the item's own link and its code; null until the business's page is known. */
    val onLink: ((BusinessCatalogItemRow) -> Unit)? = null,
    /** Opens an item's batch, or the way to its first one. */
    val onBatch: ((BusinessCatalogItemRow) -> Unit)? = null,
    /** Where the business sells, to say which locations have an item. */
    val places: List<StorefrontPlace> = emptyList(),
)

/**
 * Finding an item in a long catalog: words, which items (on the page, drafts, or archived) and which category.
 * iOS twin: `Features/Businesses/Catalog/BusinessCatalogFilters.swift`.
 */
@Composable
internal fun BusinessCatalogFilterBar(
    filter: BusinessCatalogFilter,
    onFilter: (BusinessCatalogFilter) -> Unit,
    itemCount: Int,
    categories: List<BusinessCatalogCategoryRow>,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (itemCount > LONG_CATALOG || filter.words.isNotEmpty()) {
            BusinessSearchField(
                value = filter.words,
                focused = false,
                onChange = { onFilter(filter.copy(words = it)) },
                placeholder = "Search your items",
                fieldTestTag = "businessCatalog.search",
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Choice(
                title = filter.show.label,
                isSet = filter.show != BusinessCatalogFilter.Show.All,
                options = BusinessCatalogFilter.Show.entries.map { it.label },
                onPick = { onFilter(filter.copy(show = BusinessCatalogFilter.Show.entries[it])) },
                testTag = "businessCatalog.show",
            )
            if (categories.isNotEmpty()) {
                val picked = categories.firstOrNull { it.id == filter.categoryId }
                Choice(
                    title = picked?.name ?: "Every category",
                    isSet = picked != null,
                    options = listOf("Every category") + categories.map { it.name },
                    onPick = { onFilter(filter.copy(categoryId = categories.getOrNull(it - 1)?.id)) },
                    testTag = "businessCatalog.category",
                )
            }
        }
    }
}

@Composable
private fun Choice(
    title: String,
    isSet: Boolean,
    options: List<String>,
    onPick: (Int) -> Unit,
    testTag: String,
) {
    var isOpen by remember { mutableStateOf(false) }
    val tint = if (isSet) PantopusColors.business else PantopusColors.appText
    Box {
        Row(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .padding(vertical = 4.dp)
                    .clip(CircleShape)
                    .background(if (isSet) PantopusColors.businessBg else PantopusColors.appSurface)
                    .border(1.dp, if (isSet) PantopusColors.business else PantopusColors.appBorder, CircleShape)
                    .clickable(role = Role.DropdownList) { isOpen = true }
                    .padding(horizontal = Spacing.s3)
                    .testTag(testTag),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = title,
                color = tint,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 150.dp),
            )
            PantopusIconImage(icon = PantopusIcon.ChevronDown, contentDescription = null, size = 14.dp, tint = tint)
        }
        DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
            options.forEachIndexed { index, option ->
                DropdownMenuItem(
                    text = { Text(text = option) },
                    onClick = {
                        isOpen = false
                        onPick(index)
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}
