package app.pantopus.android.ui.screens.gigs.again

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.gigs.BookAgainPageDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion

private const val ROWS = 5

/**
 * "Book Sam again": one new visit, asked of a helper a person already had. Only that helper sees it, and nothing is booked
 * before they say yes.
 */
@Composable
internal fun BookAgainScreen(
    viewModel: BookAgainViewModel,
    onBack: () -> Unit,
    /** The request it became, or the one that waited already. */
    onSent: (String) -> Unit,
    onPost: (PublicTaskStart) -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asksToLeave by rememberSaveable { mutableStateOf(false) }
    var asksToPost by rememberSaveable { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.openRequest) { ui.openRequest?.let(onSent) }

    val page = ui.page
    val canFill = page?.canAsk == true && !ui.gone
    val leave = { if (canFill && ui.touched) asksToLeave = true else onBack() }
    BackHandler(enabled = canFill && ui.touched, onBack = leave)

    CarePage(
        title = page?.helper?.let { "Book ${it.name} again" } ?: "Book again",
        onBack = leave,
        modifier = Modifier.testTag("bookAgain"),
        footer =
            when {
                page == null || ui.gone || ui.openRequest != null -> null
                page.canAsk -> ({ Send(ui, online, viewModel::send) })
                page.requestId == null -> ({ Refused(page, onPost, onBack) })
                else -> null
            },
    ) { Body(ui, viewModel) { if (ui.hasPriceOrNote) asksToPost = true else onPost(ui.publicTask) } }
    if (ui.choosesCard) ChoosesCard(ui, online, viewModel)
    if (asksToPost) {
        AsksToPost(
            ui.name,
            onYes = {
                asksToPost = false
                onPost(ui.publicTask)
            },
            onNo = { asksToPost = false },
        )
    }
    if (asksToLeave) {
        CareQuestion(
            AICareConfirmDto("Leave without sending?", "What you wrote here is not kept.", "Leave", "Keep writing"),
            onYes = {
                asksToLeave = false
                onBack()
            },
            onNo = { asksToLeave = false },
            destructive = true,
        )
    }
}

@Composable
private fun ChoosesCard(
    ui: BookAgainUi,
    online: Boolean,
    viewModel: BookAgainViewModel,
) {
    val ask =
        VisitCardAsk(
            why = ui.expiredCard?.let { "${it.name} has expired" },
            refusal = ui.refusal,
            chosen = ui.card?.id,
            known = ui.page?.paid?.cards.orEmpty(),
        )
    VisitCardSheet(ask, online, onUse = viewModel::choose, onClose = { viewModel.chooseCard(false) })
}

@Composable
private fun AsksToPost(
    name: String,
    onYes: () -> Unit,
    onNo: () -> Unit,
) = CareQuestion(
    AICareConfirmDto(
        "Post a new task instead?",
        "Your title, description and time go along. The price and your note to $name don’t.",
        "Go on",
        "Stay here",
    ),
    onYes = onYes,
    onNo = onNo,
)

/** The list can't be changed here: a new task starts without it, and with the rest of what was written. */
@Composable
private fun GoesAlong(onPostNew: () -> Unit) {
    DealNote("This list goes along as it was last time. If it doesn’t fit, post a new task instead.")
    DealNoteAction(null, "Post a new task", onPostNew, Modifier.testTag("bookAgain.postNew"))
}

@Composable
private fun Body(
    ui: BookAgainUi,
    viewModel: BookAgainViewModel,
    onPostNew: () -> Unit,
) {
    val page = ui.page
    when {
        ui.gone -> DealNote(VisitWords.GONE, Modifier.testTag("bookAgain.gone"))
        page == null && ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
        page == null || ui.openRequest != null -> CareRowsPlaceholder(ROWS)
        page.canAsk -> Form(ui, page, viewModel, onPostNew)
        else -> {
            page.helper?.let { VisitPersonRow(it, VisitWords.earlier(page.source)) }
            // No reason is given, and none is guessed.
            DealCard(
                "You can’t send ${ui.name} a request right now",
                "Your past job and receipt haven’t changed. You can post this as a new task, or try again later.",
                Modifier.testTag("bookAgain.refused"),
                tone = DealTone.Warn,
            )
        }
    }
}

@Composable
private fun Form(
    ui: BookAgainUi,
    page: BookAgainPageDto,
    viewModel: BookAgainViewModel,
    onPostNew: () -> Unit,
) {
    val change = viewModel::change
    val chooseCard = { viewModel.chooseCard(true) }
    page.helper?.let { VisitPersonRow(it, VisitWords.earlier(page.source)) }
    BookAgainMoneyFirst(ui, chooseCard)
    DealLabel("The work")
    PantopusTextField(
        label = "What needs doing",
        value = ui.title,
        onValueChange = { text -> change { it.copy(title = text) } },
        modifier = Modifier.fillMaxWidth(),
        fieldTestTag = "bookAgain.title",
        enabled = !ui.sending,
        cursorAtEnd = true,
        namesTheField = true,
    )
    PantopusTextField(
        label = "Describe the work",
        value = ui.words,
        onValueChange = { text -> change { it.copy(words = text) } },
        modifier = Modifier.fillMaxWidth(),
        fieldTestTag = "bookAgain.words",
        enabled = !ui.sending,
        minLines = 2,
        cursorAtEnd = true,
        namesTheField = true,
    )
    VisitItems(page.startFrom.items) { GoesAlong { if (!ui.sending) onPostNew() } }
    VisitIncludes(page.startFrom.includes.orEmpty())
    VisitAnswers(page.startFrom.answers)
    val limits =
        VisitLimits(visitZone(page.timeZone), ui.furthestDays(), page.rules.shortestMinutes, page.rules.longestMinutes)
    VisitTimeFields(ui.start, ui.minutes, limits, "bookAgain") { start, minutes ->
        change { it.copy(start = start, minutes = minutes) }
    }
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                if (!ui.canHavePrice) add { DealRow("Price", VisitWords.price(0.0), Modifier.testTag("bookAgain.price")) }
                add { DealRow("Where", VisitWords.SAME_PLACE, Modifier.testTag("bookAgain.where")) }
            },
    )
    if (ui.canHavePrice) BookAgainPrice(ui, viewModel::setPrice, chooseCard)
    VisitNoteField(
        "A note to ${ui.name}",
        ui.note,
        { text -> change { it.copy(note = text) } },
        "bookAgain.note",
        "Anything that is different this time",
    )
    if (page.leftOut.isNotEmpty()) {
        DealCard(
            "Not taken along from last time",
            page.leftOut.joinToString(", ", postfix = ".") { it.label },
            Modifier.testTag("bookAgain.leftOut"),
        )
    }
    if (!ui.choosesCard) ui.refusal?.let { DealSaid(it, Modifier.testTag("bookAgain.refusal")) }
    DealNote("${ui.name} has up to ${page.rules.answerHours} hours to answer. Nothing is booked until ${ui.name} says yes.")
    DealNote("Only ${ui.name} sees this request.")
}

@Composable
private fun Send(
    ui: BookAgainUi,
    online: Boolean,
    onSend: () -> Unit,
) {
    val missing = ui.missing()
    DealFooter(
        DealAction("Send to ${ui.name}", onSend, enabled = missing == null && online, busy = ui.sending, tag = "bookAgain.send"),
        why = if (online) missing else DealWords.OFFLINE,
    )
}

@Composable
private fun Refused(
    page: BookAgainPageDto,
    onPost: (PublicTaskStart) -> Unit,
    onBack: () -> Unit,
) = DealFooter(
    DealAction("Post it as a new task", {
        val from = page.startFrom
        onPost(PublicTaskStart(from.title, from.description, from.category, from.includes, from.minutes))
    }, tag = "bookAgain.post"),
    quiet = DealAction("Back", onBack, tag = "bookAgain.back"),
)
