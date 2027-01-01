package app.pantopus.android.ui.screens.away

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.ai.AICareRowDto
import app.pantopus.android.data.api.models.away.AwayActionDto
import app.pantopus.android.data.api.models.away.AwayPageDto
import app.pantopus.android.data.api.models.away.AwayRowDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.autopilot.WarningNote
import app.pantopus.android.ui.screens.autopilot.week.WhoToAsk
import app.pantopus.android.ui.screens.place.today.UpdatingLine
import app.pantopus.android.ui.screens.place.today.pageAgeWords
import app.pantopus.android.ui.screens.place.today.restsAfterAChange
import app.pantopus.android.ui.screens.root.opensFromAway
import app.pantopus.android.ui.screens.settings.rules.CareEmpty
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.careIcon
import app.pantopus.android.ui.screens.settings.rules.careTone
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

private const val NOT_NOW = "not_now"

/** Under the travel dates: the way to what falls in those days at home. Without [onOpen] there is no way, and nothing shows. */
@Composable
internal fun AwayDoor(
    onOpen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    if (onOpen == null) return
    CareRows(listOf(Unit), modifier) {
        CareRow(
            PantopusIcon.Home,
            CareTone.Home,
            "See what's happening at home while you're away",
            null,
            onOpen,
            Modifier.testTag("vacationHold.seeHome"),
        )
    }
}

@Composable
fun AwayScreen(
    onBack: () -> Unit,
    onOpenLink: (String) -> Unit,
    viewModel: AwayViewModel = hiltViewModel(),
) {
    // Nothing of it in the app switcher's picture either.
    SecureScreenEffect()
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(viewModel) {
        viewModel.load()
        onPauseOrDispose {}
    }
    RefreshOnStoreChange(viewModel::load)
    LaunchedEffect(ui.off) { if (ui.off) onBack() }
    LaunchedEffect(ui.said) {
        ui.said?.let { (words, bad) ->
            if (bad) toast.error(words) else toast.success(words)
            viewModel.saidShown()
        }
    }
    val page = ui.page
    CarePage(
        page?.title?.ifBlank { null } ?: "At home",
        onBack = onBack,
        subtitle =
            listOfNotNull(page?.home?.let { it.line ?: it.name }, page?.line)
                .filter { it.isNotBlank() }
                .joinToString("\n")
                .ifEmpty { null },
        pull = rememberCarePull(ui.reading, viewModel::load),
        modifier = Modifier.testTag("away.screen").restsAfterAChange(viewModel, viewModel::justChanged),
    ) {
        when {
            page != null -> {
                pageAgeWords(ui.reading, ui.fetchedAt, online)?.let { UpdatingLine(it, turning = online) }
                if (ui.failed && online) {
                    val words = "We couldn't check what's happening at home. This may be out of date."
                    WarningNote(DecisionFact(PantopusIcon.AlertCircle, words))
                }
                AwayBody(page, ui, online, viewModel, onOpenLink)
            }
            ui.failed ->
                CareEmpty(
                    PantopusIcon.CloudOff,
                    "We couldn't check what's happening at home",
                    "It may be your connection, or it may be us.",
                    "Try again",
                    viewModel::load,
                    Modifier.testTag("away.error"),
                    violet = false,
                    busy = ui.reading,
                )
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
    AwaySheet(ui, online, viewModel, onOpenLink)
    ToastHost(controller = toast)
}

@Composable
private fun ColumnScope.AwayBody(
    page: AwayPageDto,
    ui: AwayUi,
    online: Boolean,
    viewModel: AwayViewModel,
    onOpenLink: (String) -> Unit,
) {
    var asks by remember { mutableStateOf<AICareRowDto?>(null) }
    asks?.let { PauseQuestion(it, viewModel::pause, onClose = { asks = null }) }
    val ready = online && ui.busy == null
    page.turnOn?.takeIf { it.rows.isNotEmpty() }?.let { turnOn ->
        CareSectionTitle(turnOn.title)
        CareRows(turnOn.rows) { row -> RuleRow(row, ui, ready, onPause = {}, viewModel, onOpenLink) }
        CareTextAction(
            if (ui.busy == AwayViewModel.DONE) "Saving…" else "Leave them off",
            { if (ready) viewModel.leaveOff() },
            Modifier.testTag("away.leaveOff"),
            enabled = ready || ui.busy == AwayViewModel.DONE,
        )
    }
    page.problem?.let { problem ->
        WarningNote(DecisionFact(PantopusIcon.AlertCircle, listOfNotNull(problem.title, problem.line).joinToString(". ")))
    }
    if (page.state != "none") {
        AtHome(page, ui, ready, viewModel, onOpenLink)
        if (page.plans.isNotEmpty()) {
            CareSectionTitle("Your plans")
            CareRows(page.plans) { plan ->
                val open: (() -> Unit)? = plan.link?.takeIf(::opensFromAway)?.let { link -> { onOpenLink(link) } }
                CareRow(PantopusIcon.Users, CareTone.Sky, plan.title, plan.line, open, Modifier.testTag("away.plan"))
            }
        }
        if (page.goesOn.isNotEmpty()) {
            CareSectionTitle("Pantopus goes on with")
            CareRows(page.goesOn) { row -> RuleRow(row, ui, ready, onPause = { asks = row }, viewModel, onOpenLink) }
        }
    }
    if (page.others.isNotEmpty()) {
        CareRows(page.others, Modifier.testTag("away.others")) { other ->
            val open: (() -> Unit)? = other.link?.takeIf(::opensFromAway)?.let { link -> { onOpenLink(link) } }
            CareRow(PantopusIcon.Home, CareTone.Muted, other.title, other.line, open, Modifier.testTag("away.other"))
        }
    }
    page.actions.forEachIndexed { index, action ->
        val link = action.link?.takeIf(::opensFromAway) ?: return@forEachIndexed
        CareButton(
            action.label,
            { onOpenLink(link) },
            Modifier.fillMaxWidth().testTag("away.link.$index"),
            kind = if (page.state == "none" && index == 0) CareButtonKind.Filled else CareButtonKind.Outlined,
        )
    }
}

/** What falls in those days at home, who was asked, and when the letters come. */
@Composable
private fun AtHome(
    page: AwayPageDto,
    ui: AwayUi,
    ready: Boolean,
    viewModel: AwayViewModel,
    onOpenLink: (String) -> Unit,
) {
    CareSectionTitle("At home")
    if (page.rows.isNotEmpty()) {
        CareRows(page.rows) { row -> HomeRow(row, ui, ready, viewModel, onOpenLink) }
    }
    // Also beside rows: "You can't see the household's tasks, so only the bins would be here."
    page.nothingLine?.let { Quiet(it) }
    page.alone?.let { alone ->
        Quiet(alone.line)
        alone.link?.takeIf(::opensFromAway)?.let { CareTextAction(alone.label, { onOpenLink(it) }) }
    }
    page.askedLine?.takeIf { page.alone == null }?.let { Quiet(it) }
    page.mailLine?.let { Quiet(it) }
}

@Composable
private fun PauseQuestion(
    row: AICareRowDto,
    onPause: (ruleId: String) -> Unit,
    onClose: () -> Unit,
) {
    val control = row.controls.firstOrNull { it.kind == "pause" }
    CareQuestion(
        control?.confirm ?: AICareConfirmDto(
            "Pause “${row.title}”?",
            "It stays paused until you turn it on again. We'll remind you when you're back.",
            "Pause",
            "Not now",
        ),
        onYes = {
            onClose()
            control?.id?.let(onPause)
        },
        onNo = onClose,
    )
}

@Composable
private fun Quiet(words: String) =
    Text(
        words,
        fontSize = 15.sp,
        lineHeight = 21.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
    )

/** One thing that falls in those days: its day, who has it, and what can be done about it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HomeRow(
    row: AwayRowDto,
    ui: AwayUi,
    ready: Boolean,
    viewModel: AwayViewModel,
    onOpenLink: (String) -> Unit,
) {
    val buttons = row.actions.filter { it.isKnown() }
    val under: (@Composable () -> Unit)? =
        if (buttons.isEmpty()) {
            null
        } else {
            {
                FlowRow(
                    modifier = Modifier.padding(top = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    buttons.forEach { action ->
                        val busy = ui.busy == AwayViewModel.key(row, action)
                        val opens = action.kind == AwayViewModel.OPEN && action.note == null
                        CareButton(
                            if (busy) "Saving…" else action.label,
                            {
                                when {
                                    opens -> action.link?.let(onOpenLink)
                                    action.kind in SHEETS -> viewModel.open(row, action)
                                    else -> viewModel.press(row, action)
                                }
                            },
                            Modifier.testTag("away.action.${action.kind}"),
                            kind = if (action.style == "filled") CareButtonKind.Outlined else CareButtonKind.Quiet,
                            enabled = ready || opens || busy,
                            busy = busy,
                            // Two rows can have the same button: this says which one it is.
                            saidAs = "${action.label}: ${row.title}, ${row.day}",
                        )
                    }
                }
            }
        }
    CareRow(
        if (row.ticked) PantopusIcon.Check else row.icon(),
        // Green is a promise: only for a yes, or for what is done. Whether Sam does what is on Sam's list, nobody knows.
        when {
            row.ticked -> CareTone.Home
            row.state == "open" -> CareTone.Amber
            else -> CareTone.Muted
        },
        row.title,
        listOfNotNull(row.day, row.who, row.askLine).filter { it.isNotBlank() }.joinToString("\n"),
        null,
        Modifier.testTag("away.row.${row.state}"),
        trailing = under,
        trailingBelow = true,
    )
}

private val SHEETS = setOf(AwayViewModel.ASK, AwayViewModel.GIVE, AwayViewModel.OPEN)

private fun AwayActionDto.isKnown(): Boolean =
    when (kind) {
        AwayViewModel.ASK -> people.isNotEmpty()
        AwayViewModel.GIVE -> people.isNotEmpty() && homeId != null && taskId != null
        AwayViewModel.HIDE, AwayViewModel.SHOW -> true
        AwayViewModel.TAKE_BACK -> messageId != null
        AwayViewModel.OPEN -> link?.let(::opensFromAway) == true
        else -> false
    }

/** Something Pantopus goes on doing: "Pause", "Turn on", or its own page. */
@Composable
@Suppress("LongParameterList")
private fun RuleRow(
    row: AICareRowDto,
    ui: AwayUi,
    ready: Boolean,
    onPause: () -> Unit,
    viewModel: AwayViewModel,
    onOpenLink: (String) -> Unit,
) {
    val pauses = row.controls.firstOrNull { it.kind == "pause" && it.id != null }.takeIf { row.state == "on" }
    val turnsOn = row.controls.firstOrNull { it.kind == "turn_on" && it.id != null }
    val link = row.controls.firstOrNull { it.kind == "open" }?.link?.takeIf(::opensFromAway)
    val control = pauses ?: turnsOn
    val busy = control != null && (ui.busy == "pause:${control.id}" || ui.busy == "on:${control.id}")
    val button: (@Composable () -> Unit)? =
        control?.let {
            {
                CareTextAction(
                    if (busy) "Saving…" else it.label.ifBlank { if (pauses != null) "Pause" else "Turn on" },
                    { if (pauses != null) onPause() else it.id?.let(viewModel::turnOn) },
                    Modifier.testTag("away.rule.${it.kind}"),
                    enabled = ready || busy,
                    saidAs = "${it.label}: ${row.title}",
                )
            }
        }
    val open: (() -> Unit)? = link?.takeIf { control == null }?.let { { onOpenLink(it) } }
    CareRow(careIcon(row.kind), careTone(row.kind), row.title, row.line, open, Modifier.testTag("away.rule"), trailing = button)
}

@Composable
private fun AwaySheet(
    ui: AwayUi,
    online: Boolean,
    viewModel: AwayViewModel,
    onOpenLink: (String) -> Unit,
) {
    val row = ui.row ?: return
    val action = ui.action ?: return
    val person = ui.person
    if (action.kind != AwayViewModel.OPEN && person == null) return
    val several = action.people.size > 1
    DecisionSheet(
        if (person == null) opensUi(row, action) else asksUi(ui, row, action, online),
        onButton = { button ->
            when (button.key) {
                NOT_NOW -> viewModel.close()
                AwayViewModel.CHECK -> viewModel.checkAgain()
                AwayViewModel.SEND -> viewModel.send()
                AwayViewModel.OPEN -> {
                    viewModel.close()
                    action.link?.let(onOpenLink)
                }
            }
        },
        onClose = viewModel::close,
        picture =
            if (several) {
                {
                    WhoToAsk(
                        if (action.kind == AwayViewModel.ASK) "Who to ask" else "Who to give it to",
                        action.people.map { it.userId to it.name },
                        person?.userId,
                        enabled = ui.busy == null && !ui.unsure,
                        onChoose = viewModel::choose,
                    )
                }
            } else {
                null
            },
    )
}

private fun AwayRowDto.icon(): PantopusIcon = if (kind == "bins") PantopusIcon.Trash2 else PantopusIcon.ListChecks

/** A task that comes back: what to know before it opens. */
private fun opensUi(
    row: AwayRowDto,
    action: AwayActionDto,
) = DecisionUi(
    row.icon(),
    CareTone.Home,
    action.label,
    "${row.title} · ${row.day}",
    facts = listOfNotNull(action.note?.let { DecisionFact(PantopusIcon.Info, it) }),
    primary = DecisionButton(action.label, AwayViewModel.OPEN),
    quiet = listOf(DecisionButton("Not now", NOT_NOW)),
)

private fun asksUi(
    ui: AwayUi,
    row: AwayRowDto,
    action: AwayActionDto,
    online: Boolean,
): DecisionUi {
    val person = ui.person
    val name = person?.name.orEmpty()
    // The server's label names the first of them.
    val first = action.people.firstOrNull()?.name.orEmpty()
    val label = if (first.isBlank() || first == name) action.label else action.label.replace(first, name)
    val sending = ui.busy == AwayViewModel.SEND
    val says = person?.says
    return DecisionUi(
        row.icon(),
        CareTone.Home,
        "$label?",
        "${row.title} · ${row.day}",
        message = says,
        messageFrom = "$name gets:".takeIf { action.kind == AwayViewModel.GIVE },
        facts =
            listOfNotNull(
                person?.line?.let { DecisionFact(PantopusIcon.Users, it) },
                // Giving a task, the server's own line ends with it.
                DecisionFact(PantopusIcon.EyeOff, "$name isn't told that you're away")
                    .takeUnless { person?.line.orEmpty().contains("isn't told that you're away") },
            ),
        warning =
            when {
                !online -> DecisionFact(PantopusIcon.WifiOff, "You're offline. No one is asked.")
                ui.unsure -> DecisionFact(PantopusIcon.AlertCircle, "We don't know yet if that reached $name.")
                ui.problem != null -> DecisionFact(PantopusIcon.AlertCircle, ui.problem)
                says == null ->
                    DecisionFact(
                        PantopusIcon.AlertCircle,
                        "We can't show the exact words just now, so nothing can be sent. Try again in a while.",
                    )
                else -> null
            },
        primary =
            if (ui.unsure) {
                val checking = ui.busy == AwayViewModel.CHECK
                DecisionButton(if (checking) "Checking…" else "Check again", AwayViewModel.CHECK, busy = checking, enabled = online)
            } else {
                DecisionButton(if (sending) "Sending…" else label, AwayViewModel.SEND, busy = sending, enabled = online && says != null)
            },
        quiet = listOf(DecisionButton("Not now", NOT_NOW, enabled = ui.busy == null)),
        ifNothing = "If you do nothing, no one is told.".takeIf { !ui.unsure && !sending },
    )
}
