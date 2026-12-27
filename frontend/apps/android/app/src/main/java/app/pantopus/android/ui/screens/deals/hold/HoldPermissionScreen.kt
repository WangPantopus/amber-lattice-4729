@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.hold

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.CardHoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldPermissionDto
import app.pantopus.android.data.api.models.deals.HoldRangeDto
import app.pantopus.android.data.api.models.deals.HoldSheetDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.compose.listing.ComesIntoView
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.DollarsRow
import app.pantopus.android.ui.screens.deals.HourBoxes
import app.pantopus.android.ui.screens.deals.work.time
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.theme.PantopusColors

/** The ways from the two yeses of a buyer. */
class HoldPermissionRoutes(
    val onBack: () -> Unit,
    /** The search itself: something it has to say first. */
    val onEdit: (dealId: String) -> Unit,
    val onAddCard: () -> Unit,
)

/** "Reserve one match for me", then, apart from it, "Allow one automatic hold" (07A and 07B). */
@Composable
fun HoldPermissionScreen(routes: HoldPermissionRoutes) = HoldPermissionPage(routes, hiltViewModel())

@Composable
private fun HoldPermissionPage(
    routes: HoldPermissionRoutes,
    viewModel: HoldPermissionViewModel,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asksToTakeBack by rememberSaveable { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.done) { if (ui.done) routes.onBack() }
    val back: () -> Unit = { if (!viewModel.back()) routes.onBack() }
    BackHandler(enabled = ui.step != HoldStep.Reserve || ui.working) { viewModel.back() }
    val sheet = ui.sheet
    // Each step begins at its top: the last one's place on the page isn't this one's.
    key(ui.step) {
        CarePage(title = ui.step.title, onBack = back, modifier = Modifier.testTag("hold.${ui.step.name}")) {
            when {
                ui.gone ->
                    DealCard("This isn’t here any more.", null, Modifier.testTag("hold.gone"), onClick = routes.onBack, live = true)
                ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
                sheet == null -> CareRowsPlaceholder(rows = 4)
                else -> {
                    ui.problem?.let { ComesIntoView(there = true) { DealSaid(it, Modifier.testTag("hold.problem")) } }
                    Step(sheet, ui, online, viewModel, routes) { asksToTakeBack = true }
                }
            }
        }
    }
    sheet?.given?.takeBack?.confirm?.takeIf { asksToTakeBack }?.let { words ->
        CareQuestion(
            words,
            onYes = {
                asksToTakeBack = false
                viewModel.takeBack()
            },
            onNo = { asksToTakeBack = false },
            destructive = true,
        )
    }
}

private val HoldStep.title: String
    get() =
        when (this) {
            HoldStep.Reserve -> "Handle everything"
            HoldStep.Card -> "Card hold permission"
            HoldStep.Hours -> "When I may buy"
            HoldStep.Words -> "What you allow"
        }

@Composable
@Suppress("LongParameterList")
private fun Step(
    sheet: HoldSheetDto,
    ui: HoldPermissionUi,
    online: Boolean,
    viewModel: HoldPermissionViewModel,
    routes: HoldPermissionRoutes,
    onTakeBack: () -> Unit,
) {
    val blocked = sheet.blocked
    when {
        blocked != null -> {
            // What stands can be read, also when nothing new can be allowed: a seller has said yes, for one.
            Given(sheet.given)
            DealCard(blocked.line, null, Modifier.testTag("hold.blocked"), tone = DealTone.Warn, live = true)
            DealButtons(
                DealAction("Change search", { routes.onEdit(viewModel.dealId) }, tag = "hold.edit").takeIf { blocked.code in SAY_IT_FIRST },
                quiet = DealAction("Back", routes.onBack, tag = "hold.back"),
            )
        }
        ui.step == HoldStep.Reserve -> ReserveStep(sheet, ui, online, viewModel, routes.onBack, onTakeBack)
        ui.step == HoldStep.Card -> CardStep(sheet.hold, ui, online, viewModel, routes.onAddCard)
        ui.step == HoldStep.Hours -> HoursStep(sheet.hold, ui.draft, viewModel)
        else -> WordsStep(ui, online, viewModel)
    }
}

/** What the search can still say, and nothing else is in the way. */
private val SAY_IT_FIRST = setOf("NOT_NEGOTIATING", "KIND_MISSING", "LIMIT_MISSING")

/** What stands already, over the choice of a new one, with the words they allowed. */
@Composable
private fun Given(given: HoldPermissionDto?) {
    if (given?.stands != true) return
    var reads by rememberSaveable { mutableStateOf(false) }
    DealGroup {
        DealCard(given.title, given.line, Modifier.testTag("hold.given"), tone = DealTone.Good)
        given.text?.takeIf { it.isNotBlank() }?.let { words ->
            CareTextAction(if (reads) "Close" else "Read what you allowed", { reads = !reads }, Modifier.testTag("hold.given.read"))
            if (reads) AllowedWords(words)
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun ReserveStep(
    sheet: HoldSheetDto,
    ui: HoldPermissionUi,
    online: Boolean,
    viewModel: HoldPermissionViewModel,
    onBack: () -> Unit,
    onTakeBack: () -> Unit,
) {
    val reserve = sheet.reserve
    val draft = ui.draft
    val stands = sheet.given?.stands == true
    Given(sheet.given)
    DealHeading(reserve.title)
    DealRows(reserve.rows, Modifier.testTag("hold.search"))
    DealChoice(
        reserve.option.title.orEmpty(),
        reserve.option.line,
        chosen = draft.reserves,
        onChoose = { viewModel.change(draft.copy(reserves = !draft.reserves)) },
        modifier = Modifier.testTag("hold.reserves"),
        kind = ChoiceKind.Toggle,
        enabled = !ui.working,
        box = true,
    )
    reserve.note?.let { DealCard(it.title.orEmpty(), it.line) }
    reserve.footer?.let { DealNote(it) }
    DealButtons(
        DealAction(reserve.next, { viewModel.go(HoldStep.Card) }, enabled = draft.reserves && online && !ui.working, tag = "hold.next"),
        // Where something is allowed already, asking before means that it is taken back.
        quiet =
            DealAction(
                reserve.ask,
                if (stands) onTakeBack else onBack,
                enabled = !stands || online,
                busy = ui.working,
                tag = "hold.ask",
            ),
        why = DealWords.OFFLINE.takeIf { !online },
    )
}

@Composable
private fun CardStep(
    hold: CardHoldSheetDto,
    ui: HoldPermissionUi,
    online: Boolean,
    viewModel: HoldPermissionViewModel,
    onAddCard: () -> Unit,
) {
    val draft = ui.draft
    DealHeading(hold.title)
    Cards(hold, draft, viewModel, onAddCard)
    val hours = hoursProblem(draft.week, draft.weekend, hold.hours.widest)
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                add {
                    DollarsRow("Per purchase", draft.purchase, draft.purchaseProblem(hold), "hold.purchase", placeholder = "") {
                        viewModel.change(draft.copy(purchase = it))
                    }
                }
                add {
                    DollarsRow("Monthly cap", draft.month, draft.monthProblem(hold), "hold.month", placeholder = "") {
                        viewModel.change(draft.copy(month = it))
                    }
                }
                hold.used?.let { used -> add { DealRow("Used this month", used.text, Modifier.testTag("hold.used")) } }
                add {
                    val words = hoursWords(draft.week, draft.weekend)
                    DealRow("Hours", words, Modifier.testTag("hold.hours"), onClick = { viewModel.go(HoldStep.Hours) }, does = "Change")
                }
            },
    )
    hours?.let { DealProblem(it) }
    draft.monthLine(hold)?.let { DealCard(it, null, Modifier.testTag("hold.used.line"), tone = DealTone.Warn) }
    DealChoice(
        hold.option.title.orEmpty(),
        hold.option.line,
        chosen = draft.holds,
        onChoose = { viewModel.change(draft.copy(holds = !draft.holds)) },
        modifier = Modifier.testTag("hold.holds"),
        kind = ChoiceKind.Toggle,
        enabled = !ui.working && hold.blocked == null,
        box = true,
    )
    hold.notes.filter { it.title != null }.forEach { DealCard(it.title.orEmpty(), it.line, tone = DealTone.Warn) }
    hold.cards.firstOrNull { it.id == draft.cardId }?.line?.let { DealNote(it, Modifier.testTag("hold.cardLine")) }
    hold.notes.filter { it.title == null }.forEach { note -> note.line?.let { DealNote(it) } }
    DealButtons(
        DealAction(
            hold.allow,
            { viewModel.readWords(withHold = true) },
            enabled = draft.holds && draft.choice(hold) != null && online,
            busy = ui.working,
            tag = "hold.allow",
        ),
        quiet = DealAction(hold.ask, { viewModel.readWords(withHold = false) }, enabled = online, busy = ui.working, tag = "hold.askFirst"),
        why = DealWords.OFFLINE.takeIf { !online },
    )
}

/** The card it is for, and in place all of theirs: one that can't be used for this says why. */
@Composable
private fun Cards(
    hold: CardHoldSheetDto,
    draft: HoldDraft,
    viewModel: HoldPermissionViewModel,
    onAddCard: () -> Unit,
) = DealGroup {
    val chosen = hold.cards.firstOrNull { it.id == draft.cardId }
    var open by rememberSaveable { mutableStateOf(chosen == null) }
    DealRowsCard(
        rows =
            listOf {
                DealRow(
                    "Payment method",
                    chosen?.label ?: "None yet",
                    Modifier.testTag("hold.card"),
                    onClick = { open = !open },
                    does = if (open) "Close" else "Choose",
                )
            },
    )
    // Another card doesn't help while they rest: only without one does this lead to a new one.
    val (blocked, noCard) = (hold.blocked to hold.noCard)
    when {
        blocked != null -> DealCard(blocked.line, null, Modifier.testTag("hold.resting"), tone = DealTone.Warn)
        noCard != null -> DealCard(noCard, null, Modifier.testTag("hold.noCard"), tone = DealTone.Warn, onClick = onAddCard)
    }
    AnimatedVisibility(open) {
        DealGroup {
            hold.cards.forEach { card ->
                val tag = Modifier.testTag("hold.card.${card.id}")
                if (card.can) {
                    DealChoice(
                        card.label,
                        card.line,
                        chosen = card.id == draft.cardId,
                        onChoose = {
                            viewModel.change(draft.copy(cardId = card.id))
                            open = false
                        },
                        modifier = tag,
                        radio = true,
                    )
                } else {
                    // Nothing to choose: it has no circle, and says why.
                    DealCard(card.label, card.why, tag)
                }
            }
            if (hold.noCard == null) CareTextAction("Add another card", onAddCard, Modifier.testTag("hold.addCard"))
        }
    }
}

/** Never wider than anybody may have them; looking and negotiating don't wait for them. */
@Composable
private fun HoursStep(
    hold: CardHoldSheetDto,
    draft: HoldDraft,
    viewModel: HoldPermissionViewModel,
) {
    var week by rememberSaveable(stateSaver = RangeSaver) { mutableStateOf(draft.week) }
    var weekend by rememberSaveable(stateSaver = RangeSaver) { mutableStateOf(draft.weekend) }
    val problem = hoursProblem(week, weekend, hold.hours.widest)
    DealHeading(hold.hours.title)
    Range("Monday to Friday", week, "hold.week") { week = it }
    Range("Saturday and Sunday", weekend, "hold.weekend") { weekend = it }
    problem?.let { DealProblem(it) }
    hold.hours.anyHour?.let { DealCard(it.title.orEmpty(), it.line, tone = DealTone.Good) }
    hold.hours.waits?.takeIf { problem == null }?.let { DealCard(it.title.orEmpty(), waitsWords(week), tone = DealTone.Info) }
    hold.hours.line?.takeIf { it != problem }?.let { DealNote(it) }
    DealButtons(
        DealAction(
            "Save hours",
            {
                viewModel.change(draft.copy(week = week, weekend = weekend))
                viewModel.go(HoldStep.Card)
            },
            enabled = problem == null,
            tag = "hold.saveHours",
        ),
        quiet = DealAction("Back", { viewModel.go(HoldStep.Card) }, tag = "hold.hoursBack"),
    )
}

@Composable
private fun Range(
    label: String,
    range: HoldRangeDto,
    tag: String,
    onChange: (HoldRangeDto) -> Unit,
) = DealGroup {
    var picksStart by rememberSaveable { mutableStateOf<Boolean?>(null) }
    DealLabel(label)
    HourBoxes(range.from, range.to, tag) { picksStart = it }
    picksStart?.let { starts ->
        TimeOnlyPickerDialog(
            initial = (if (starts) range.from else range.to).time(),
            onSelect = { time ->
                onChange(if (starts) range.copy(from = time.toQuarter()) else range.copy(to = time.toQuarter()))
                picksStart = null
            },
            onDismiss = { picksStart = null },
        )
    }
}

/** The very words that are kept with the permission. Who they are is asked after them. */
@Composable
private fun WordsStep(
    ui: HoldPermissionUi,
    online: Boolean,
    viewModel: HoldPermissionViewModel,
) {
    val words = ui.words ?: return
    DealHeading("Read this before you say yes")
    AllowedWords(words.text, Modifier.testTag("hold.words"))
    words.line?.let { DealCard(it, null, Modifier.testTag("hold.words.line"), tone = DealTone.Warn) }
    DealNote("Next I ask you to prove that it’s you.")
    DealButtons(
        DealAction(words.button, viewModel::allow, enabled = online, busy = ui.working, tag = "hold.yes"),
        quiet = DealAction("Change something", { viewModel.go(HoldStep.Card) }, busy = ui.working, tag = "hold.change"),
        why = DealWords.OFFLINE.takeIf { !online },
    )
}

/** What somebody allows or allowed, word for word: much to read, so in plain letters. */
@Composable
internal fun AllowedWords(
    text: String,
    modifier: Modifier = Modifier,
) = CareCard(modifier) {
    Text(text, fontSize = 16.sp, lineHeight = 24.sp, color = PantopusColors.appText, modifier = Modifier.padding(16.dp))
}
