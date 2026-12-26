@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.LearningPageResponse
import app.pantopus.android.data.api.models.deals.LearningSourceDto
import app.pantopus.android.data.api.models.deals.TouchedDealDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors

/** The pages these lead to. */
class LearningRoutes(
    val onBack: () -> Unit,
    /** One remembered preference, by its memory's id. */
    val onPreference: (memoryId: String) -> Unit,
    /** A search that rested on one. */
    val onOpenLink: (String) -> Unit,
)

/** "What I can learn from" (65): three toggles, and what came of them. */
@Composable
fun LearningScreen(
    routes: LearningRoutes,
    viewModel: LearningViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asksOff by rememberSaveable { mutableStateOf<String?>(null) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.returned() }
    val page = ui.page
    CarePage(
        title = page?.title ?: LearningWords.LEARN_FROM,
        onBack = routes.onBack,
        modifier = Modifier.testTag("learning.screen"),
        pull = rememberCarePull(ui.loading, viewModel::load),
    ) {
        when {
            page != null ->
                LearningBody(page, ui, online, routes, viewModel) { source ->
                    if (source.on) asksOff = source.id else viewModel.turn(source.id, on = true)
                }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
    asksOff?.let { source ->
        CareQuestion(
            AICareConfirmDto(
                "Stop using this?",
                "What came from it isn’t used any more. You can keep or forget each one.",
                "Turn it off",
                "Leave it on",
            ),
            onYes = {
                asksOff = null
                viewModel.turn(source, on = false)
            },
            onNo = { asksOff = null },
        )
    }
}

@Composable
private fun LearningBody(
    page: LearningPageResponse,
    ui: LearningUi,
    online: Boolean,
    routes: LearningRoutes,
    viewModel: LearningViewModel,
    onToggle: (LearningSourceDto) -> Unit,
) {
    val waits = ui.busy != null || !online
    DealNoteStrong(page.promise)
    ui.problem?.let {
        DealSaid(
            it,
            Modifier.testTag("learning.problem"),
            action = DealAction("Check again", viewModel::load, enabled = !ui.loading, tag = "learning.checkAgain").takeIf { ui.unsure },
        )
    }
    ui.said?.let { DealCard(it, null, Modifier.testTag("learning.said"), tone = DealTone.Info, live = true) }
    if (!online) DealCard(LearningWords.OFFLINE, null, tone = DealTone.Warn, live = true)
    DealGroup { page.sources.forEach { source -> SourceCard(source, enabled = !waits) { onToggle(source) } } }
    DealNote(page.never, Modifier.testTag("learning.never"))
    if (page.sources.none { it.on }) DealNote("Everything stays off until you turn it on.")
    if (ui.held.isNotEmpty()) {
        DealGroup(Modifier.testTag("learning.held")) {
            DealLabel("Not used any more")
            CareRows(ui.held, startsAtWords = false) { one ->
                WordsRow(one.title, "Keep or forget it") { routes.onPreference(one.id) }
            }
        }
    }
    TouchedDeals(ui.touched, routes.onOpenLink)
    SuggestionHere(page.suggestion, ui.answered, onAnswered = { _, choice -> viewModel.answered(choice) }, onStale = viewModel::load)
    if (page.preferences.isNotEmpty()) {
        DealGroup(Modifier.testTag("learning.preferences")) {
            DealLabel("Remembered")
            CareRows(page.preferences, startsAtWords = false) { one ->
                WordsRow(one.title, one.stateLine) { routes.onPreference(one.memoryId) }
            }
        }
    }
    if (page.declined.isNotEmpty()) {
        DealGroup(Modifier.testTag("learning.declined")) {
            DealLabel("You said No thanks")
            CareRows(page.declined, startsAtWords = false) { one ->
                CareRow(
                    icon = null,
                    tone = CareTone.Muted,
                    title = one.title,
                    subtitle = null,
                    onClick = null,
                    trailing = {
                        CareTextAction(
                            one.label,
                            { viewModel.askAgain(one.id) },
                            Modifier.testTag("learning.askAgain"),
                            enabled = !waits,
                            saidAs = "${one.label}: ${one.title}",
                        )
                    },
                )
            }
        }
    }
}

/** A sentence of the page's own size. */
@Composable
internal fun DealNoteStrong(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, fontSize = 16.sp, lineHeight = 23.sp, color = PantopusColors.appText, modifier = modifier.padding(horizontal = 2.dp))

/** A row of words that opens something. */
@Composable
internal fun WordsRow(
    title: String,
    line: String?,
    onClick: (() -> Unit)?,
) = CareRow(icon = null, tone = CareTone.Muted, title = title, subtitle = line, onClick = onClick)

/** One thing it may learn from: what is read, how far back, and its own toggle. The whole card is the toggle. */
@Composable
private fun SourceCard(
    source: LearningSourceDto,
    enabled: Boolean,
    onToggle: () -> Unit,
) = CareCard(Modifier.testTag("learning.source.${source.id}")) {
    val toggle: @Composable () -> Unit = {
        Switch(
            checked = source.on,
            onCheckedChange = null,
            enabled = enabled,
            colors =
                SwitchDefaults.colors(
                    checkedTrackColor = PantopusColors.primary600,
                    checkedThumbColor = Color.White,
                    uncheckedTrackColor = PantopusColors.appBorderStrong,
                    uncheckedThumbColor = Color.White,
                    uncheckedBorderColor = Color.Transparent,
                ),
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
    val shape =
        Modifier
            .fillMaxWidth()
            .toggleable(source.on, enabled = enabled, role = Role.Switch) { onToggle() }
            .testTag("learning.toggle.${source.id}")
            .heightIn(min = 56.dp)
            .padding(horizontal = 16.dp, vertical = 14.dp)
    val words: @Composable (Modifier) -> Unit = { place ->
        Column(modifier = place, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(source.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(source.line, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText)
            Text(
                listOfNotNull(source.range, source.sinceLine).joinToString(". "),
                fontSize = 14.sp,
                lineHeight = 19.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
    if (largestText) {
        Column(shape, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            words(Modifier)
            toggle()
        }
    } else {
        Row(shape, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            words(Modifier.weight(1f))
            toggle()
        }
    }
}

/**
 * What a change of what is remembered did to searches that rested on it: what waits to be read again first. Nothing bought, booked or
 * paid is ever in it.
 */
@Composable
fun TouchedDeals(
    touched: List<TouchedDealDto>,
    onOpenLink: (String) -> Unit,
) {
    if (touched.isEmpty()) return
    DealGroup(Modifier.testTag("touched")) {
        DealLabel("What it touched")
        val opens: (TouchedDealDto) -> (() -> Unit)? = { one -> one.link?.let { link -> { onOpenLink(link) } } }
        val (waits, goesOn) = touched.partition { it.waits }
        waits.forEach { DealCard(it.title, it.line, tone = DealTone.Warn, onClick = opens(it)) }
        if (goesOn.isNotEmpty()) CareRows(goesOn, startsAtWords = false) { one -> WordsRow(one.title, one.line, opens(one)) }
    }
}
