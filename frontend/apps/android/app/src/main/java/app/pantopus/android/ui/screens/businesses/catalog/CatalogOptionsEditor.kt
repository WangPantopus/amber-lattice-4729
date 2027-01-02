@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.CatalogModifierGroupDto
import app.pantopus.android.data.api.models.orders.CatalogModifierOptionDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.switchName
import app.pantopus.android.ui.screens.scheduling._shared.MoneyAndFlag
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.UUID

/** One option as it is typed; [price] is what it adds, in dollars, blank for nothing. */
data class CatalogOptionDraft(
    val id: String = newOptionId(),
    val name: String = "",
    val price: String = "",
)

/** One group of options ("Size") as it is typed. iOS twin: `CatalogOptionsEditor.swift`. */
data class CatalogOptionGroupDraft(
    val id: String = newOptionId(),
    val name: String = "",
    val required: Boolean = false,
    val many: Boolean = false,
    /** The limit it came with ("up to 2"), kept while "More than one" stays on. */
    val limit: Int? = null,
    val options: List<CatalogOptionDraft> = listOf(CatalogOptionDraft()),
) {
    private val named: List<CatalogOptionDraft> get() = options.filter { it.name.isNotBlank() }
    private val isEmpty: Boolean get() = name.isBlank() && named.isEmpty()

    /** The group as the server takes it; null for one left empty. */
    fun asGroup(): CatalogModifierGroupDto? {
        if (isEmpty) return null
        return CatalogModifierGroupDto(
            id = id,
            name = name.trim(),
            required = required,
            maxSelect = if (many) minOf(limit ?: named.size, named.size) else 1,
            options =
                named.map {
                    CatalogModifierOptionDto(
                        id = it.id,
                        name = it.name.trim(),
                        priceDeltaCents = BusinessCatalogItemDraft.centsOf(it.price) ?: 0,
                    )
                },
        )
    }

    companion object {
        const val MOST_GROUPS = 8
        const val MOST_OPTIONS = 20
        private const val MOST_NAME = 60

        fun from(group: CatalogModifierGroupDto): CatalogOptionGroupDraft {
            val options = group.options.orEmpty()
            val most = group.maxSelect ?: 1
            return CatalogOptionGroupDraft(
                id = group.id,
                name = group.name,
                required = group.required == true,
                many = most > 1,
                limit = most.takeIf { it > 1 && it < options.size },
                options =
                    options.map {
                        val adds = it.priceDeltaCents?.takeIf { cents -> cents != 0 }
                        CatalogOptionDraft(id = it.id, name = it.name, price = adds?.let(MoneyAndFlag::editText).orEmpty())
                    },
            )
        }

        /** The first thing to fix before these can be saved. */
        fun problem(groups: List<CatalogOptionGroupDraft>): String? = groups.filterNot { it.isEmpty }.firstNotNullOfOrNull { problemIn(it) }

        private fun problemIn(group: CatalogOptionGroupDraft): String? {
            val name = group.name.trim()
            val wrong = group.named.firstOrNull { it.price.isNotBlank() && BusinessCatalogItemDraft.centsOf(it.price) == null }
            return when {
                name.isEmpty() -> "Name each group of options, like Size or Milk."
                name.length > MOST_NAME || group.named.any { it.name.trim().length > MOST_NAME } ->
                    "Keep each name to 60 characters or fewer."
                group.named.isEmpty() -> "Add at least one option to $name, or remove it."
                wrong != null -> "In $name, enter what ${wrong.name.trim()} adds in dollars, like 1 or 0.50."
                else -> null
            }
        }
    }
}

/** Letters and digits, as the server takes ids. */
private fun newOptionId(): String = UUID.randomUUID().toString().replace("-", "").take(13)

/** What a customer picks with an item: "Size" (one of them), "Extras" (as many as they like), each with what it adds. */
@Composable
internal fun CatalogOptionsEditor(
    groups: List<CatalogOptionGroupDraft>,
    /** The group counted one by one: it stays chosen by everybody, one at a time. */
    counted: String? = null,
    onChange: (List<CatalogOptionGroupDraft>) -> Unit,
) {
    val set = { changed: CatalogOptionGroupDraft -> onChange(groups.map { if (it.id == changed.id) changed else it }) }
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        groups.forEach { group -> GroupCard(group, group.id == counted, set) { onChange(groups.filterNot { it.id == group.id }) } }
        if (groups.size < CatalogOptionGroupDraft.MOST_GROUPS) {
            AddLine("Add options, like sizes or extras", "businessCatalog.editor.options.addGroup") {
                onChange(groups + CatalogOptionGroupDraft())
            }
        }
    }
}

@Composable
private fun GroupCard(
    group: CatalogOptionGroupDraft,
    isCounted: Boolean,
    set: (CatalogOptionGroupDraft) -> Unit,
    onRemove: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.Bottom) {
            PantopusTextField(
                label = "What they choose",
                value = group.name,
                onValueChange = { set(group.copy(name = it)) },
                placeholder = "Size",
                fieldTestTag = "businessCatalog.editor.options.name",
                modifier = Modifier.weight(1f),
            )
            RemoveButton("Remove ${group.name.ifBlank { "these options" }}", onRemove)
        }
        Rule("They have to choose", group.required, enabled = !isCounted) { set(group.copy(required = it)) }
        Rule("More than one", group.many, enabled = !isCounted) { set(group.copy(many = it)) }
        if (isCounted) {
            Text(
                "Each ${group.word} has its own count, so people have to choose exactly one.",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
            )
        }
        group.options.forEach { option ->
            val change = { changed: CatalogOptionDraft ->
                set(group.copy(options = group.options.map { if (it.id == changed.id) changed else it }))
            }
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                PantopusTextField(
                    label = "Option",
                    value = option.name,
                    onValueChange = { change(option.copy(name = it)) },
                    placeholder = "16 oz",
                    fieldTestTag = "businessCatalog.editor.options.option",
                    modifier = Modifier.weight(1f),
                )
                PantopusTextField(
                    label = "Adds ($)",
                    value = option.price,
                    onValueChange = { change(option.copy(price = it)) },
                    placeholder = "0",
                    keyboardType = KeyboardType.Decimal,
                    fieldTestTag = "businessCatalog.editor.options.price",
                    modifier = Modifier.width(96.dp),
                )
                RemoveButton("Remove ${option.name.ifBlank { "this option" }}") {
                    set(group.copy(options = group.options.filterNot { it.id == option.id }))
                }
            }
        }
        if (group.options.size < CatalogOptionGroupDraft.MOST_OPTIONS) {
            AddLine("Add an option", "businessCatalog.editor.options.add") {
                set(group.copy(options = group.options + CatalogOptionDraft()))
            }
        }
    }
}

@Composable
private fun Rule(
    title: String,
    checked: Boolean,
    enabled: Boolean = true,
    onToggle: (Boolean) -> Unit,
) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(text = title, color = PantopusColors.appText, fontSize = 13.sp, modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = onToggle,
            enabled = enabled,
            colors = SwitchDefaults.colors(checkedThumbColor = PantopusColors.appTextInverse, checkedTrackColor = PantopusColors.business),
            modifier = Modifier.switchName(title),
        )
    }
}

@Composable
private fun AddLine(
    text: String,
    testTag: String,
    onClick: () -> Unit,
) {
    TextButton(onClick = onClick, modifier = Modifier.testTag(testTag)) {
        Text(text = "+ $text", color = PantopusColors.business, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun RemoveButton(
    description: String,
    onClick: () -> Unit,
) {
    IconButton(onClick = onClick) {
        PantopusIconImage(icon = PantopusIcon.X, contentDescription = description, size = 16.dp, tint = PantopusColors.appTextSecondary)
    }
}
