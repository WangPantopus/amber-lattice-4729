@file:Suppress("TooManyFunctions", "LongParameterList", "MagicNumber")

package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayCreditLineDto
import app.pantopus.android.data.api.models.crewday.CrewDayCrewDto
import app.pantopus.android.data.api.models.crewday.CrewDayProgressDto
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.actionAccent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import java.util.Locale
import kotlin.math.abs

// What every Crew Day screen is drawn with. The words, tones and amounts come from the server; nothing here decides them.

/** "$176", "$176.50", "$1,204": whole dollars without cents, as the server writes them. */
fun crewDollars(cents: Int): String {
    val amount = abs(cents)
    val dollars = String.format(Locale.US, "%,d", amount / CENTS)
    val rest = if (amount % CENTS == 0) "" else String.format(Locale.US, ".%02d", amount % CENTS)
    return (if (cents < 0) "−$" else "$") + dollars + rest
}

private const val CENTS = 100

/** A dollar amount as typed ("176", "$176.50"), in whole cents; null while it isn't one. */
fun crewCents(typed: String): Int? {
    val text = typed.trim().removePrefix("$").replace(",", "")
    if (!AMOUNT.matches(text)) return null
    return runCatching { text.toBigDecimal().movePointRight(2).intValueExact() }.getOrNull()?.takeIf { it > 0 }
}

private val AMOUNT = Regex("\\d{1,6}(\\.\\d{1,2})?")

/** Whole cents as the text of a dollar field. */
fun crewDollarsTyped(cents: Int?): String = cents?.let { crewDollars(it).removePrefix("$").replace(",", "") }.orEmpty()

internal val semibold: TextStyle = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold)
internal val smallBold: TextStyle = PantopusTextStyle.small.copy(fontWeight = FontWeight.SemiBold)

private data class ToneLook(
    val background: Color,
    val ink: Color,
    val icon: PantopusIcon,
    val chip: StatusChipVariant,
)

private fun toneLook(tone: String): ToneLook =
    when (tone) {
        "good" -> ToneLook(PantopusColors.successBg, PantopusColors.success, PantopusIcon.CheckCircle, StatusChipVariant.Success)
        "info" -> ToneLook(PantopusColors.infoBg, PantopusColors.info, PantopusIcon.Info, StatusChipVariant.Info)
        "warn" -> ToneLook(PantopusColors.warningBg, PantopusColors.warning, PantopusIcon.AlertCircle, StatusChipVariant.Warning)
        "error" -> ToneLook(PantopusColors.errorBg, PantopusColors.error, PantopusIcon.AlertCircle, StatusChipVariant.ErrorVariant)
        else ->
            ToneLook(
                PantopusColors.appSurfaceSunken,
                PantopusColors.appTextSecondary,
                PantopusIcon.Info,
                StatusChipVariant.Neutral,
            )
    }

@Composable
fun CrewDayChip(
    text: String,
    tone: String = "neutral",
    modifier: Modifier = Modifier,
) = StatusChip(text = text, variant = toneLook(tone).chip, modifier = modifier)

/** Where things stand, whose move it is and by when. [deadline] is the server's whole line, drawn as it comes. */
@Composable
fun CrewDayStateCard(
    tone: String,
    title: String,
    body: String?,
    modifier: Modifier = Modifier,
    deadline: String? = null,
    icon: PantopusIcon? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val look = toneLook(tone)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(look.background)
                .padding(Spacing.s4)
                .testTag("crewDay.state"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon ?: look.icon, null, size = 20.dp, tint = look.ink, modifier = Modifier.padding(top = 2.dp))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                title,
                style =
                    PantopusTextStyle.body.copy(
                        fontWeight = FontWeight.Bold,
                    ),
                color = PantopusColors.appText,
                modifier =
                    Modifier.semantics {
                        heading()
                    },
            )
            body?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            deadline?.let {
                Row(modifier = Modifier.padding(top = Spacing.s1), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PantopusIconImage(
                        PantopusIcon.Clock,
                        null,
                        size = 16.dp,
                        tint = PantopusColors.appText,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                    Text(it, style = smallBold, color = PantopusColors.appText)
                }
            }
            content?.let { Column(modifier = Modifier.padding(top = Spacing.s2), content = it) }
        }
    }
}

/** "3 of 5 homes committed", drawn. */
@Composable
fun CrewDayProgress(
    progress: CrewDayProgressDto,
    modifier: Modifier = Modifier,
    label: String = "${progress.committed} of ${progress.needed} homes committed",
) {
    Row(
        modifier =
            modifier.fillMaxWidth().clearAndSetSemantics {
                contentDescription = label
            },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        repeat(progress.needed.coerceIn(1, MAX_BARS)) { at ->
            Box(
                Modifier
                    .weight(1f)
                    .height(Spacing.s2)
                    .clip(CircleShape)
                    .background(if (at < progress.committed) PantopusColors.success else PantopusColors.appBorderStrong),
            )
        }
    }
}

private const val MAX_BARS = 20

/** A crew as households see it: only the checks Pantopus made, and real reviews. [onOpen]: its page. */
@Composable
fun CrewDayCrewLine(
    crew: CrewDayCrewDto,
    onOpen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .then(onOpen?.let { Modifier.clickable(role = Role.Button, onClickLabel = "Open its page", onClick = it) } ?: Modifier)
                .semantics(mergeDescendants = true) {}
                .testTag("crewDay.crew"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(44.dp).clip(RoundedCornerShape(Radii.lg)).background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                crew.name.take(1).uppercase(),
                style = PantopusTextStyle.h3,
                color = PantopusColors.business,
                modifier = Modifier.clearAndSetSemantics {},
            )
            crew.avatarUrl?.takeIf(String::isNotBlank)?.let {
                AsyncImage(it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(44.dp))
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(crew.name, style = semibold, color = PantopusColors.appText)
            if (crew.verified) CrewFact(PantopusIcon.ShieldCheck, "Business documents checked")
            val rating = crew.rating
            when {
                rating != null && rating.count > 0 ->
                    CrewFact(
                        PantopusIcon.Star,
                        String.format(
                            Locale.US,
                            "%.1f from %d %s",
                            rating.average,
                            rating.count,
                            if (rating.count == 1) "review" else "reviews",
                        ),
                    )
                !crew.verified -> Text("No reviews yet", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
            }
        }
        if (onOpen != null) PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
private fun CrewFact(
    icon: PantopusIcon,
    text: String,
) = CrewDayIconLine(icon, text, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary, size = 14)

/** An icon and its words, the icon beside the first line however large the text is. */
@Composable
fun CrewDayIconLine(
    icon: PantopusIcon,
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = PantopusTextStyle.body,
    color: Color = PantopusColors.appTextStrong,
    tint: Color = PantopusColors.appTextSecondary,
    size: Int = 18,
) {
    Row(modifier = modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        PantopusIconImage(icon, null, size = size.dp, tint = tint, modifier = Modifier.padding(top = 3.dp))
        Text(text, style = style, color = color)
    }
}

/** What's included, line by line. */
@Composable
fun CrewDayChecks(
    items: List<String>,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEach { CrewDayIconLine(PantopusIcon.Check, it, style = PantopusTextStyle.small, tint = PantopusColors.success, size = 16) }
    }
}

/** "Extra: repairs need separate approval." with its first word bold. */
@Composable
fun CrewDayNamed(
    name: String,
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)) { append("$name: ") }
            append(text)
        },
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextSecondary,
        modifier = modifier,
    )
}

/** The lines a day leaves out, as one sentence each. */
internal fun List<String>.sentences(): String = joinToString(" ") { it.trimEnd('.') + "." }

data class CrewDayRowText(
    val label: String,
    val value: String,
    val strong: Boolean = false,
    /** In small, under [label]. */
    val detail: String? = null,
)

private const val SHORT_VALUE = 12
private const val LARGE_TEXT = 1.5f

/** Words on the left, their amount or answer on the right; both wrap, so nothing is cut at a large text size. */
@Composable
fun CrewDayRows(
    rows: List<CrewDayRowText>,
    modifier: Modifier = Modifier,
    ink: Color = PantopusColors.appText,
    quiet: Color = PantopusColors.appTextSecondary,
    /** A hairline between them, for an agreement or a receipt. */
    lined: Boolean = false,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        rows.forEachIndexed { at, row ->
            if (lined && at > 0) HorizontalDivider(color = PantopusColors.appBorder)
            // At the largest text sizes a long answer goes under its words, instead of a few letters a line beside them.
            val under = row.value.length > SHORT_VALUE && LocalDensity.current.fontScale >= LARGE_TEXT
            val words: @Composable (Modifier) -> Unit = {
                Column(modifier = it) {
                    Text(
                        row.label,
                        style = if (row.strong) smallBold else PantopusTextStyle.small,
                        color = if (row.strong) ink else quiet,
                    )
                    row.detail?.let { small -> Text(small, style = PantopusTextStyle.caption, color = quiet) }
                }
            }
            val answer: @Composable (Modifier) -> Unit = {
                Text(
                    row.value,
                    style = if (row.strong) semibold else PantopusTextStyle.small.copy(fontWeight = FontWeight.Medium),
                    color = ink,
                    textAlign = if (under) TextAlign.Start else TextAlign.End,
                    modifier = it,
                )
            }
            val whole = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}
            if (under) {
                Column(modifier = whole) {
                    words(Modifier)
                    answer(Modifier)
                }
            } else {
                Row(modifier = whole, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    words(Modifier.weight(1f))
                    // An amount takes only its own width, and leaves the rest to the words.
                    answer(if (row.value.length <= SHORT_VALUE) Modifier else Modifier.weight(1.2f))
                }
            }
        }
    }
}

@Composable
fun CrewDayCard(
    modifier: Modifier = Modifier,
    title: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        title?.let { CrewDayHeading(it) }
        content()
    }
}

@Composable
fun CrewDayHeading(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = PantopusTextStyle.body.copy(fontWeight = FontWeight.Bold),
) = Text(text, style = style, color = PantopusColors.appText, modifier = modifier.semantics { heading() })

@Composable
fun CrewDayQuiet(
    text: String,
    modifier: Modifier = Modifier,
    align: TextAlign? = null,
) = Text(text, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary, textAlign = align, modifier = modifier)

/** [Stop]: outlined in red, for a step that has to be found at once and never pressed by habit. */
enum class CrewDayButtonStyle { Primary, Secondary, Quiet, Danger, Stop }

/** The server's `style` for an action. */
fun crewDayButtonStyle(style: String): CrewDayButtonStyle =
    when (style) {
        "primary" -> CrewDayButtonStyle.Primary
        "quiet" -> CrewDayButtonStyle.Quiet
        else -> CrewDayButtonStyle.Secondary
    }

/** A button 48 dp or taller whose label wraps; the crew's screens draw it in Business Mode's violet. */
@Composable
@Suppress("CyclomaticComplexMethod")
fun CrewDayButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    style: CrewDayButtonStyle = CrewDayButtonStyle.Primary,
    icon: PantopusIcon? = null,
    busy: Boolean = false,
    enabled: Boolean = true,
) {
    val filled = style == CrewDayButtonStyle.Primary || style == CrewDayButtonStyle.Danger
    val fill =
        when (style) {
            CrewDayButtonStyle.Primary -> actionAccent()
            CrewDayButtonStyle.Danger -> PantopusColors.error
            CrewDayButtonStyle.Secondary, CrewDayButtonStyle.Stop -> PantopusColors.appSurface
            CrewDayButtonStyle.Quiet -> Color.Transparent
        }
    val ink =
        when (style) {
            CrewDayButtonStyle.Secondary -> PantopusColors.appText
            CrewDayButtonStyle.Quiet -> PantopusColors.appTextSecondary
            CrewDayButtonStyle.Stop -> PantopusColors.error
            else -> PantopusColors.appTextInverse
        }
    val edge =
        when (style) {
            CrewDayButtonStyle.Secondary -> PantopusColors.appBorderStrong
            CrewDayButtonStyle.Stop -> PantopusColors.error
            else -> null
        }
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .alpha(if (enabled) 1f else DISABLED)
                .clip(shape)
                .background(fill)
                .then(if (edge != null) Modifier.border(1.dp, edge, shape) else Modifier)
                .clickable(enabled = enabled && !busy, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (busy) {
            CircularProgressIndicator(color = ink, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
        } else if (icon != null) {
            PantopusIconImage(icon, null, size = 18.dp, tint = ink)
        }
        Text(
            label,
            style = if (filled) semibold else smallBold,
            color = ink,
            textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f, fill = false),
        )
    }
}

private const val DISABLED = 0.5f

/** Why something didn't happen, read out when it appears. */
@Composable
fun CrewDayProblem(
    text: String?,
    modifier: Modifier = Modifier,
) {
    if (text.isNullOrBlank()) return
    Text(
        text,
        style = PantopusTextStyle.small,
        color = PantopusColors.error,
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.errorBg)
                .padding(Spacing.s3)
                .semantics { liveRegion = LiveRegionMode.Polite }
                .testTag("crewDay.problem"),
    )
}

/** One of several answers ([multiple] false), or one that can be ticked on its own. */
@Composable
fun CrewDayChoice(
    checked: Boolean,
    onPick: () -> Unit,
    title: String,
    modifier: Modifier = Modifier,
    detail: String? = null,
    aside: String? = null,
    multiple: Boolean = false,
    enabled: Boolean = true,
    titleStyle: TextStyle = PantopusTextStyle.body,
) {
    val accent = actionAccent()
    val tint = if (accent == PantopusColors.business) PantopusColors.businessBg else PantopusColors.infoBg
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .alpha(if (enabled) 1f else DISABLED)
                .clip(shape)
                .background(if (checked) tint else PantopusColors.appSurface)
                .border(1.dp, if (checked) accent else PantopusColors.appBorderStrong, shape)
                .then(
                    if (multiple) {
                        Modifier.toggleable(value = checked, enabled = enabled, role = Role.Checkbox) { onPick() }
                    } else {
                        Modifier.selectable(selected = checked, enabled = enabled, role = Role.RadioButton, onClick = onPick)
                    },
                ).padding(Spacing.s3),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ChoiceMark(checked, multiple, accent, Modifier.padding(top = 2.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = titleStyle, color = PantopusColors.appText)
            detail?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary) }
        }
        aside?.let { Text(it, style = semibold, color = PantopusColors.appText) }
    }
}

@Composable
private fun ChoiceMark(
    checked: Boolean,
    multiple: Boolean,
    accent: Color,
    modifier: Modifier,
) {
    val shape = if (multiple) RoundedCornerShape(Radii.sm) else CircleShape
    Box(
        modifier =
            modifier
                .size(20.dp)
                .clip(shape)
                .background(if (checked) accent else PantopusColors.appSurface)
                .border(1.5.dp, if (checked) accent else PantopusColors.appTextMuted, shape),
        contentAlignment = Alignment.Center,
    ) {
        if (checked && multiple) PantopusIconImage(PantopusIcon.Check, null, size = 14.dp, tint = PantopusColors.appTextInverse)
        if (checked && !multiple) Box(Modifier.size(8.dp).clip(CircleShape).background(PantopusColors.appTextInverse))
    }
}

/** A field with its words above, and a hint or what is wrong with it below. */
@Composable
fun CrewDayField(
    label: String,
    value: String,
    onValue: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    hint: String? = null,
    error: String? = null,
    lines: Int = 1,
    max: Int = 500,
    enabled: Boolean = true,
    testTag: String? = null,
    keyboard: KeyboardOptions =
        KeyboardOptions(
            capitalization = KeyboardCapitalization.Sentences,
            imeAction = if (lines > 1) ImeAction.Default else ImeAction.Done,
        ),
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        PantopusTextField(
            label = label,
            value = value,
            onValueChange = { onValue(it.take(max)) },
            placeholder = placeholder,
            state = error?.let(PantopusFieldState::Error) ?: PantopusFieldState.Default,
            fieldTestTag = testTag,
            keyboardOptions = keyboard,
            enabled = enabled,
            minLines = lines,
            cursorAtEnd = true,
            namesTheField = true,
        )
        if (error == null) hint?.let { Text(it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary) }
    }
}

/** A dollar amount typed as text. */
@Composable
fun CrewDayMoneyField(
    label: String,
    typed: String,
    onTyped: (String) -> Unit,
    modifier: Modifier = Modifier,
    hint: String? = null,
    placeholder: String = "$176",
    testTag: String? = null,
) = CrewDayField(
    label = label,
    value = typed,
    onValue = onTyped,
    modifier = modifier,
    placeholder = placeholder,
    hint = hint,
    max = 10,
    testTag = testTag,
    keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
)

/** A few short answers in a row, one of them picked. */
@Composable
fun CrewDayPill(
    label: String,
    picked: Boolean,
    onPick: () -> Unit,
    modifier: Modifier = Modifier,
    multiple: Boolean = false,
) {
    val accent = actionAccent()
    val shape = RoundedCornerShape(Radii.pill)
    Box(
        modifier =
            modifier
                .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                .clip(shape)
                .background(if (picked) accent else PantopusColors.appSurface)
                .border(1.dp, if (picked) accent else PantopusColors.appBorderStrong, shape)
                .then(
                    if (multiple) {
                        Modifier.toggleable(value = picked, role = Role.Checkbox) { onPick() }
                    } else {
                        Modifier.selectable(selected = picked, role = Role.RadioButton, onClick = onPick)
                    },
                ).padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = smallBold,
            color = if (picked) PantopusColors.appTextInverse else PantopusColors.appText,
            textAlign = TextAlign.Center,
        )
    }
}

/** Keep the full price, consent and totals apart from the credit. Money details depend on the reader. */
@Composable
internal fun CrewDayCredit(credit: CrewDayCreditLineDto?) {
    val text = credit?.text?.takeIf(String::isNotBlank) ?: return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayHeading(text)
        credit.note?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
    }
}
