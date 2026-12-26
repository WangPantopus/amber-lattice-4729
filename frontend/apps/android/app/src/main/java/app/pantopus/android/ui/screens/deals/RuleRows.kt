@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.SuggestedDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.FutureDateTimePickerDialogs
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.untilWords
import app.pantopus.android.ui.theme.PantopusColors
import java.time.ZoneId

/** The rows the two short sheets about an item share (drawing 78). */

/** One of a few, from a menu under its row; [lines] say what each does. */
@Composable
@Suppress("LongParameterList")
internal fun <T> ChoiceRow(
    label: String,
    options: List<Pair<T, String>>,
    chosen: T,
    tag: String,
    lines: Map<T, String?> = emptyMap(),
    onChoose: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        DealRow(
            label,
            options.firstOrNull { it.first == chosen }?.second ?: "Any",
            Modifier.testTag(tag),
            onClick = { open = true },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = PantopusColors.appSurface) {
            options.forEach { (option, words) ->
                val on = option == chosen
                DropdownMenuItem(
                    text = {
                        Column(modifier = Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                words,
                                fontSize = 16.sp,
                                fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                                color = PantopusColors.appText,
                            )
                            lines[option]?.let { DealNote(it) }
                        }
                    },
                    onClick = {
                        open = false
                        onChoose(option)
                    },
                    modifier = Modifier.testTag("$tag.$option").semantics { selected = on },
                )
            }
        }
    }
}

/** A day and an hour, on the clock where the item is; with a way to take it out again. */
@Composable
@Suppress("LongParameterList")
internal fun DayAndHourRow(
    label: String,
    at: String?,
    zone: ZoneId,
    none: String,
    tag: String,
    problem: String?,
    canClear: Boolean = at != null,
    from: String? = null,
    onPick: (String?) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    Column {
        DealRow(label, untilWords(at, zone) ?: none, Modifier.testTag(tag), onClick = { picking = true }, from = from)
        if (canClear) CareTextAction("Clear", { onPick(null) }, Modifier.testTag("$tag.clear"))
        problem?.let { DealProblem(it, Modifier.padding(horizontal = 14.dp).padding(bottom = 10.dp).testTag("$tag.problem")) }
    }
    if (picking) {
        FutureDateTimePickerDialogs(
            initial = at.zoned(zone)?.toLocalDateTime(),
            onPicked = {
                onPick(it.atZone(zone).toInstant().toString())
                picking = false
            },
            onDismiss = { picking = false },
        )
    }
}

/** An amount in dollars that may stay empty. */
@Composable
@Suppress("LongParameterList")
internal fun DollarsRow(
    label: String,
    value: String,
    problem: String?,
    tag: String,
    /** Under the field: where it comes from, or that it can stay empty. */
    note: String? = null,
    placeholder: String = "None",
    from: String? = null,
    onChange: (String) -> Unit,
) = Column {
    DealNumberRow(
        label,
        value,
        { onChange(cleanDollars(it)) },
        before = "$",
        placeholder = placeholder,
        decimal = true,
        problem = problem,
        tag = tag,
        from = from,
    )
    note?.takeIf { problem == null }?.let { DealNote(it, Modifier.padding(horizontal = 12.dp).padding(bottom = 9.dp).testTag("$tag.note")) }
}

/** "First offer", with where it comes from while they haven't typed their own. */
@Composable
internal fun FirstOfferRow(
    offer: FirstOffer,
    problem: String?,
    tag: String,
    /** With "Handle everything" it may stay empty: then nothing is negotiated. */
    optional: Boolean = false,
    label: String = "First offer",
    onChange: (FirstOffer) -> Unit,
) = DollarsRow(
    label,
    offer.typed,
    problem,
    tag,
    note = offer.line ?: "With one I also negotiate. It can stay empty.".takeIf { optional && offer.typed.isBlank() },
    placeholder = if (optional) "None" else "$",
) { onChange(FirstOffer(it, own = true)) }

/**
 * Whether "First offer" stands among the essentials: nothing could be suggested, so the person has to say it. It doesn't move while they
 * type, only once other terms were read.
 */
@Composable
internal fun rememberAsksFirst(
    settled: Boolean,
    negotiates: Boolean,
    suggested: SuggestedDto?,
): Boolean {
    var asks by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(settled, negotiates, suggested) { if (settled && negotiates) asks = suggested?.cents == null }
    return asks && negotiates
}
