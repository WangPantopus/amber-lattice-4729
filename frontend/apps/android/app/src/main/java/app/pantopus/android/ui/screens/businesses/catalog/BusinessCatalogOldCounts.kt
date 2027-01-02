@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Why the business is asked about a count. */
sealed interface CountAsk {
    /** Over a week old; when it was counted, where that is known. */
    data class Old(
        val countedAt: String?,
    ) : CountAsk

    /** Nobody has said when. It matters only where orders are accepted right away. */
    data object Undated : CountAsk
}

/** What the list does. */
internal data class OldCountActions(
    /** Orders are accepted right away, but not for these. */
    val waits: Boolean,
    val onKeep: (List<Pair<BusinessCatalogItemRow, Int>>) -> Unit,
    /** Opens an item whose sizes are counted one by one; null for someone who may not change items. */
    val onChange: ((BusinessCatalogItemRow) -> Unit)? = null,
)

// Shown at once; the rest with a tap.
private const val FIRST = 5
private const val MOST = 100_000
private const val MOST_DIGITS = 6

internal fun BusinessCatalogItemRow.countIsAsked(waits: Boolean): Boolean =
    status == BusinessCatalogStatus.Active && orderable == true && stockLeft != null &&
        (countAsk is CountAsk.Old || (waits && countAsk == CountAsk.Undated))

/** What is said once the numbers were sent: of one item by its name, of several how many. */
internal fun keptWords(
    counts: List<Pair<BusinessCatalogItemRow, Int>>,
    kept: Int,
    problem: String?,
): String {
    val (row, count) = counts.first()
    return when {
        counts.size == 1 && problem != null -> problem
        counts.size == 1 && count == 0 -> "${row.name} is marked sold out."
        counts.size == 1 && count == row.stockLeft -> "${row.name}: $count, still right."
        counts.size == 1 -> "${row.name}: $count now."
        problem != null -> "${counts.size - kept} didn't go through or changed meanwhile. Please look again."
        else -> "$kept counts are still right."
    }
}

private fun introWords(
    rows: List<BusinessCatalogItemRow>,
    waits: Boolean,
): String {
    val one = rows.size == 1
    val how = if (rows.any { it.countAsk == CountAsk.Undated }) "old, or nobody has said when it was made" else "over a week old"
    val what =
        if (waits) {
            "Until you answer, orders for them wait for your yes instead of being accepted right away."
        } else {
            "Until you answer, customers read that ${if (one) "it" else "they"} may have run out."
        }
    return "${if (one) "One count is" else "${rows.size} counts are"} $how. $what"
}

/** "December 19", with the year where it is another one. */
private fun countedDay(iso: String?): String? {
    val day = commerceInstant(iso)?.atZone(ZoneId.systemDefault())?.toLocalDate() ?: return null
    return day.format(DateTimeFormatter.ofPattern(if (day.year == LocalDate.now().year) "MMMM d" else "MMMM d, yyyy", Locale.US))
}

/** "Do you still have these?": counts made by hand over a week ago, each with its number and one button, or all at once. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BusinessCatalogOldCounts(
    rows: List<BusinessCatalogItemRow>,
    actions: OldCountActions,
    working: Set<String>,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    val typed = remember { mutableStateMapOf<String, String>() }
    var showsAll by rememberSaveable { mutableStateOf(false) }
    val shown = if (showsAll) rows else rows.take(FIRST)
    val untouched = shown.filter { it.id !in typed }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(palette.accentBg)
                .border(1.dp, palette.accent.copy(alpha = 0.35f), shape)
                .padding(14.dp)
                .testTag("businessCatalog.oldCounts"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            "Do you still have these?",
            color = palette.text,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Text(introWords(rows, actions.waits), color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
        shown.forEach { row ->
            HorizontalDivider(color = palette.borderSubtle)
            CountLine(
                row = row,
                text = typed[row.id] ?: "${row.stockLeft}",
                working = row.id in working,
                onText = { new ->
                    val digits = new.filter { it in '0'..'9' }.take(MOST_DIGITS)
                    if (digits == "${row.stockLeft}") typed.remove(row.id) else typed[row.id] = digits
                },
                onKeep = { count ->
                    typed.remove(row.id)
                    actions.onKeep(listOf(row to count))
                },
                onChange = actions.onChange,
            )
        }
        if (untouched.size > 1 || shown.size < rows.size) {
            HorizontalDivider(color = palette.borderSubtle)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                if (untouched.size > 1) {
                    val all = "All ${untouched.size} are still right"
                    QuietAnswer(all, enabled = working.isEmpty(), tag = "businessCatalog.oldCounts.all") {
                        actions.onKeep(untouched.map { it to (it.stockLeft ?: 0) })
                    }
                }
                if (shown.size < rows.size) QuietAnswer("Show all ${rows.size}", tag = "businessCatalog.oldCounts.more") { showsAll = true }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CountLine(
    row: BusinessCatalogItemRow,
    text: String,
    working: Boolean,
    onText: (String) -> Unit,
    onKeep: (Int) -> Unit,
    onChange: ((BusinessCatalogItemRow) -> Unit)?,
) {
    val palette = commercePalette
    val focus = LocalFocusManager.current
    val count = text.toIntOrNull()?.takeIf { it in 0..MOST }
    val send = {
        if (count != null && !working) {
            focus.clearFocus()
            onKeep(count)
        }
    }
    val title =
        when {
            working -> "Saving…"
            count == null || count == row.stockLeft -> "Still right"
            count == 0 -> "Sold out"
            else -> "Save $count"
        }
    val counted = (row.countAsk as? CountAsk.Old)?.let { countedDay(it.countedAt) }
    FlowRow(
        modifier = Modifier.fillMaxWidth().testTag("businessCatalog.oldCount.${row.id}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(Modifier.weight(1f).widthIn(min = 120.dp).align(Alignment.CenterVertically)) {
            Text(row.name, color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(
                "${row.stockLeft} left · ${counted?.let { "counted $it" } ?: "not confirmed yet"}",
                color = palette.textSecondary,
                fontSize = 12.sp,
            )
            row.optionCounts?.let { CatalogSizeLine(it) }
        }
        Row(
            modifier = Modifier.align(Alignment.CenterVertically),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // Counted by size, one number for all of them says nothing: they are still right, or changed in the item.
            if (row.optionCounts == null) {
                CountField(text, row.name, enabled = !working, onText = onText, onDone = send)
            } else if (onChange != null) {
                QuietAnswer("Change", tag = "businessCatalog.oldCount.change.${row.id}") { onChange(row) }
            }
            Box(
                contentAlignment = Alignment.Center,
                modifier =
                    Modifier
                        .heightIn(min = 48.dp)
                        .widthIn(min = 108.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(palette.surface)
                        .border(1.dp, palette.accent.copy(alpha = 0.35f), RoundedCornerShape(Radii.md))
                        .clickable(enabled = count != null && !working, role = Role.Button, onClick = send)
                        .semantics { contentDescription = "$title, ${row.name}" }
                        .padding(horizontal = Spacing.s2),
            ) {
                val ink = if (count == null || working) palette.textSecondary else palette.accent
                Text(title, color = ink, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun CountField(
    text: String,
    name: String,
    enabled: Boolean,
    onText: (String) -> Unit,
    onDone: () -> Unit,
) {
    val palette = commercePalette
    var inIt by remember { mutableStateOf(false) }
    var value by remember { mutableStateOf(TextFieldValue(text)) }
    if (value.text != text) value = TextFieldValue(text, TextRange(text.length))
    // Tapping the count picks all of it, so what is typed takes its place.
    LaunchedEffect(inIt) { if (inIt) value = value.copy(selection = TextRange(0, value.text.length)) }
    BasicTextField(
        value = value,
        onValueChange = { new ->
            val digits = new.text.filter { it in '0'..'9' }.take(MOST_DIGITS)
            value = if (digits == new.text) new else TextFieldValue(digits, TextRange(digits.length))
            if (digits != text) onText(digits)
        },
        enabled = enabled,
        singleLine = true,
        textStyle = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = palette.text, textAlign = TextAlign.Center),
        cursorBrush = SolidColor(palette.accent),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        modifier =
            Modifier
                .width(72.dp)
                .onFocusChanged { inIt = it.isFocused }
                .semantics { contentDescription = "How many of $name you have" },
        decorationBox = { inner ->
            Box(
                contentAlignment = Alignment.Center,
                modifier =
                    Modifier
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(palette.surface)
                        .border(1.dp, palette.border, RoundedCornerShape(Radii.md))
                        .padding(horizontal = Spacing.s2),
            ) { inner() }
        },
    )
}

@Composable
private fun QuietAnswer(
    title: String,
    tag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.CenterStart,
        modifier = Modifier.heightIn(min = 48.dp).clickable(enabled = enabled, role = Role.Button, onClick = onClick).testTag(tag),
    ) { Text(title, color = commercePalette.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
}
