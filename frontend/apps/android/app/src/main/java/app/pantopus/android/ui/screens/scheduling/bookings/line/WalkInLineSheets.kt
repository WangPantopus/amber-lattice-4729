package app.pantopus.android.ui.screens.scheduling.bookings.line

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** Somebody who waits: call them before their turn, send them back, or take them off. */
@Composable
internal fun LinePersonSheet(
    id: String,
    ui: WalkInLineUi,
    viewModel: WalkInLineViewModel,
    onClose: () -> Unit,
) {
    val people = ui.line?.people.orEmpty()
    val inLine = people.firstOrNull { it.id == id }
    var known by remember { mutableStateOf(inLine) }
    if (inLine != null && inLine != known) known = inLine
    var removing by rememberSaveable { mutableStateOf(false) }
    // Called or taken off on another device. A refusal is read first.
    val isOver = inLine == null && !ui.busy && ui.problemAt(LinePart.Sheet) == null
    LaunchedEffect(isOver) { if (isOver) onClose() }
    val person = known ?: return
    LineSheet(person.name, ui, onClose) {
        LineNote(person.line)
        CareButton(
            "Call ${person.name} now",
            { viewModel.call(person, LinePart.Sheet, onClose) },
            Modifier.fillMaxWidth().testTag("walkInLine.person.call"),
            kind = CareButtonKind.Filled,
            enabled = !ui.busy,
        )
        if (person.number < people.size) {
            LineSecond("Skip", "walkInLine.person.skip", !ui.busy, Modifier.fillMaxWidth()) {
                viewModel.skipPerson(person, LinePart.Sheet, onClose)
            }
        }
        LineSecond("Take off the line", "walkInLine.person.remove", !ui.busy, Modifier.fillMaxWidth()) { removing = true }
    }
    if (removing) {
        LineQuestion(
            title = "Take ${person.name} off the line?",
            words = "They lose their place. You can add them again, at the end.",
            yes = "Take off",
            no = "Keep their place",
            onYes = { viewModel.remove(person, onClose) },
            onClose = { removing = false },
        )
    }
}

/** Somebody who came in: a first name, and what they came for. */
@Composable
internal fun LineAddSheet(
    ui: WalkInLineUi,
    viewModel: WalkInLineViewModel,
    onClose: () -> Unit,
) {
    val services = ui.line?.services.orEmpty()
    var name by rememberSaveable { mutableStateOf("") }
    var serviceId by rememberSaveable { mutableStateOf<String?>(null) }
    val service = services.firstOrNull { it.id == serviceId } ?: services.firstOrNull()
    LineSheet("Add someone at the door", ui, onClose) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            PantopusTextField(
                label = "First name",
                value = name,
                onValueChange = { name = it.take(WalkInLineUi.LONGEST_NAME) },
                fieldTestTag = "walkInLine.name",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                enabled = !ui.busy,
                namesTheField = true,
            )
            LineNote("First name only. It's gone the day after.")
        }
        LineChoice(
            label = "What they came for",
            options = services.map { it.id to "${it.name}, ${it.minutes} min" },
            chosen = service?.id,
            tag = "walkInLine.service",
            enabled = !ui.busy,
            onPick = { serviceId = it },
        )
        CareButton(
            "Add to the line",
            { service?.let { viewModel.add(name.trim(), it.id, onClose) } },
            Modifier.fillMaxWidth().testTag("walkInLine.add.send"),
            kind = CareButtonKind.Filled,
            enabled = !ui.busy && name.isNotBlank() && service != null,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LineSheet(
    title: String,
    ui: WalkInLineUi,
    onClose: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) = ModalBottomSheet(
    onDismissRequest = onClose,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = PantopusColors.appSurface,
    modifier = Modifier.sheetKeyboardRules(),
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s2, bottom = Spacing.s6),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            title,
            fontSize = 18.sp,
            lineHeight = 24.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        ui.problemAt(LinePart.Sheet)?.let { DealProblem(it, Modifier.testTag("walkInLine.problem")) }
        content()
    }
}

/** Asked before a place in the line is lost, or the line closes. */
@Composable
internal fun LineQuestion(
    title: String,
    words: String,
    yes: String,
    no: String,
    onYes: () -> Unit,
    onClose: () -> Unit,
) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text(title) },
    text = { Text(words) },
    confirmButton = {
        TextButton(
            onClick = {
                onClose()
                onYes()
            },
            modifier = Modifier.testTag("walkInLine.yes"),
        ) { Text(yes) }
    },
    dismissButton = { TextButton(onClick = onClose) { Text(no) } },
)
