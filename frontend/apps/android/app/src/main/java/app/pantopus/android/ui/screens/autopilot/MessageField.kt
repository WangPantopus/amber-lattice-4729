package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.theme.PantopusColors

/** The exact words that go out, while the person writes them: in a decision's place for its message. */
@Composable
@Suppress("LongParameterList") // a field and what it says of itself
fun MessageField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    enabled: Boolean,
    most: Int,
    tag: String,
    /** The person asked to write here: the cursor is in it and the keyboard comes up at once. */
    takesKeyboard: Boolean = false,
) {
    val shape = RoundedCornerShape(16.dp)
    val focus = remember { FocusRequester() }
    // After the last letter: they came to change what is there.
    var typed by remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    val shown = if (typed.text == value) typed else TextFieldValue(value, TextRange(value.length))
    LaunchedEffect(Unit) { if (takesKeyboard) runCatching { focus.requestFocus() } }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            label,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
        BasicTextField(
            value = shown,
            onValueChange = {
                typed = it
                if (it.text != value) onChange(it.text)
            },
            enabled = enabled,
            textStyle = TextStyle(fontSize = 16.sp, lineHeight = 24.sp, color = PantopusColors.appText),
            cursorBrush = SolidColor(PantopusColors.primary600),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            minLines = 3,
            maxLines = 8,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .focusRequester(focus)
                    .keepsKeyboard()
                    .clip(shape)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorderStrong, shape)
                    .padding(16.dp)
                    .semantics { contentDescription = label }
                    .testTag(tag),
        )
        Text(
            "${value.length}/$most",
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
}
