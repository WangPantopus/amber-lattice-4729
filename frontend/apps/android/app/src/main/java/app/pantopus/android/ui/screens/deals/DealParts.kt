@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.ComparedRowDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import kotlinx.coroutines.delay

/*
 * The few shapes the deal agent's pages share (docs/product/deal-agent/design-revision-2.html): a heading, a small label, a
 * card that can be chosen, a note in blue, green or amber, rows of a name and its value, and the bar with one filled button.
 */

private val CARD = RoundedCornerShape(14.dp)
private const val PAGE_WIDTH = 640

/** The sentences the apps hold themselves (contract section 15), word for word. */
object DealWords {
    const val COULDNT_LOAD = "We couldn’t load this."
    const val TRY_AGAIN = "Try again"
    const val OFFLINE = "You’re offline. Nothing was sent."
    const val UNHEARD = "I couldn’t confirm that. Check before you try again."
    const val NOT_SENT = "We couldn’t send this. Try again."
    const val NOT_CHECKED = "We couldn’t check this. Try again."
    const val ONLY_YOU = "Only you see this"
    const val HANDLE_IT = "Let Pantopus handle it"
    const val HANDLE_IT_LINE = "Set a limit and choose when to ask you."
    const val ASSIST = "Assist me"
    const val NEGOTIATE = "Negotiate for me"
    private const val ASSIST_LINE = "I compare bids and draft replies."
    const val PROMISE = "I’ll look for the best fit within your rules. You can see what I did and stop new actions at any time."

    private val NUMBERS = listOf("no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")

    /** Once on a page with times, when the phone is on another clock: "Pacific Time". */
    fun atTheTask(clock: String): String = "Times are at the task: $clock."

    /** On a posted price there are no bids, and nothing to counter. */
    fun assistLine(offers: Boolean): String = if (offers) "I compare the people who say yes." else ASSIST_LINE

    /** Numbers to ten as words. */
    fun number(count: Int): String = NUMBERS.getOrNull(count) ?: count.toString()

    fun numberFirst(count: Int): String = number(count).replaceFirstChar { it.uppercase() }
}

/** "Two bids for Saturday" */
@Composable
fun DealHeading(
    text: String,
    modifier: Modifier = Modifier,
) = Text(
    text,
    fontSize = 21.sp,
    lineHeight = 27.sp,
    fontWeight = FontWeight.Bold,
    letterSpacing = (-0.4).sp,
    color = PantopusColors.appText,
    modifier = modifier.semantics { heading() },
)

/** "WHAT WILL YOU PROVIDE?", over a group. */
@Composable
fun DealLabel(
    text: String,
    modifier: Modifier = Modifier,
) = Text(
    text.uppercase(),
    fontSize = 13.sp,
    lineHeight = 18.sp,
    fontWeight = FontWeight.SemiBold,
    letterSpacing = 0.6.sp,
    color = PantopusColors.appTextSecondary,
    // Read as words, not letter by letter.
    modifier =
        modifier.padding(horizontal = 2.dp).semantics {
            heading()
            contentDescription = text
        },
)

@Composable
fun DealNote(
    text: String,
    modifier: Modifier = Modifier,
    align: TextAlign = TextAlign.Start,
) = Text(
    text,
    fontSize = 14.sp,
    lineHeight = 20.sp,
    color = PantopusColors.appTextSecondary,
    textAlign = align,
    modifier = modifier.padding(horizontal = 2.dp),
)

/** A quiet sentence that ends in something to tap: "The helper brings them. I have them ›". */
@Composable
fun DealNoteAction(
    text: String?,
    action: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    /** What a screen reader says in place of it all. */
    saidAs: String? = null,
    /** It opens something; without it the tap does what it says right here. */
    arrow: Boolean = true,
) {
    val words =
        buildAnnotatedString {
            text?.let { append("$it ") }
            withStyle(
                SpanStyle(color = PantopusColors.primary600, fontWeight = FontWeight.SemiBold),
            ) { append(if (arrow) "$action\u00A0›" else action) }
        }
    val said = saidAs ?: listOfNotNull(text, action).joinToString(" ")
    Text(
        words,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = PantopusColors.appTextSecondary,
        modifier =
            modifier
                .clip(RoundedCornerShape(8.dp))
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 44.dp)
                .padding(horizontal = 2.dp, vertical = 4.dp)
                .semantics { contentDescription = said },
    )
}

/** A group of things that belong together, closer than the page's own parts. */
@Composable
fun DealGroup(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(9.dp), content = content)

/** What a card says with its color. */
enum class DealTone(
    val background: Color,
    val border: Color,
    val title: Color,
) {
    Plain(PantopusColors.appSurface, PantopusColors.appBorder, PantopusColors.appText),
    Info(PantopusColors.primary50, PantopusColors.primary300, PantopusColors.primary700),
    Good(PantopusColors.successBg, PantopusColors.successLight, PantopusColors.success),
    Warn(PantopusColors.warningBg, PantopusColors.warmAmberBorder, PantopusColors.warning),
}

/** A title and a line on one card; with [onClick] it opens something, and says so with an arrow. */
@Composable
@Suppress("LongParameterList")
fun DealCard(
    title: String,
    line: String?,
    modifier: Modifier = Modifier,
    tone: DealTone = DealTone.Plain,
    onClick: (() -> Unit)? = null,
    /** A screen reader says it as soon as it appears. */
    live: Boolean = false,
    /** Only [more] stands on it, with a heading of its own. */
    plain: Boolean = false,
    more: (@Composable ColumnScope.() -> Unit)? = null,
) = Row(
    modifier =
        modifier
            .fillMaxWidth()
            .clip(CARD)
            .background(tone.background)
            .border(1.dp, tone.border, CARD)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .semantics(mergeDescendants = true) { if (live) liveRegion = LiveRegionMode.Polite }
            .heightIn(min = 48.dp)
            .padding(horizontal = 14.dp, vertical = 11.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
) {
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        if (!plain) Text(title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = tone.title)
        line?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
        }
        more?.invoke(this)
    }
    if (onClick != null) PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = tone.title)
}

/** How a [DealChoice] is chosen: one of several, on and off by itself, or on a sheet that a tap opens. */
enum class ChoiceKind { OneOf, Toggle, Opens }

/** A card that is chosen or not: outlined in blue with a tick when it is. */
@Composable
@Suppress("LongParameterList")
fun DealChoice(
    title: String,
    line: String?,
    chosen: Boolean,
    onChoose: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ChoiceKind = ChoiceKind.OneOf,
    enabled: Boolean = true,
    /** A circle, filled when it is the chosen one, in place of the tick; for a toggle an empty box until it is on. */
    radio: Boolean = false,
    /** A box, ticked or empty, where nothing goes on before each one is. */
    box: Boolean = false,
    /** Under the words, with taps of its own: "I have them". */
    below: (@Composable () -> Unit)? = null,
    /** What a screen reader says in place of the words, where a page has the same ones twice. */
    says: String? = null,
) {
    val choose =
        when (kind) {
            ChoiceKind.OneOf -> Modifier.selectable(chosen, enabled = enabled, role = Role.RadioButton, onClick = onChoose)
            ChoiceKind.Toggle -> Modifier.toggleable(chosen, enabled = enabled, role = Role.Checkbox) { onChoose() }
            ChoiceKind.Opens ->
                Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onChoose).semantics {
                    if (chosen) stateDescription = "Included"
                }
        }
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(if (chosen) PantopusColors.primary50 else PantopusColors.appSurface)
                .border(if (chosen) 2.dp else 1.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appBorder, CARD),
    ) {
        Row(
            modifier =
                choose
                    .saidAs(says)
                    .fillMaxWidth()
                    // A box that can't be ticked yet is quiet.
                    .alpha(if (box && !enabled) NOT_YET else 1f)
                    .heightIn(min = 48.dp)
                    .padding(horizontal = 14.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    title,
                    fontSize = 16.sp,
                    lineHeight = 21.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (chosen) PantopusColors.primary700 else PantopusColors.appText,
                )
                line?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
            }
            when {
                radio && kind == ChoiceKind.OneOf -> RadioMark(chosen)
                box -> BoxMark(chosen)
                chosen -> PantopusIconImage(PantopusIcon.Check, null, size = 20.dp, strokeWidth = 2.6f, tint = PantopusColors.primary600)
                radio -> Box(Modifier.size(20.dp).border(1.5.dp, PantopusColors.appBorderStrong, RoundedCornerShape(4.dp)))
            }
        }
        below?.invoke()
    }
}

private const val NOT_YET = 0.5f

private fun Modifier.saidAs(words: String?) = if (words == null) this else semantics { contentDescription = words }

/** Whether it is ticked; the row itself says so to a screen reader. */
@Composable
private fun BoxMark(chosen: Boolean) =
    Box(
        modifier =
            Modifier
                .size(22.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(if (chosen) PantopusColors.primary600 else Color.Transparent)
                .border(1.5.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appTextMuted, RoundedCornerShape(6.dp)),
        contentAlignment = Alignment.Center,
    ) { if (chosen) PantopusIconImage(PantopusIcon.Check, null, size = 14.dp, strokeWidth = 3f, tint = PantopusColors.appTextInverse) }

/** Which of a few is chosen; the row itself says so to a screen reader. */
@Composable
private fun RadioMark(chosen: Boolean) =
    Box(
        modifier =
            Modifier
                .size(20.dp)
                .clip(CircleShape)
                .background(if (chosen) PantopusColors.primary600 else Color.Transparent)
                .border(1.5.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appTextMuted, CircleShape),
        contentAlignment = Alignment.Center,
    ) { if (chosen) Box(Modifier.size(8.dp).clip(CircleShape).background(PantopusColors.appSurface)) }

/** A name and its value: beside each other, or one under the other at the largest text. */
@Composable
@Suppress("LongParameterList")
fun DealRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    strong: Boolean = false,
    onClick: (() -> Unit)? = null,
    /** What a screen reader says a tap does. */
    does: String? = null,
    /** "You said so": where the value comes from. */
    from: String? = null,
) {
    val shape =
        modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClickLabel = does, onClick = onClick) else Modifier)
            .semantics(mergeDescendants = true) {}
            .heightIn(min = if (onClick != null) 50.dp else 44.dp)
            .padding(horizontal = 14.dp, vertical = 10.dp)
    val color = if (strong) PantopusColors.primary700 else PantopusColors.appText
    val name: @Composable (Modifier) -> Unit = {
        Column(modifier = it) {
            Text(
                label,
                fontSize = if (strong) 17.sp else 16.sp,
                lineHeight = 22.sp,
                fontWeight = if (strong) FontWeight.Bold else FontWeight.Normal,
                color = color,
            )
            WhereFrom(from)
        }
    }
    val said: @Composable (Modifier, TextAlign) -> Unit = { place, align ->
        Text(
            value,
            fontSize = if (strong) 17.sp else 16.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.Bold,
            color = color,
            textAlign = align,
            modifier = place,
        )
    }
    val arrow: @Composable () -> Unit = {
        if (onClick != null) PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
    if (largestText) {
        Row(modifier = shape, verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                name(Modifier)
                if (value.isNotBlank()) said(Modifier, TextAlign.Start)
            }
            arrow()
        }
    } else {
        Row(modifier = shape, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            NameAndValue(Modifier.weight(1f), name = { name(Modifier) }, value = { said(Modifier, TextAlign.End) })
            arrow()
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun RowName(
    label: String,
    size: TextUnit,
    weight: FontWeight,
    ink: Color,
    from: String?,
    modifier: Modifier = Modifier,
) = Column(modifier = modifier) {
    Text(label, fontSize = size, fontWeight = weight, lineHeight = 22.sp, color = ink)
    WhereFrom(from)
}

/** "You said so", under the name of a row: only until it is changed. */
@Composable
private fun WhereFrom(from: String?) {
    if (from == null) return
    Text(from, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
}

/** A name at the start and its value at the end. The longer of the two wraps, and only when they don't fit on one line. */
@Composable
private fun NameAndValue(
    modifier: Modifier,
    name: @Composable () -> Unit,
    value: @Composable () -> Unit,
) = Layout(contents = listOf(name, value), modifier = modifier) { (names, values), constraints ->
    val gap = 12.dp.roundToPx()
    val room = (constraints.maxWidth - gap).coerceAtLeast(0)
    val nameWants = names.first().maxIntrinsicWidth(constraints.maxHeight)
    val valueWants = values.first().maxIntrinsicWidth(constraints.maxHeight)
    val nameGets = if (nameWants + valueWants <= room) room - valueWants else minOf(nameWants, maxOf(room - valueWants, room * 45 / 100))
    val loose = constraints.copy(minWidth = 0, minHeight = 0)
    val placedName = names.first().measure(loose.copy(maxWidth = nameGets))
    val placedValue = values.first().measure(loose.copy(maxWidth = room - nameGets))
    val height = maxOf(placedName.height, placedValue.height, constraints.minHeight)
    layout(constraints.maxWidth, height) {
        placedName.placeRelative(0, (height - placedName.height) / 2)
        placedValue.placeRelative(constraints.maxWidth - placedValue.width, (height - placedValue.height) / 2)
    }
}

/** The server's rows on one card. */
@Composable
fun DealRows(
    rows: List<LabeledValueDto>,
    modifier: Modifier = Modifier,
) {
    if (rows.isEmpty()) return
    DealRowsCard(
        modifier,
        rows.map { row ->
            {
                Column {
                    DealRow(row.label, row.value, strong = row.strong)
                    row.note?.takeIf { it.isNotBlank() }?.let { SumLine(it, settled = true) }
                }
            }
        },
    )
}

/** Rows of any kind on one card, with a line between them. */
@Composable
fun DealRowsCard(
    modifier: Modifier = Modifier,
    rows: List<@Composable () -> Unit>,
) = CareCard(modifier) {
    rows.forEachIndexed { index, row ->
        if (index > 0) CareRowDivider(startsAtWords = false)
        row()
    }
}

/** Longer than a typed letter needs to come back, in milliseconds. */
private const val ECHO = 250L

/** A row that can't be typed in just now. */
private const val WAITS = 0.45f

/**
 * What stands in the box, with the cursor after what is there already. What was typed comes back a frame later, and that echo
 * never writes over what was typed since: only a value that stays another one counts, as when a letter isn't allowed or an
 * amount is filled in.
 */
@Composable
private fun rememberTyped(value: String): MutableState<TextFieldValue> {
    val typed = remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    LaunchedEffect(typed.value.text, value) {
        if (typed.value.text == value) return@LaunchedEffect
        delay(ECHO)
        typed.value = TextFieldValue(value, TextRange(value.length))
    }
    return typed
}

/** A row whose value is typed in its place: "Max total, with fees   $ 90". */
@Composable
@Suppress("LongParameterList", "CyclomaticComplexMethod")
fun DealNumberRow(
    label: String,
    value: String,
    onValue: (String) -> Unit,
    modifier: Modifier = Modifier,
    before: String = "",
    after: String = "",
    placeholder: String = "None",
    decimal: Boolean = false,
    problem: String? = null,
    enabled: Boolean = true,
    /** The sum it all comes to: larger, and in the app's color. */
    strong: Boolean = false,
    tag: String = "",
    /** "You said so": where the value comes from. */
    from: String? = null,
) {
    val field = remember { FocusRequester() }
    var typing by remember { mutableStateOf(false) }
    var typed by rememberTyped(value)
    val ink = if (strong) PantopusColors.primary700 else PantopusColors.appText
    val size = if (strong) 17.sp else 16.sp
    val weight = if (strong) FontWeight.Bold else FontWeight.Normal
    val style = TextStyle(fontSize = size, fontWeight = FontWeight.Bold, color = ink, textAlign = TextAlign.End)
    val box: @Composable (Modifier) -> Unit = { place ->
        Row(
            modifier =
                place
                    .clip(RoundedCornerShape(9.dp))
                    .background(PantopusColors.appSurfaceSunken)
                    .border(1.dp, if (typing) PantopusColors.primary600 else PantopusColors.appBorderStrong, RoundedCornerShape(9.dp))
                    .heightIn(min = 38.dp)
                    .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.End,
        ) {
            if (before.isNotEmpty() && (value.isNotEmpty() || typing)) {
                Text(before, style = style, modifier = Modifier.semantics { if (before == "$") contentDescription = "dollars" })
            }
            BasicTextField(
                value = typed,
                onValueChange = {
                    typed = it
                    if (it.text != value) onValue(it.text)
                },
                enabled = enabled,
                singleLine = true,
                textStyle = style,
                cursorBrush = SolidColor(PantopusColors.primary600),
                keyboardOptions = KeyboardOptions(keyboardType = if (decimal) KeyboardType.Decimal else KeyboardType.Number),
                modifier =
                    Modifier
                        .widthIn(min = if (value.isEmpty()) 34.dp else 12.dp, max = 110.dp)
                        .width(IntrinsicSize.Max)
                        .focusRequester(field)
                        .onFocusChanged { typing = it.isFocused }
                        .semantics { contentDescription = listOf(label, problem).filterNot { it.isNullOrBlank() }.joinToString(", ") }
                        .testTag(tag),
                decorationBox = { inner ->
                    Box(contentAlignment = Alignment.CenterEnd) {
                        if (value.isEmpty() && !typing) Text(placeholder, style = style.copy(color = PantopusColors.appTextMuted))
                        inner()
                    }
                },
            )
            if (after.isNotEmpty() && (value.isNotEmpty() || typing)) Text(" $after", style = style.copy(fontWeight = FontWeight.Normal))
        }
    }
    val row =
        modifier
            .keepsKeyboard()
            .fillMaxWidth()
            .clickable(enabled = enabled, onClickLabel = "Edit") { field.requestFocus() }
            .alpha(if (enabled) 1f else WAITS)
    Column {
        if (largestText) {
            Column(row.padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                RowName(label, size, weight, ink, from)
                box(Modifier.fillMaxWidth())
            }
        } else {
            Row(
                row.heightIn(min = 50.dp).padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                RowName(label, size, weight, ink, from, Modifier.weight(1f))
                box(Modifier)
            }
        }
        problem?.let { DealProblem(it, Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp)) }
    }
}

/** What has to change before it can be saved, under its field. */
@Composable
fun DealProblem(
    line: String,
    modifier: Modifier = Modifier,
) = Text(
    line,
    fontSize = 14.sp,
    lineHeight = 19.sp,
    color = PantopusColors.error,
    modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite },
)

/** One of a few, side by side; under one another at the largest text. */
@Composable
fun <T> DealSegments(
    options: List<Pair<T, String>>,
    chosen: T,
    onChoose: (T) -> Unit,
    tag: String = "deal.segment",
) {
    if (largestText) {
        DealGroup {
            options.forEach { (option, label) ->
                DealChoice(label, null, option == chosen, { onChoose(option) }, Modifier.testTag("$tag.$option"))
            }
        }
        return
    }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(PantopusColors.appBorder)
                .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        options.forEach { (option, label) ->
            val on = option == chosen
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (on) PantopusColors.appSurface else Color.Transparent)
                        .selectable(on, role = Role.RadioButton) { onChoose(option) }
                        .heightIn(min = 44.dp)
                        .padding(horizontal = 4.dp, vertical = 6.dp)
                        .testTag("$tag.$option"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    fontSize = 14.sp,
                    lineHeight = 18.sp,
                    fontWeight = if (on) FontWeight.Bold else FontWeight.Medium,
                    color = if (on) PantopusColors.primary600 else PantopusColors.appTextStrong,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/** A button of the bar under a page. */
data class DealAction(
    val label: String,
    val onClick: () -> Unit,
    val enabled: Boolean = true,
    val busy: Boolean = false,
    val tag: String = "",
)

/**
 * The bar under a page: one filled button, the ways beside it, and why the first can't be pressed just now. A page that gives a
 * permission has [DealButtons] at its end instead, so that nobody allows what they haven't scrolled past.
 */
@Composable
fun DealFooter(
    primary: DealAction?,
    quiet: DealAction? = null,
    why: String? = null,
    /** Another way on, outlined under the first. */
    second: DealAction? = null,
    /** [second] ends something, and is red. */
    secondEnds: Boolean = false,
) {
    if (primary == null && quiet == null && second == null) return
    Column(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        DealButtons(
            primary,
            Modifier
                .align(Alignment.CenterHorizontally)
                .widthIn(max = PAGE_WIDTH.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            quiet,
            why,
            second,
            secondEnds,
        )
    }
}

/** The same buttons as the last thing on a page. */
@Composable
@Suppress("LongParameterList")
fun DealButtons(
    primary: DealAction?,
    modifier: Modifier = Modifier,
    quiet: DealAction? = null,
    why: String? = null,
    second: DealAction? = null,
    secondEnds: Boolean = false,
) = Column(
    modifier = modifier.fillMaxWidth(),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(2.dp),
) {
    primary?.let { action ->
        CareButton(
            action.label,
            action.onClick,
            Modifier.fillMaxWidth().testTag(action.tag),
            kind = CareButtonKind.Filled,
            enabled = action.enabled,
            busy = action.busy,
        )
    }
    why?.let {
        Text(
            it,
            fontSize = 14.sp,
            lineHeight = 19.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.warning,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
    second?.let { action ->
        CareButton(
            action.label,
            action.onClick,
            Modifier.fillMaxWidth().padding(top = 6.dp).testTag(action.tag),
            kind = if (secondEnds) CareButtonKind.Destructive else CareButtonKind.Outlined,
            enabled = action.enabled,
            busy = action.busy,
        )
    }
    quiet?.let { action ->
        CareTextAction(
            action.label,
            action.onClick,
            Modifier.fillMaxWidth().testTag(action.tag),
            enabled = action.enabled && !action.busy,
        )
    }
}

/** Something isn't known, or can't be sent just now: said over the page's buttons. */
@Composable
fun DealSaid(
    words: String,
    modifier: Modifier = Modifier,
    action: DealAction? = null,
) = DealCard(words, null, modifier, tone = DealTone.Warn, live = true) {
    action?.let { CareTextAction(it.label, it.onClick, Modifier.testTag(it.tag), enabled = it.enabled) }
}

/** The page couldn't be read. */
@Composable
fun DealCouldntLoad(
    onRetry: () -> Unit,
    busy: Boolean = false,
) = DealGroup {
    DealCard(DealWords.COULDNT_LOAD, null, live = true)
    CareButton(DealWords.TRY_AGAIN, onRetry, Modifier.fillMaxWidth().testTag("deal.retry"), kind = CareButtonKind.Outlined, busy = busy)
}

/** A person's photo, or their initials. */
@Composable
fun DealFace(
    initials: String,
    photoUrl: String?,
    size: Int = 46,
) = Box(
    modifier = Modifier.size(size.dp).clip(CircleShape).background(PantopusColors.primary100),
    contentAlignment = Alignment.Center,
) {
    // The name stands beside it: a screen reader says that, not "AD".
    Text(
        initials,
        fontSize = 16.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.primary700,
        modifier = Modifier.clearAndSetSemantics {},
    )
    if (!photoUrl.isNullOrBlank()) {
        coil.compose.AsyncImage(
            model = photoUrl,
            contentDescription = null,
            contentScale = androidx.compose.ui.layout.ContentScale.Crop,
            modifier = Modifier.size(size.dp).clip(CircleShape),
        )
    }
}

/** A thing the task asks for: with it, without it, or not said. The words say so too, not only the sign. */
@Composable
fun DealMarkedRow(
    row: ComparedRowDto,
    /** Inside a card that has its own edges. */
    tight: Boolean = false,
) {
    val (icon, tint) =
        when (row.mark) {
            "yes" -> PantopusIcon.Check to PantopusColors.success
            "no" -> PantopusIcon.X to PantopusColors.error
            // Not known is no fault of theirs: quiet, not a warning.
            else -> PantopusIcon.HelpCircle to PantopusColors.appTextMuted
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .semantics(mergeDescendants = true) {}
                .heightIn(min = if (tight) 34.dp else 46.dp)
                .padding(horizontal = if (tight) 0.dp else 14.dp, vertical = if (tight) 6.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        PantopusIconImage(icon, null, size = 19.dp, strokeWidth = 2.6f, tint = tint)
        Text(
            row.text,
            fontSize = 16.sp,
            lineHeight = 22.sp,
            fontWeight = if (row.mark == "yes") FontWeight.Medium else FontWeight.Normal,
            color = if (row.mark == "yes" || row.mark == "no") PantopusColors.appText else PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f),
        )
    }
}
