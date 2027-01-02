package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import kotlinx.coroutines.delay

private const val ROWS = 5
private const val BANK_ASKED_MS = 5000L

/** Where a request leads. */
internal class VisitWays(
    val onBack: () -> Unit,
    val onTask: (String) -> Unit,
    val onAskAgain: (String) -> Unit,
    val onPost: (PublicTaskStart) -> Unit,
)

/**
 * A private request for one more visit, at every step, for the two people it is between: the poster's "Your request" and the
 * helper's "Request from Pat". Nothing here ever becomes a public task by itself.
 */
@Composable
internal fun VisitRequestScreen(
    viewModel: VisitRequestViewModel,
    ways: VisitWays,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var takesBack by rememberSaveable { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    val request = ui.request
    ReadsWhileHolding(request?.state == "holding") { if (!viewModel.ui.value.loading) viewModel.load() }

    CarePage(
        title = request?.pageTitle ?: "Request",
        onBack = ways.onBack,
        modifier = Modifier.testTag("visitRequest"),
        pull = rememberCarePull(ui.loading, viewModel::load),
        footer = request?.let { { Buttons(ui, it, online, viewModel, ways) { takesBack = true } } },
    ) {
        when {
            ui.gone -> DealNote(VisitWords.GONE, Modifier.testTag("visitRequest.gone"))
            request != null -> {
                Visit(ui, request)
                Beside(ui, request, ways)
            }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(ROWS)
        }
    }
    if (takesBack && request != null) {
        CareQuestion(
            takeBackWords(request),
            onYes = {
                takesBack = false
                viewModel.send(VisitAnswer.TakeBack)
            },
            onNo = { takesBack = false },
            destructive = true,
        )
    }
    if (request != null) {
        when (ui.sheet) {
            VisitSheet.Decline -> VisitDeclineSheet(ui, online, viewModel)
            VisitSheet.Change -> VisitChangeSheet(ui, request, online, viewModel)
            null -> Unit
        }
    }
}

/** Both said yes, and the bank is being asked: nobody can do anything until its answer is there. */
@Composable
private fun ReadsWhileHolding(
    holding: Boolean,
    onRead: () -> Unit,
) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(holding, owner) {
        if (!holding) return@LaunchedEffect
        owner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(BANK_ASKED_MS)
                onRead()
            }
        }
    }
}

private fun takeBackWords(request: VisitRequestDto) =
    AICareConfirmDto(request.takeBackTitle, request.takeBackLine, "Take it back", "Keep it")

@Composable
private fun Visit(
    ui: VisitRequestUi,
    request: VisitRequestDto,
) {
    val standing = request.standing()
    DealCard(standing.title, standing.line, Modifier.testTag("visitRequest.standing"), tone = standing.tone, live = true)
    if (ui.stale) DealNote("We couldn’t check for news. Pull down to try again.", Modifier.testTag("visitRequest.stale"))
    request.other?.let { VisitPersonRow(it, request.source?.let(VisitWords::earlier)) }
    DealHeading(request.title)
    request.description?.takeIf { it.isNotBlank() }?.let { DealNote(it) }
    // The server's own words, and they end once it is held.
    if (request.state == "booked") {
        request.notHeld?.line?.let { DealCard(it, null, Modifier.testTag("visitRequest.notHeld"), tone = DealTone.Info) }
    }
    val changed = request.changedTime
    if (changed != null && !request.isAgreed) {
        VisitTimeRows(request.askedTime, "What was asked for")
        VisitTimeRows(changed, if (request.isHelpers) "Your suggestion" else "${request.otherName} can do", showsPlace = true)
    } else {
        VisitTimeRows(request.agreedTime, showsPlace = true)
    }
    VisitWords.fits(request.yourTime)?.let {
        val tone = if (request.yourTime == "free") DealTone.Good else DealTone.Warn
        DealCard(it, null, Modifier.testTag("visitRequest.yourTime"), tone = tone)
    }
    VisitIncludes(request.includes.orEmpty())
}

/** Words of the two, and what follows. */
@Composable
private fun Beside(
    ui: VisitRequestUi,
    request: VisitRequestDto,
    ways: VisitWays,
) {
    val name = request.otherName
    Said(request.note, if (request.isHelpers) "$name wrote" else "You wrote")
    Said(request.change?.note, if (request.isHelpers) "You wrote with your change" else "$name wrote")
    Said(request.answer?.note, if (request.isHelpers) "You wrote" else "$name wrote")
    if (ui.sheet == null) ui.refusal?.let { DealSaid(it, Modifier.testTag("visitRequest.refusal")) }
    if (!request.isHelpers && request.state == "asked") {
        DealNote(
            "Nothing is booked until $name says yes. If $name can’t, we ask you what’s next. " +
                "It never becomes a public task by itself.",
        )
    }
    if (request.isKnown && request.canAskAgain) Next(request, ways)
    val earlier = request.source
    if (request.isHelpers && request.missedByHelper && earlier != null) {
        DealCard(
            "Still free then?",
            "You can write to $name from your earlier job.",
            Modifier.testTag("visitRequest.earlier"),
            onClick = { ways.onTask(earlier.id) },
        )
    }
}

@Composable
private fun Said(
    words: String?,
    title: String,
) {
    if (!words.isNullOrBlank()) DealCard(title, words, Modifier.testTag("visitRequest.note"))
}

/** Nobody is booked, and the poster decides what follows. */
@Composable
private fun Next(
    request: VisitRequestDto,
    ways: VisitWays,
) {
    DealLabel("What next?")
    request.source?.let { source ->
        DealCard(
            "Ask ${request.otherName} for another date",
            "Still private",
            Modifier.testTag("visitRequest.askAgain"),
            onClick = { ways.onAskAgain(source.id) },
        )
    }
    DealCard(
        "Look for someone else",
        "You review a new public task first",
        Modifier.testTag("visitRequest.post"),
        onClick = {
            val start = PublicTaskStart.ahead(request.asked.start)
            ways.onPost(PublicTaskStart(request.title, request.description, request.category, request.asked.minutes, start))
        },
    )
    DealCard("Leave it for now", "Nothing is charged", Modifier.testTag("visitRequest.leave"), onClick = ways.onBack)
}

@Composable
private fun Buttons(
    ui: VisitRequestUi,
    request: VisitRequestDto,
    online: Boolean,
    viewModel: VisitRequestViewModel,
    ways: VisitWays,
    onTakeBack: () -> Unit,
) {
    val idle = ui.busy == null
    val taskId = request.taskId
    if (request.isKnown && taskId != null) {
        DealFooter(DealAction("Open the visit", { ways.onTask(taskId) }, tag = "visitRequest.open"))
    } else if (ui.can(VisitAnswer.Yes)) {
        val yes =
            DealAction(
                if (request.isHelpers) "Accept" else request.yesToChange,
                { viewModel.send(VisitAnswer.Yes) },
                enabled = idle && online,
                busy = ui.busy == VisitAnswer.Yes,
                tag = "visitRequest.yes",
            )
        val no =
            DealAction(
                if (request.isHelpers) "Can’t make it" else "No, thanks",
                { if (request.isHelpers) viewModel.open(VisitSheet.Decline) else viewModel.send(VisitAnswer.No) },
                enabled = idle,
                busy = ui.busy == VisitAnswer.No,
                tag = "visitRequest.no",
            )
        val change = DealAction("Suggest a change", { viewModel.open(VisitSheet.Change) }, enabled = idle, tag = "visitRequest.suggest")
        // The helper's change where they still have one, else the no.
        if (ui.can(VisitAnswer.Suggest)) DealFooter(yes, quiet = no, second = change) else DealFooter(yes, second = no)
    } else if (ui.can(VisitAnswer.TakeBack)) {
        val words = if (request.isHelpers) "Take it back" else "Take back this request"
        val back = DealAction(words, onTakeBack, enabled = idle, busy = ui.busy == VisitAnswer.TakeBack, tag = "visitRequest.takeBack")
        DealFooter(null, second = back, secondEnds = true)
    }
}
