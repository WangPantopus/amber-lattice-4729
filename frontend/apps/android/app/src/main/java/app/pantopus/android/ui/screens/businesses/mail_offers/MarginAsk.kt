@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.mail_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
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
import app.pantopus.android.data.api.models.mailoffers.ResultsAskDto
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * What the business keeps of a full-price sale, before ads: asked once, and changeable where it is used. [onSave] saves it
 * (null forgets it) and reads the page again, since every number under it is the server's. The first answer has a Save
 * button; a later one is saved when the field is left.
 */
@Composable
internal fun MarginAsk(
    ask: ResultsAskDto,
    saving: Boolean,
    onSave: (Int?) -> Unit,
    modifier: Modifier = Modifier,
) {
    var typed by rememberSaveable(ask.value) { mutableStateOf(ask.value?.toString().orEmpty()) }
    val focus = LocalFocusManager.current
    val answered = ask.value != null
    val percent = typed.toIntOrNull()
    val wrong = typed.isNotEmpty() && (percent == null || percent !in 1..ALL_OF_IT)
    val save = { if (!wrong && !saving && percent != ask.value) onSave(percent) }
    val field: @Composable () -> Unit = {
        PercentField(
            label = ask.label,
            typed = typed,
            answered = answered,
            wrong = wrong,
            enabled = !saving,
            onType = { typed = it },
            onLeave = { if (answered) save() },
            onDone = {
                // Leaving the field saves an answer that is being changed; a first one is saved here.
                if (!answered) save()
                focus.clearFocus()
            },
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = modifier.fillMaxWidth().testTag("mailMargin")) {
        if (hugeText()) {
            Label(ask.label)
            field()
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Label(ask.label, Modifier.weight(1f))
                field()
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Column(modifier = Modifier.weight(1f)) {
                if (wrong) {
                    Text("A number from 1 to 100.", color = PantopusColors.error, fontSize = 12.5.sp, lineHeight = 18.sp)
                } else {
                    ask.sub?.let { Quiet(it, 12.5.sp) }
                }
            }
            if (!answered) {
                val ready = typed.isNotEmpty() && !wrong && !saving
                TextButton(onClick = save, enabled = ready, modifier = Modifier.testTag("mailMargin.save")) {
                    Text(
                        if (saving) "Saving…" else "Save",
                        color = if (ready) PantopusColors.primary600 else PantopusColors.appTextMuted,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

@Composable
private fun Label(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, color = PantopusColors.appText, fontSize = 14.sp, lineHeight = 20.sp, modifier = modifier)
}

@Suppress("LongParameterList")
@Composable
private fun PercentField(
    label: String,
    typed: String,
    /** An answer already given reads "60%"; the first one is dollars out of a $100 sale. */
    answered: Boolean,
    wrong: Boolean,
    enabled: Boolean,
    onType: (String) -> Unit,
    onLeave: () -> Unit,
    onDone: () -> Unit,
) {
    var inIt by remember { mutableStateOf(false) }
    var value by remember { mutableStateOf(TextFieldValue(typed)) }
    if (value.text != typed) value = TextFieldValue(typed, TextRange(typed.length))
    // Tapping the number picks all of it, so what is typed takes its place.
    LaunchedEffect(inIt) { if (inIt) value = value.copy(selection = TextRange(0, value.text.length)) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        modifier =
            Modifier
                .keepsKeyboard()
                .width(if (hugeText()) 160.dp else 92.dp)
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(
                    1.dp,
                    when {
                        wrong -> PantopusColors.error
                        inIt -> PantopusColors.primary600
                        else -> PantopusColors.appBorderStrong
                    },
                    RoundedCornerShape(Radii.md),
                ).padding(horizontal = Spacing.s3),
    ) {
        if (!answered) Sign("$")
        BasicTextField(
            value = value,
            onValueChange = { new ->
                val digits = new.text.filter(Char::isDigit).take(MOST_DIGITS)
                value = if (digits == new.text) new else TextFieldValue(digits, TextRange(digits.length))
                onType(digits)
            },
            enabled = enabled,
            singleLine = true,
            textStyle =
                TextStyle(
                    color = PantopusColors.appText,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.End,
                ),
            cursorBrush = SolidColor(PantopusColors.primary600),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { onDone() }),
            modifier =
                Modifier
                    .weight(1f)
                    .onFocusChanged { now ->
                        val left = inIt && !now.isFocused
                        inIt = now.isFocused
                        if (left) onLeave()
                    }.semantics { contentDescription = label }
                    .testTag("mailMargin.field"),
        )
        if (answered) Sign("%")
    }
}

@Composable
private fun Sign(text: String) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
}

/** Every cent of the sale. */
private const val ALL_OF_IT = 100

/** "100". */
private const val MOST_DIGITS = 3
