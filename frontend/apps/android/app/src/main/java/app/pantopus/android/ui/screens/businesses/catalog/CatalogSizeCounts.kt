@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.CatalogOptionCountsDto
import app.pantopus.android.data.api.models.businesses.CatalogSizeCountRequest
import app.pantopus.android.data.api.models.businesses.CatalogSizeDto
import app.pantopus.android.data.api.models.businesses.CatalogSizesToSend
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.components.ChipPickerStyle
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.components.switchName
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/**
 * A count for each size (or flavor, or color) of an item (`docs/product/stock-by-size/api.md`): what the item's form holds of
 * it, what it sends, and its switch and number fields. iOS twin: `CatalogSizeCounts.swift`; web's `SizeCounts.tsx`.
 */
data class CatalogSizesDraft(
    /** "Count each Size by itself": the group counted one by one; null for one count. */
    val countBy: String? = null,
    /** What is typed for each size, by option id. */
    val counts: Map<String, String> = emptyMap(),
    /** As the item came, where each size was counted. */
    val was: SeededSizes? = null,
    /** A till sends its count, or it is offered as a batch: one count. */
    val oneCountOnly: Boolean = false,
) {
    /** Those sizes as the server has them now: shown, and what is seen from here on. The rest of the form stays. */
    fun saw(now: Map<String, Int>): CatalogSizesDraft =
        copy(
            counts = counts + now.mapValues { it.value.toString() },
            // Somebody else started counting them while this form did: from here on it has seen what they gave.
            was =
                (was?.takeIf { it.groupId == countBy } ?: countBy?.let { SeededSizes(it, emptyMap(), doubtful = false) })
                    ?.let { it.copy(seen = it.seen + now) },
        )

    companion object {
        const val MOST = 100_000

        fun from(row: BusinessCatalogItemRow): CatalogSizesDraft {
            val oneOnly = row.syncedBy == "square" || row.syncedBy == "shopify" || row.batch != null
            val now = row.optionCounts ?: return CatalogSizesDraft(oneCountOnly = oneOnly)
            return CatalogSizesDraft(
                countBy = now.groupId,
                counts = now.options.associate { it.optionId to it.left.toString() },
                was = SeededSizes(now.groupId, now.options.associate { it.optionId to it.left }, now.doubtful == true),
                oneCountOnly = oneOnly,
            )
        }
    }
}

/** What each size had when the item came. */
data class SeededSizes(
    val groupId: String,
    val seen: Map<String, Int>,
    val doubtful: Boolean,
)

private const val MOST_DIGITS = 6

/** Its choices as they will be saved: the ones with a name. */
internal val CatalogOptionGroupDraft.namedOptions: List<CatalogOptionDraft> get() = options.filter { it.name.isNotBlank() }

internal val CatalogOptionGroupDraft.word: String get() = name.trim()

/** Everybody chooses one of them, and only one: each can then have a count. */
internal val CatalogOptionGroupDraft.canBeCounted: Boolean
    get() = required && !many && word.isNotEmpty() && namedOptions.isNotEmpty()

/** The group counted one by one; null where the item has one count. */
internal val BusinessCatalogItemDraft.countedGroup: CatalogOptionGroupDraft?
    get() = if (counting.oneCountOnly) null else options.firstOrNull { it.id == counting.countBy }

private fun BusinessCatalogItemDraft.typed(optionId: String): Int? = counting.counts[optionId]?.trim()?.toIntOrNull()

/** What the typed sizes add up to; an empty one adds nothing. */
internal fun BusinessCatalogItemDraft.sizeTotal(group: CatalogOptionGroupDraft): Int = group.namedOptions.sumOf { typed(it.id) ?: 0 }

/** The first thing to fix in the sizes, where they are counted. */
internal val BusinessCatalogItemDraft.sizeError: String?
    get() {
        val group = countedGroup?.takeIf { orderable == true && canBeOrdered } ?: return null
        val missing = group.namedOptions.any { option -> typed(option.id)?.let { it in 0..CatalogSizesDraft.MOST } != true }
        return when {
            missing -> "Enter how many you have of each ${group.word}."
            sizeTotal(group) > CatalogSizesDraft.MOST -> "An item can have up to 100,000."
            else -> null
        }
    }

/** What is said of the sizes: nothing while nothing about them changed, so that what was sold meanwhile stays sold. */
internal val BusinessCatalogItemDraft.sizesToSend: CatalogSizesToSend
    get() {
        val group =
            countedGroup ?: return if (counting.was == null) CatalogSizesToSend.Unchanged else CatalogSizesToSend.Ended
        val was = counting.was?.takeIf { it.groupId == group.id }
        val counts = group.namedOptions.map { CatalogSizeCountRequest(it.id, typed(it.id) ?: 0, was?.seen?.get(it.id)) }
        val changed = was == null || was.doubtful || counts.any { it.left != it.seen }
        return if (changed) CatalogSizesToSend.Counted(group.id, counts) else CatalogSizesToSend.Unchanged
    }

/** "Count each Size by itself": the switch, and one number for each size in place of the one count. */
@Composable
internal fun CatalogSizeCountsSection(
    draft: BusinessCatalogItemDraft,
    onChange: (CatalogSizesDraft) -> Unit,
) {
    val counting = draft.counting
    val groups = draft.options.filter { it.canBeCounted }
    val counted = draft.countedGroup
    val first = counted ?: groups.firstOrNull()
    if (counting.oneCountOnly || first == null) return
    // The shop's own word: "Size", "Flavor".
    val word = first.word.ifEmpty { "one" }
    val title = "Count each $word by itself"
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Text(title, color = PantopusColors.appText, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Switch(
                checked = counted != null,
                onCheckedChange = { on -> onChange(counting.copy(countBy = groups.firstOrNull()?.id.takeIf { on })) },
                colors =
                    SwitchDefaults.colors(checkedThumbColor = PantopusColors.appTextInverse, checkedTrackColor = PantopusColors.business),
                modifier = Modifier.switchName(title).testTag("businessCatalog.editor.countBySize"),
            )
        }
        if (counted != null) {
            if (groups.size > 1) {
                Caption("Which one is counted")
                ChipPicker(
                    options = groups.map { ChipPickerOption(id = it.id, label = it.word) },
                    selectedId = counted.id,
                    // Tapping the chosen one again would clear it: one is always chosen.
                    onSelectionChange = { onChange(counting.copy(countBy = it ?: counted.id)) },
                    style = ChipPickerStyle.Tinted,
                    testTag = "businessCatalog.editor.countedGroup",
                )
            }
            SizeFields(draft, counted, word, onChange)
        }
    }
}

@Composable
private fun SizeFields(
    draft: BusinessCatalogItemDraft,
    group: CatalogOptionGroupDraft,
    word: String,
    onChange: (CatalogSizesDraft) -> Unit,
) {
    val counting = draft.counting
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Caption("How many are left of each $word")
        group.namedOptions.forEach { option ->
            PantopusTextField(
                label = option.name.trim(),
                value = counting.counts[option.id].orEmpty(),
                onValueChange = { new ->
                    val digits = new.filter { it in '0'..'9' }.take(MOST_DIGITS)
                    onChange(counting.copy(counts = counting.counts + (option.id to digits)))
                },
                keyboardType = KeyboardType.Number,
                fieldTestTag = "businessCatalog.editor.size.${option.id}",
            )
        }
        Text(
            "Total: ${draft.sizeTotal(group)}",
            color = PantopusColors.appText,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.testTag("businessCatalog.editor.sizeTotal"),
        )
        if (counting.was?.doubtful == true && counting.was.groupId == group.id) {
            Text("Count each $word again.", color = PantopusColors.warning, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
        draft.sizeError?.let {
            Text(
                it,
                style = PantopusTextStyle.caption,
                color = PantopusColors.error,
                modifier = Modifier.testTag("businessCatalog.editor.sizes.error"),
            )
        }
    }
}

@Composable
private fun Caption(text: String) {
    Text(text, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary, modifier = Modifier.fillMaxWidth())
}

/** Counted by size with none left: its own switch can't say how many, so the sizes are asked. */
internal val BusinessCatalogItemRow.asksBySize: Boolean get() = optionCounts != null && stockLeft == 0

/** Every size with what it has and what was typed; null while nothing was typed, or something can't be saved. */
private fun entered(
    counts: CatalogOptionCountsDto,
    typed: Map<String, String>,
): List<CatalogSizeCountRequest>? {
    if (typed.values.all { it.isEmpty() }) return null
    return counts.options.map { size ->
        val text = typed[size.optionId].orEmpty()
        val left = if (text.isEmpty()) size.left else text.toIntOrNull()?.takeIf { it <= CatalogSizesDraft.MOST } ?: return null
        CatalogSizeCountRequest(size.optionId, left, size.left)
    }
}

/** "How many are left of each Size": one field each, asked in place of the switch. A field left empty stays as it is. */
@Composable
internal fun CatalogSizeRestockDialog(
    name: String,
    counts: CatalogOptionCountsDto,
    onDismiss: () -> Unit,
    /** Saves them; answers with the server's words where it refused, else null. */
    onSave: (List<CatalogSizeCountRequest>, (String?) -> Unit) -> Unit,
) {
    var typed by remember { mutableStateOf(emptyMap<String, String>()) }
    var refused by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    val ready = entered(counts, typed)
    AlertDialog(
        onDismissRequest = { if (!saving) onDismiss() },
        title = { Text("How many are left of each ${counts.groupName.ifEmpty { "one" }}") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text(name, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                counts.options.forEach { size ->
                    PantopusTextField(
                        label = size.name,
                        value = typed[size.optionId].orEmpty(),
                        onValueChange = { new -> typed = typed + (size.optionId to new.filter { it in '0'..'9' }.take(MOST_DIGITS)) },
                        placeholder = size.left.toString(),
                        keyboardType = KeyboardType.Number,
                        fieldTestTag = "businessCatalog.restock.${size.optionId}",
                    )
                }
                refused?.let {
                    Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("businessCatalog.restock.refused"))
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = ready != null && !saving,
                onClick = {
                    ready?.let { sizes ->
                        saving = true
                        onSave(sizes) { words ->
                            saving = false
                            if (words == null) onDismiss() else refused = words
                        }
                    }
                },
            ) { Text(if (saving) "Saving…" else "Save") }
        },
        dismissButton = { TextButton(enabled = !saving, onClick = onDismiss) { Text("Cancel") } },
        modifier = Modifier.closesKeyboardOnTapOrScroll().testTag("businessCatalog.restock"),
    )
}

/** "Small 3 · Medium 5 · Large sold out": a size stays with its number at the end of a line. */
internal val CatalogOptionCountsDto.line: String
    get() = options.joinToString("\u00A0· ") { "${it.name}\u00A0${if (it.soldOut) "sold\u00A0out" else it.left.toString()}" }

internal val CatalogOptionCountsDto.againWords: String?
    get() = "Count each ${groupName.ifEmpty { "one" }} again.".takeIf { doubtful == true }

internal fun CatalogOptionCountsDto.size(
    group: String,
    option: String,
): CatalogSizeDto? = if (groupId == group) options.firstOrNull { it.optionId == option } else null

/** The line of sizes under an item's total, in the lists. */
@Composable
internal fun CatalogSizeLine(
    counts: CatalogOptionCountsDto,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier) {
        Text(counts.line, color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        counts.againWords?.let { Text(it, color = PantopusColors.warning, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) }
    }
}
