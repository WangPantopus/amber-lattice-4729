@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.CounterDraftResponse
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.rules.CarePage

/** "Ask for a change" (14). Nothing is sent before the button is pressed. */
@Composable
fun AskForChangeScreen(
    onBack: () -> Unit,
    viewModel: AskForChangeViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.sent) { if (ui.sent) onBack() }
    val draft = ui.draft
    CarePage(
        title = "Ask for a change",
        onBack = onBack,
        modifier = Modifier.testTag("ask.page"),
        footer = {
            if (draft != null) {
                DealFooter(
                    primary =
                        DealAction(
                            ui.button,
                            viewModel::send,
                            enabled = ui.amountValue != null && online && !ui.sending,
                            busy = ui.sending,
                            tag = "ask.send",
                        ),
                    quiet = DealAction("Not now", onBack, enabled = !ui.sending, tag = "ask.notNow"),
                    why = DealWords.OFFLINE.takeIf { !online },
                )
            }
        },
    ) {
        when {
            draft != null -> AskBody(draft, ui, viewModel)
            ui.refused != null ->
                DealGroup {
                    DealCard(ui.refused.orEmpty(), null, Modifier.testTag("ask.refused"), live = true)
                    CareButton("Back to the bid", onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
}

@Composable
private fun AskBody(
    draft: CounterDraftResponse,
    ui: AskForChangeUi,
    viewModel: AskForChangeViewModel,
) {
    DealGroup {
        DealHeading(draft.title, Modifier.testTag("ask.title"))
        // "Ask Alex for a change" says whose bid it is.
        val whose = draft.title.removePrefix("Ask ").removeSuffix(" for a change")
        draft.bidLine?.let { DealRowsCard(rows = listOf({ DealRow("$whose’s bid", it) })) }
    }
    if (draft.include.isNotEmpty()) {
        DealGroup {
            DealLabel(draft.title.removeSuffix(" for a change") + " to add")
            draft.include.forEach { one ->
                DealChoice(
                    one.label,
                    null,
                    chosen = one.key in ui.include,
                    onChoose = { viewModel.toggle(one.key) },
                    modifier = Modifier.testTag("ask.include.${one.key}"),
                    kind = ChoiceKind.Toggle,
                    enabled = !ui.sending,
                )
            }
        }
    }
    DealGroup {
        DealRowsCard(
            rows =
                listOf(
                    {
                        DealNumberRow(
                            if (ui.amount.isEmpty()) "What would you pay in total?" else "You’d pay in total",
                            ui.amount,
                            viewModel::setAmount,
                            before = "$",
                            placeholder = "$",
                            decimal = true,
                            strong = true,
                            tag = "ask.amount",
                        )
                    },
                ),
        )
        val typed = "You typed this.".takeIf { ui.typed && ui.amountValue != null }
        val note = listOfNotNull(typed, draft.amountNote).joinToString(" ")
        if (note.isNotEmpty()) DealNote(note, Modifier.testTag("ask.amountNote"))
    }
    PantopusTextField(
        label = "Message",
        value = ui.message,
        onValueChange = viewModel::setMessage,
        minLines = 3,
        enabled = !ui.sending,
        fieldTestTag = "ask.message",
        namesTheField = true,
    )
    DealGroup {
        ui.problem?.let { DealSaid(it, Modifier.testTag("ask.problem")) }
        draft.after?.let { DealNote(it) }
        draft.expiresLine?.let { DealNote(it) }
    }
}
