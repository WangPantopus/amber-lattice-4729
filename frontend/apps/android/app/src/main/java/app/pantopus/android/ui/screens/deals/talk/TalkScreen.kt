@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.talk

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.TalkControlDto
import app.pantopus.android.data.api.models.deals.TalkDto
import app.pantopus.android.data.api.models.deals.TalkStepDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.compare.BidPerson
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors

/** Where a discussion leads. */
class TalkRoutes(
    val onBack: () -> Unit,
    /** The task's own page, in place of this one. */
    val onTask: () -> Unit,
    /** A poster's: Compare bids. */
    val onCompare: () -> Unit,
    /** A bid's own page, where the booking begins. */
    val onOpenLink: (String) -> Unit,
    val onProfile: (handle: String) -> Unit,
    val onDeal: (dealId: String) -> Unit,
    val onPayouts: () -> Unit,
)

/**
 * One discussion, as one of its two people reads it (19, 20): who, where it stands, what was offered before, the offer on the
 * table whole, what it comes to for them, then the buttons. The buttons come after all of it and are never pinned over it: a
 * yes is never to a price alone. Nothing is booked here.
 */
@Composable
fun TalkScreen(
    routes: TalkRoutes,
    viewModel: TalkViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    // The question a button asks first, and the page it was asked on: it never carries over to a newer one.
    var asksKind by rememberSaveable { mutableStateOf<String?>(null) }
    var asksOn by rememberSaveable { mutableIntStateOf(0) }
    val scroll = rememberScrollState()
    val talk = ui.talk
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    DisposableEffect(Unit) {
        viewModel.follow()
        onDispose { viewModel.unfollow() }
    }
    LaunchedEffect(ui.leave) { if (ui.leave) routes.onTask() }
    LaunchedEffect(ui.notice, ui.steps) { if (ui.notice != null || ui.steps > 0) scroll.animateScrollTo(0) }
    val press: (TalkControlDto) -> Unit = { control ->
        when {
            control.kind == TalkViewModel.BOOK -> control.link?.let(routes.onOpenLink)
            control.confirm != null -> {
                asksKind = control.kind
                asksOn = talk?.revision ?: 0
            }
            else -> viewModel.press(control)
        }
    }
    Box(modifier = Modifier.fillMaxSize()) {
        CarePage(
            title = talk?.title.orEmpty(),
            onBack = routes.onBack,
            modifier = Modifier.testTag("talk.page"),
            pull = rememberCarePull(ui.loading && ui.busy == null, viewModel::load),
            scroll = scroll,
        ) {
            when {
                talk != null -> TalkBody(talk, ui, online, routes, press)
                ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
                else -> CareRowsPlaceholder(rows = 4)
            }
        }
        val toast by viewModel.toast.collectAsStateWithLifecycle()
        val controller = remember { ToastController() }
        LaunchedEffect(toast) {
            toast?.let {
                controller.show(it)
                viewModel.toastShown()
            }
        }
        ToastHost(controller = controller, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp))
    }
    val asked = talk?.takeIf { it.revision == asksOn }?.controls?.firstOrNull { it.kind == asksKind }
    asked?.confirm?.let { words ->
        CareQuestion(
            words,
            onYes = {
                asksKind = null
                viewModel.press(asked)
            },
            onNo = { asksKind = null },
            destructive = asked.style == "destructive",
        )
    }
    TalkWriterSheets(viewModel.writer, online, onPayouts = routes.onPayouts)
}

@Composable
private fun TalkBody(
    talk: TalkDto,
    ui: TalkUi,
    online: Boolean,
    routes: TalkRoutes,
    press: (TalkControlDto) -> Unit,
) {
    DealGroup {
        // A helper reads who posted it, not a rating of theirs.
        val person = if (talk.isHelper) talk.with.copy(ratingLine = "Posted this task") else talk.with
        BidPerson(person, onClick = talk.with.handle?.let { handle -> { routes.onProfile(handle) } }, large = true)
        Column(
            modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.testTag("talk.status"),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            DealLabel(talk.status.label.lowercase().replaceFirstChar { it.uppercase() })
            Text(
                talk.status.line,
                fontSize = 16.sp,
                lineHeight = 22.sp,
                color = PantopusColors.appText,
                modifier = Modifier.padding(horizontal = 2.dp),
            )
        }
        ui.clock?.let { DealNote(DealWords.atTheTask(it), Modifier.testTag("talk.clock")) }
        ui.notice?.let { words ->
            DealCard(words, null, Modifier.testTag("talk.notice"), tone = DealTone.Warn, live = true) {
                if (ui.payouts) DealNoteAction(null, "Set up how you get paid", routes.onPayouts)
            }
        }
    }
    TalkSteps(talk)
    talk.money?.let { TalkMoney(it) }
    TalkNotes(talk, ui, routes)
    TalkButtons(talk, ui, online, press)
    if (!talk.isLive) {
        CareButton(
            if (talk.isHelper) "See the task" else "Compare bids",
            if (talk.isHelper) routes.onTask else routes.onCompare,
            Modifier.fillMaxWidth().testTag("talk.back"),
            kind = CareButtonKind.Outlined,
        )
    }
}

/** Two earlier steps show as they are; three or more fold into one row, which opens in its place. */
private const val FOLD_FROM = 3

@Composable
private fun TalkSteps(talk: TalkDto) {
    var all by rememberSaveable { mutableStateOf(false) }
    val table = talk.table
    val at = table?.revision ?: Int.MAX_VALUE
    val why = { step: TalkStepDto -> talk.agent?.why.orEmpty().filter { it.revision == step.revision }.map { it.line } }
    val earlier = talk.steps.filter { it.revision < at }
    DealGroup {
        if (earlier.size >= FOLD_FROM) {
            DealCard(
                if (all) "Hide the earlier steps" else "${earlier.size} earlier steps",
                null,
                Modifier.testTag("talk.earlier"),
                tone = DealTone.Plain,
                onClick = { all = !all },
            )
        }
        if (earlier.size < FOLD_FROM || all) earlier.forEach { StepCard(it, why(it)) }
        table?.offer?.let { offer ->
            OfferCard(
                table.by,
                offer,
                Modifier.testTag("talk.table"),
                automatic = table.automatic,
                whenLine = table.whenLine,
                title = table.title.takeIf { table.kind == TalkStepDto.ANSWER },
                why = why(table),
            )
        }
        talk.steps.filter { it.revision > at }
            // The question that waits stands below, large.
            .filterNot { it.kind == TalkStepDto.QUESTION && talk.question != null }
            .forEach { StepCard(it, why(it)) }
        talk.question?.let { question ->
            DealCard(question.line, "Your answer completes the offer.", Modifier.testTag("talk.question"), tone = DealTone.Info)
        }
    }
}

/** What stands under the offer in small: their own instructions' word, how many offers are left, and that nothing is booked. */
@Composable
private fun TalkNotes(
    talk: TalkDto,
    ui: TalkUi,
    routes: TalkRoutes,
) = DealGroup {
    val agent = talk.agent
    val loose = agent?.why.orEmpty().filter { reason -> talk.steps.none { it.revision == reason.revision } }
    if (talk.money == null && (agent?.line != null || loose.isNotEmpty())) DealLabel(DealWords.ONLY_YOU)
    loose.forEach { DealNote(it.line) }
    agent?.line?.let { line ->
        if (ui.dealsOn) {
            DealNoteAction(line, "Your instructions", { routes.onDeal(agent.dealId) }, Modifier.testTag("talk.agent"))
        } else {
            DealNote(line, Modifier.testTag("talk.agent"))
        }
    }
    talk.turns.line?.let { DealNote(it, Modifier.testTag("talk.turns")) }
    talk.note?.let { DealNote(it, Modifier.testTag("talk.note")) }
}

private val WIDE = setOf(TalkViewModel.EDIT, TalkViewModel.ASK)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TalkButtons(
    talk: TalkDto,
    ui: TalkUi,
    online: Boolean,
    press: (TalkControlDto) -> Unit,
) {
    // Without the whole offer in sight there is nothing to say yes to: only the way out is left.
    val known = talk.controls.filter { it.kind in TalkViewModel.KNOWN && (it.kind == TalkViewModel.PASS || talk.table != null) }
    if (known.isEmpty()) return
    val main = known.firstOrNull { it.style == "filled" }
    val rest = known.filterNot { it == main }
    val free = ui.busy == null && !ui.held
    val can = { control: TalkControlDto -> control.enabled && free && (online || control.kind == TalkViewModel.BOOK) }
    DealGroup(Modifier.testTag("talk.controls")) {
        if (!online) DealCard(DealWords.OFFLINE, null, Modifier.testTag("talk.offline"), tone = DealTone.Warn, live = true)
        main?.let { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("talk.control.${control.kind}"),
                kind = CareButtonKind.Filled,
                enabled = can(control),
                busy = ui.busy == control.kind,
            )
            control.why?.takeIf { !control.enabled }?.let { WhyNot(it) }
        }
        rest.filter { it.kind in WIDE }.forEach { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("talk.control.${control.kind}"),
                kind = CareButtonKind.Outlined,
                enabled = can(control),
            )
        }
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally),
        ) {
            rest.filterNot { it.kind in WIDE }.forEach { control -> SmallButton(control, can(control)) { press(control) } }
        }
    }
}

@Composable
private fun WhyNot(line: String) =
    Text(
        line,
        fontSize = 15.sp,
        lineHeight = 21.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.warning,
        modifier = Modifier.padding(horizontal = 2.dp).testTag("talk.whyNot"),
    )

/** "I'll do this one by hand", and in red "Pass". */
@Composable
private fun SmallButton(
    control: TalkControlDto,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val tag = Modifier.testTag("talk.control.${control.kind}")
    if (control.style != "destructive") {
        CareTextAction(control.label, onClick, tag, enabled = enabled)
    } else {
        Box(
            modifier = tag.clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 8.dp, vertical = 14.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                control.label,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (enabled) PantopusColors.error else PantopusColors.appTextMuted,
            )
        }
    }
}
