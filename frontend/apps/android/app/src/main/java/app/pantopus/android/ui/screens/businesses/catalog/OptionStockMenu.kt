@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.CatalogOptionCountsDto
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.CatalogModifierOptionDto
import app.pantopus.android.data.api.models.orders.ItemOptionRef
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** Where each size is counted: what is left of each, and how it is given again. */
internal data class SizeStock(
    val counts: CatalogOptionCountsDto? = null,
    /** Counts up each time the first size that ran out is to be asked for: the whole item's switch, for someone who may not change items. */
    val askFirstOut: Int = 0,
    val onCount: (count: Int, seen: Int, option: ItemOptionRef) -> Unit = { _, _, _ -> },
)

/** A size that ran out, asked how many there are now. */
private data class Asked(
    val name: String,
    val option: ItemOptionRef,
    val seen: Int,
)

/**
 * One size or extra sold out while the rest of the item is still for sale: a line that says which, and a menu with a tap for
 * each. Where each size has its own count, one that ran out asks how many there are before it is for sale again.
 */
@Composable
internal fun OptionStockMenu(
    itemId: String,
    name: String,
    groups: List<CatalogModifierGroupDto>,
    working: Boolean,
    sizes: SizeStock = SizeStock(),
    onStock: (inStock: Boolean, option: ItemOptionRef) -> Unit,
) {
    if (groups.all { it.options.isNullOrEmpty() }) return
    var isOpen by rememberSaveable(itemId) { mutableStateOf(false) }
    var asking by remember(itemId) { mutableStateOf<Asked?>(null) }
    val counts = sizes.counts

    LaunchedEffect(sizes.askFirstOut) {
        val size = counts?.options?.firstOrNull { it.left == 0 }.takeIf { sizes.askFirstOut > 0 } ?: return@LaunchedEffect
        val group = groups.firstOrNull { it.id == counts?.groupId }
        val option = group?.options?.firstOrNull { it.id == size.optionId } ?: return@LaunchedEffect
        asking = Asked(option.name, ItemOptionRef(group.id, option.id), seen = 0)
    }

    // Sold out by the shop's mark, or because none is left of it.
    fun isLeft(
        group: CatalogModifierGroupDto,
        option: CatalogModifierOptionDto,
    ): Boolean = counts?.size(group.id, option.id)?.soldOut?.not() ?: option.isLeft

    val gone = groups.flatMap { group -> group.options.orEmpty().filterNot { isLeft(group, it) } }.map { it.name }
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
                    OptionLine(option, isLeft(group, option)) {
                        isOpen = false
                        val chosen = ItemOptionRef(group.id, option.id)
                        val left = counts?.size(group.id, option.id)?.left
                        val inStock = !isLeft(group, option)
                        if (inStock && left == 0) {
                            asking = Asked(option.name, chosen, seen = 0)
                        } else {
                            onStock(inStock, chosen)
                        }
                    }
                }
            }
        }
    }
    asking?.let { asked ->
        AskCount(asked.name, onDismiss = { asking = null }) { count ->
            asking = null
            sizes.onCount(count, asked.seen, asked.option)
        }
    }
}

@Composable
private fun AskCount(
    name: String,
    onDismiss: () -> Unit,
    onSave: (Int) -> Unit,
) {
    var typed by remember(name) { mutableStateOf("") }
    val count = typed.toIntOrNull()?.takeIf { it in 0..CatalogSizesDraft.MOST }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("How many $name do you have?") },
        text = {
            PantopusTextField(
                label = "How many",
                value = typed,
                onValueChange = { new -> typed = new.filter { it in '0'..'9' }.take(6) },
                keyboardType = KeyboardType.Number,
                fieldTestTag = "businessCatalog.optionStock.count",
            )
        },
        confirmButton = { TextButton(enabled = count != null, onClick = { count?.let(onSave) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        modifier = Modifier.closesKeyboardOnTapOrScroll().testTag("businessCatalog.optionStock.ask"),
    )
}

@Composable
private fun OptionLine(
    option: CatalogModifierOptionDto,
    isLeft: Boolean,
    onTap: () -> Unit,
) {
    val now = if (isLeft) "In stock" else "Sold out"
    DropdownMenuItem(
        text = { Text(option.name, fontSize = 14.sp) },
        trailingIcon = {
            Text(
                now,
                color = if (isLeft) PantopusColors.success else PantopusColors.error,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
        },
        onClick = onTap,
        modifier = Modifier.semantics { stateDescription = now }.testTag("businessCatalog.optionStock.option.${option.id}"),
    )
}
