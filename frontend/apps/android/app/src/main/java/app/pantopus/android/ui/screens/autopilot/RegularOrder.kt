package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.settings.rules.CareRowUi
import app.pantopus.android.ui.theme.PantopusColors

/** A piece of the sentence: plain words, or a part the person can change ([key]). */
data class SentencePart(
    val words: String,
    val key: String? = null,
)

/** A regular thing, as one sentence the person can edit (07-ui-design-spec.md, section 6), not a form. */
data class RegularOrderUi(
    val sentence: List<SentencePart>,
    val hint: String,
    val nextTitle: String,
    val nextWords: String,
    /** "Skip tomorrow"; null once it is skipped. */
    val skip: DecisionButton?,
    val controls: List<DecisionButton>,
    val lately: List<CareRowUi>,
)

@Composable
fun RegularOrderContent(
    ui: RegularOrderUi,
    onPart: (SentencePart) -> Unit,
    onButton: (DecisionButton) -> Unit,
    onRun: (CareRowUi) -> Unit,
) {
    CareCard {
        Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                editable(ui.sentence, onPart),
                fontSize = 21.sp,
                lineHeight = 36.sp,
                letterSpacing = (-0.3).sp,
                color = PantopusColors.appText,
                modifier = Modifier.testTag("regular.sentence"),
            )
            Text(ui.hint, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        }
    }
    CareCard {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(ui.nextTitle, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Text(ui.nextWords, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
            ui.skip?.let { skip ->
                CareButton(
                    skip.label,
                    { onButton(skip) },
                    Modifier.padding(top = 10.dp).fillMaxWidth().testTag("regular.${skip.key}"),
                    busy = skip.busy,
                )
            }
        }
    }
    CareButtons(
        ui.controls.map { control ->
            { place ->
                CareButton(control.label, { onButton(control) }, place.testTag("regular.${control.key}"), kind = CareButtonKind.Outlined)
            }
        },
    )
    if (ui.lately.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CareSectionTitle("Lately")
            CareRows(ui.lately, startsAtWords = false) { run ->
                CareRow(
                    null,
                    CareTone.Muted,
                    run.title,
                    run.words,
                    if (run.opens) ({ onRun(run) }) else null,
                    Modifier.testTag("regular.run"),
                )
            }
        }
    }
}

/** The changeable words, blue, underlined and each its own link, so TalkBack finds them one by one. */
private fun editable(
    parts: List<SentencePart>,
    onPart: (SentencePart) -> Unit,
) = buildAnnotatedString {
    val style =
        SpanStyle(color = PantopusColors.primary600, fontWeight = FontWeight.Bold, textDecoration = TextDecoration.Underline)
    parts.forEach { part ->
        if (part.key == null) {
            append(part.words)
        } else {
            withLink(LinkAnnotation.Clickable(part.key, TextLinkStyles(style)) { onPart(part) }) { append(part.words) }
        }
    }
}

/** One choice in "Change": what it is and what it costs. */
data class ChangeOption(
    val key: String,
    val label: String,
    val price: String?,
)

data class ChangeUi(
    val title: String,
    /** What is ordered if the person leaves without choosing. */
    val ifNothing: String,
    val options: List<ChangeOption>,
    val picked: String,
    val once: DecisionButton,
    val always: DecisionButton,
)

/** "What would you like?": the choices, then "Just today" or "Every weekday". */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChangeSheet(
    ui: ChangeUi,
    onPick: (ChangeOption) -> Unit,
    onButton: (DecisionButton) -> Unit,
    onClose: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("change.sheet"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    ui.title,
                    fontSize = 22.sp,
                    lineHeight = 28.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.4).sp,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Text(ui.ifNothing, fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary)
            }
            Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                ui.options.forEach { option -> ChangeRow(option, option.key == ui.picked) { onPick(option) } }
            }
            CareButtons(
                listOf(
                    { place ->
                        CareButton(
                            ui.once.label,
                            { onButton(ui.once) },
                            place.testTag("change.${ui.once.key}"),
                            kind = CareButtonKind.Filled,
                        )
                    },
                    { place ->
                        CareButton(
                            ui.always.label,
                            { onButton(ui.always) },
                            place.testTag("change.${ui.always.key}"),
                            kind = CareButtonKind.Outlined,
                        )
                    },
                ),
            )
        }
    }
}

@Composable
private fun ChangeRow(
    option: ChangeOption,
    picked: Boolean,
    onPick: () -> Unit,
) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(if (picked) PantopusColors.primary50 else PantopusColors.appSurface)
                .border(if (picked) 2.dp else 1.dp, if (picked) PantopusColors.primary600 else PantopusColors.appBorderStrong, shape)
                .selectable(selected = picked, role = Role.RadioButton, onClick = onPick)
                .heightIn(min = 56.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .testTag("change.option.${option.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(13.dp),
    ) {
        RadioButton(
            selected = picked,
            onClick = null,
            modifier = Modifier.size(24.dp),
            colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.primary600, unselectedColor = PantopusColors.appTextMuted),
        )
        Text(
            option.label,
            fontSize = 16.5.sp,
            lineHeight = 22.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        option.price?.let {
            Text(it, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextSecondary)
        }
    }
}
