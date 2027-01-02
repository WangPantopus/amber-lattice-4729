@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs.inquiry

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.quotes.QuoteVisitTerms
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

private const val MESSAGE_LINES = 5

/** One question to one business. It stays open while the question goes out, so its answer is seen. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TaskQuestionSheet(
    ui: TaskInquiryUi,
    viewModel: TaskInquiryViewModel,
) {
    val busy by rememberUpdatedState(ui.busy)
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = viewModel::close,
        sheetState =
            rememberModalBottomSheetState(
                skipPartiallyExpanded = true,
                confirmValueChange = { it != SheetValue.Hidden || !busy },
            ),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s5)
                    .padding(bottom = Spacing.s5)
                    .testTag("taskInquiry.question"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) { Question(ui, viewModel) }
    }
}

@Composable
private fun Question(
    ui: TaskInquiryUi,
    viewModel: TaskInquiryViewModel,
) {
    val business = ui.selected ?: return
    val checking = ui.attempt != null
    Text(
        if (checking) "Check your question" else "Ask ${business.name}",
        fontSize = 18.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        modifier = Modifier.semantics { heading() },
    )
    InquiryName(business)
    if (ui.asksCleaning) CleaningFields(ui, viewModel::say)
    PantopusTextField(
        label = "Your message to ${business.name}",
        value = ui.text,
        onValueChange = viewModel::write,
        modifier = Modifier.fillMaxWidth(),
        placeholder = "Your question",
        fieldTestTag = "taskInquiry.message",
        enabled = !ui.busy && !checking,
        minLines = MESSAGE_LINES,
        cursorAtEnd = true,
        namesTheField = true,
    )
    Text(
        "Only this business gets your question. Leave out your address and access instructions.",
        fontSize = 14.sp,
        color = PantopusColors.appTextSecondary,
    )
    Text("Your task stays open. No visit or payment is scheduled.", fontSize = 14.sp, color = PantopusColors.appText)
    if (ui.message.length > MAX_QUESTION) {
        Text("Shorten your question to 1,000 characters.", fontSize = 14.sp, color = PantopusColors.error)
    }
    InquiryNotice(ui.notice)
    val wide = Modifier.fillMaxWidth()
    if (checking) {
        CareButton("Check again", viewModel::check, wide.testTag("taskInquiry.check"), CareButtonKind.Outlined, !ui.busy, ui.busy)
        return
    }
    CareButton(
        "Send to ${business.name}",
        viewModel::send,
        wide.testTag("taskInquiry.send"),
        CareButtonKind.Filled,
        ui.canSend,
        ui.busy,
    )
    CareButton("Save draft", { viewModel.save(discard = false) }, wide.testTag("taskInquiry.save"), enabled = ui.canSend)
    CareButton(
        "Discard draft",
        { viewModel.save(discard = true) },
        wide.testTag("taskInquiry.discard"),
        CareButtonKind.Destructive,
        !ui.busy,
    )
}

@Composable
private fun CleaningFields(
    ui: TaskInquiryUi,
    change: (CleaningWords) -> Unit,
) {
    val said = ui.cleaning
    var open by remember { mutableStateOf(false) }
    PantopusTextField(
        label = "What to clean",
        value = said.rooms,
        onValueChange = { change(said.copy(rooms = it.take(MAX_ROOMS))) },
        modifier = Modifier.fillMaxWidth(),
        placeholder = "Kitchen and two bathrooms",
        fieldTestTag = "taskInquiry.rooms",
        enabled = !ui.busy,
        namesTheField = true,
    )
    Text("How often", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    Box {
        val chosen = oftenWord(said.often)
        CareButton(
            chosen,
            { open = true },
            Modifier.testTag("taskInquiry.often"),
            CareButtonKind.Outlined,
            !ui.busy,
            saidAs = "How often: $chosen",
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            (listOf(null) + QuoteVisitTerms.Cadence.entries).forEach { often ->
                DropdownMenuItem(
                    text = { Text(oftenWord(often)) },
                    onClick = {
                        open = false
                        change(said.copy(often = often))
                    },
                )
            }
        }
    }
    Text(
        "These go in the message below. You can change any of it.",
        fontSize = 14.sp,
        color = PantopusColors.appTextSecondary,
    )
}

private fun oftenWord(often: QuoteVisitTerms.Cadence?): String =
    when (often) {
        null -> "Not decided"
        QuoteVisitTerms.Cadence.Once -> "One visit"
        else -> often.label
    }
