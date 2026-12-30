@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.CatalogModifierOptionDto
import app.pantopus.android.data.api.models.orders.ItemOptionRef
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** One size or extra sold out while the rest of the item is still for sale: a line that says which, and a menu with a tap for each. */
@Composable
internal fun OptionStockMenu(
    itemId: String,
    name: String,
    groups: List<CatalogModifierGroupDto>,
    working: Boolean,
    onStock: (inStock: Boolean, option: ItemOptionRef) -> Unit,
) {
    if (groups.all { it.options.isNullOrEmpty() }) return
    var isOpen by rememberSaveable(itemId) { mutableStateOf(false) }
    val gone = groups.flatMap { it.options.orEmpty() }.filterNot { it.isLeft }.map { it.name }
    Box {
        Box(
            contentAlignment = Alignment.CenterStart,
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(enabled = !working, role = Role.Button, onClickLabel = "Mark one option of $name sold out or back") {
                        isOpen = true
                    }.testTag("businessCatalog.optionStock.$itemId"),
        ) {
            Text(
                if (gone.isEmpty()) "One option sold out?" else "Sold out: ${gone.joinToString(", ")}",
                color = if (gone.isEmpty()) PantopusColors.business else PantopusColors.error,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        DropdownMenu(expanded = isOpen, onDismissRequest = { isOpen = false }) {
            groups.forEach { group ->
                Text(
                    group.name,
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = Spacing.s3, vertical = Spacing.s1),
                )
                group.options.orEmpty().forEach { option ->
                    OptionLine(option) {
                        isOpen = false
                        onStock(!option.isLeft, ItemOptionRef(group.id, option.id))
                    }
                }
            }
        }
    }
}

@Composable
private fun OptionLine(
    option: CatalogModifierOptionDto,
    onTap: () -> Unit,
) {
    val now = if (option.isLeft) "In stock" else "Sold out"
    DropdownMenuItem(
        text = { Text(option.name, fontSize = 14.sp) },
        trailingIcon = {
            Text(
                now,
                color = if (option.isLeft) PantopusColors.success else PantopusColors.error,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
        },
        onClick = onTap,
        modifier = Modifier.semantics { stateDescription = now }.testTag("businessCatalog.optionStock.option.${option.id}"),
    )
}
