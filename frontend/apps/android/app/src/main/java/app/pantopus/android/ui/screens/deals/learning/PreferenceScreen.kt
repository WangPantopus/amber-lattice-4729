@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.PreferenceEditDto
import app.pantopus.android.data.api.models.deals.PreferenceResponse
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull

/** One remembered preference (08B): in use (72A), put aside (72B), and what forgetting it touched (73). */
@Composable
fun PreferenceScreen(
    routes: LearningRoutes,
    viewModel: PreferenceViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asksForget by rememberSaveable { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val page = ui.page
    val forgotten = ui.forgotten
    CarePage(
        title = LearningWords.MEMORY,
        onBack = routes.onBack,
        modifier = Modifier.testTag("preference.screen"),
        pull = if (forgotten == null) rememberCarePull(ui.loading, viewModel::load) else null,
    ) {
        when {
            forgotten != null -> {
                DealGroup(Modifier.testTag("preference.forgotten")) {
                    DealHeading("Forgotten")
                    page?.let { DealNote(it.title, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                    if (forgotten.isEmpty()) DealNote("Nothing else changed.")
                }
                TouchedDeals(forgotten, routes.onOpenLink)
                CareButton("Done", routes.onBack, Modifier.fillMaxWidth().testTag("preference.done"), kind = CareButtonKind.Filled)
            }
            page != null -> PreferenceBody(page, ui, online, routes, viewModel) { asksForget = true }
            ui.gone ->
                DealGroup {
                    DealCard("This isn’t remembered any more.", null, Modifier.testTag("preference.gone"), live = true)
                    CareButton("Back", routes.onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
    if (asksForget && page != null) {
        CareQuestion(
            AICareConfirmDto("Forget “${page.title}”?", "${page.forget.line} ${page.forget.note}", "Forget preference", "Keep it"),
            onYes = {
                asksForget = false
                viewModel.forget()
            },
            onNo = { asksForget = false },
            destructive = true,
        )
    }
}

@Composable
private fun PreferenceBody(
    page: PreferenceResponse,
    ui: PreferenceUi,
    online: Boolean,
    routes: LearningRoutes,
    viewModel: PreferenceViewModel,
    onForget: () -> Unit,
) {
    DealGroup {
        DealHeading(page.title, Modifier.testTag("preference.title"))
        if (page.state == PreferenceResponse.HELD) {
            DealCard(page.why.line, null, Modifier.testTag("preference.held"), tone = DealTone.Warn)
        } else {
            DealCard(page.why.title, page.why.line, Modifier.testTag("preference.why"))
        }
        DealNote(page.rememberedLine)
    }
    ui.problem?.let { DealSaid(it, Modifier.testTag("preference.problem")) }
    if (!online) DealCard(LearningWords.OFFLINE, null, tone = DealTone.Warn, live = true)
    TouchedDeals(ui.touched, routes.onOpenLink)
    if (page.usedIn.rows.isEmpty()) {
        DealNote(page.usedIn.title, Modifier.testTag("preference.used"))
    } else {
        DealGroup(Modifier.testTag("preference.used")) {
            DealLabel(page.usedIn.title)
            CareRows(page.usedIn.rows, startsAtWords = false) { one ->
                WordsRow(one.title, one.line, one.link?.let { link -> { routes.onOpenLink(link) } })
            }
        }
    }
    val edit = page.edit
    if (ui.editing != null && edit != null) {
        PreferenceEditor(edit, page.forget.note, ui, online, viewModel)
    } else {
        PreferenceButtons(page, ui, online, viewModel, onForget)
    }
}

@Composable
private fun PreferenceButtons(
    page: PreferenceResponse,
    ui: PreferenceUi,
    online: Boolean,
    viewModel: PreferenceViewModel,
    onForget: () -> Unit,
) {
    val label: (String) -> String? = { kind -> page.actions.firstOrNull { it.kind == kind }?.label }
    val free = ui.busy == null && online
    DealGroup {
        DealCard(page.forget.title, "${page.forget.line} ${page.forget.note}", Modifier.testTag("preference.ifForgotten"))
        label(PreferenceUi.KEEP)?.let {
            CareButton(
                it,
                viewModel::keep,
                Modifier.fillMaxWidth().testTag("preference.keep"),
                kind = CareButtonKind.Filled,
                enabled = free,
                busy = ui.busy == PreferenceUi.KEEP,
            )
        }
        if (page.edit != null) {
            label(PreferenceUi.EDIT)?.let {
                CareButton(
                    it,
                    viewModel::openEditor,
                    Modifier.fillMaxWidth().testTag("preference.editOpen"),
                    kind = CareButtonKind.Outlined,
                    enabled = free,
                )
            }
        }
        CareButton(
            label(PreferenceUi.FORGET) ?: "Forget preference",
            onForget,
            Modifier.fillMaxWidth().testTag("preference.forget"),
            kind = CareButtonKind.Destructive,
            enabled = free,
            busy = ui.busy == PreferenceUi.FORGET,
        )
    }
}

@Composable
private fun PreferenceEditor(
    edit: PreferenceEditDto,
    /** "This won’t change an existing deal." */
    note: String,
    ui: PreferenceUi,
    online: Boolean,
    viewModel: PreferenceViewModel,
) = DealGroup(Modifier.testTag("preference.edit")) {
    DealLabel(edit.title)
    edit.choices.forEach { one ->
        DealChoice(
            one.label,
            null,
            chosen = ui.editing == one.value,
            onChoose = { viewModel.choose(one.value) },
            modifier = Modifier.testTag("preference.choice.${one.value}"),
            enabled = ui.busy == null,
        )
    }
    DealNote(note)
    CareButton(
        "Save",
        viewModel::saveEdit,
        Modifier.fillMaxWidth().testTag("preference.save"),
        kind = CareButtonKind.Filled,
        enabled = ui.busy == null && online && edit.choices.none { it.chosen && it.value == ui.editing } && !ui.editing.isNullOrEmpty(),
        busy = ui.busy == PreferenceUi.EDIT,
    )
    CareTextAction("Not now", viewModel::closeEditor, Modifier.fillMaxWidth(), enabled = ui.busy == null)
}
