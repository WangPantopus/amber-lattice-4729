package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayActionDto
import app.pantopus.android.data.api.models.crewday.CrewDayTermsDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.ABOUT_THIS_DAY
import app.pantopus.android.ui.screens.crewday.AskPantopus
import app.pantopus.android.ui.screens.crewday.CrewDayAskLine
import app.pantopus.android.ui.screens.crewday.CrewDayAskSurface
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayCredit
import app.pantopus.android.ui.screens.crewday.CrewDayCrewLine
import app.pantopus.android.ui.screens.crewday.CrewDayDamageNoted
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayPackageCard
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPair
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayPriceTrouble
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayProgress
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayThread
import app.pantopus.android.ui.screens.crewday.CrewDayTimeline
import app.pantopus.android.ui.screens.crewday.CrewDayWhenClosed
import app.pantopus.android.ui.screens.crewday.STACK_TEXT
import app.pantopus.android.ui.screens.crewday.addCrewDayToCalendar
import app.pantopus.android.ui.screens.crewday.crewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.crewDayTyping
import app.pantopus.android.ui.screens.crewday.invite.AskCrew
import app.pantopus.android.ui.screens.crewday.invite.BothWays
import app.pantopus.android.ui.screens.crewday.invite.ByItself
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.shareCrewDay
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Where a visit leads. */
data class CrewDayVisitActions(
    val onBack: () -> Unit,
    /** The receipt: the invoice screen the app has. */
    val onOpenInvoice: (invoiceId: String) -> Unit,
    val onOpenBusiness: (businessId: String) -> Unit,
    /** Null: no way to the crew's chat from here. */
    val onAskCrew: AskCrew? = null,
    /** Ask Pantopus; null: no way there from here. */
    val onAskPantopus: AskPantopus? = null,
    val onEditProfile: (() -> Unit)? = null,
)

/** The steps that open a sheet; the others are done with the tap. */

/** [NoDate]: none of the offered dates work, which cancels the visit. */
enum class CrewDayVisitSheet { Reserve, Card, Details, Access, Dates, NoDate, Report, Appeal, HomeSave, Leave, AskPhoto, AskDate }

/** Whether the visit still has what this sheet is about. */
private fun CrewDayVisitSheet.fits(
    visit: CrewDayVisitDto,
    /**
     * The terms of another card that are being read: they stay open until the server refuses them, and then the page says why. Only an
     * older server, which knows no yes, still opens the sheet without them.
     */
    card: CrewDayCardRead?,
    /** A tap whose end nobody knows. */
    open: Boolean,
): Boolean =
    when (this) {
        CrewDayVisitSheet.Reserve -> visit.canReserve()
        CrewDayVisitSheet.Card -> !visit.bankWaiting && (card != null || (visit.yes == null && visit.actions.any { it.key == "fix_card" }))
        // While nobody knows whether a date was taken, the page says so, and not a sheet over it.
        CrewDayVisitSheet.Dates -> visit.proposal != null && !open
        CrewDayVisitSheet.NoDate -> visit.proposal != null
        CrewDayVisitSheet.AskPhoto -> visit.photoAsk() != null
        CrewDayVisitSheet.AskDate -> visit.canAskDate != null
        // Canceled by now, here or elsewhere: nothing is left to ask.
        CrewDayVisitSheet.Leave -> visit.actions.any { it.key == "leave" }
        else -> true
    }

private const val ASKING_MS = 5_000L

@OptIn(ExperimentalFoundationApi::class)
@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
fun CrewDayVisitScreen(
    actions: CrewDayVisitActions,
    /** Opened with the price just checked: the reservation is reviewed at once. */
    review: Boolean,
    viewModel: CrewDayVisitViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var sheet by rememberSaveable { mutableStateOf<CrewDayVisitSheet?>(null) }
    var reviewed by rememberSaveable { mutableStateOf(!review) }
    val payNote by viewModel.payNote.collectAsStateWithLifecycle()
    val bankAnswered by viewModel.bankAnswered.collectAsStateWithLifecycle()
    val approved by viewModel.approved.collectAsStateWithLifecycle()
    val finishing = approved?.takeIf { payNote == null && state.loaded?.run { waitsOn(it) && sumToFinish(it) != null } == true }
    val unknown = payNote != null || finishing?.let { state.loaded?.finishesAlone(it) } == true
    val refusedPrice by viewModel.priceTrouble.collectAsStateWithLifecycle()
    val trouble = state.loaded?.troubleNow(refusedPrice)
    val visit = state.loaded?.householdPage(unknown)?.without(trouble)
    val card by viewModel.cardTerms.read.collectAsStateWithLifecycle()
    val statusOnly by viewModel.cardTerms.statusOnly.collectAsStateWithLifecycle()
    val homeSave by viewModel.homeSave.collectAsStateWithLifecycle()
    val strictCard = payNote?.strictCard == true
    val cardStatus = statusOnly || (strictCard && payNote?.known == false)

    fun open(next: CrewDayVisitSheet?) {
        viewModel.clearProblem()
        if (next == CrewDayVisitSheet.Details) viewModel.beginDetails()
        if (next == CrewDayVisitSheet.Report) viewModel.reportPhotos.clear()
        if (next == CrewDayVisitSheet.Reserve || next == CrewDayVisitSheet.Card) viewModel.forgetCard()
        if (next == CrewDayVisitSheet.Card) viewModel.cardTerms.begin(visit)
        if (sheet == CrewDayVisitSheet.Card || sheet == CrewDayVisitSheet.Reserve) viewModel.leaveCard()
        sheet = next
    }
    // What a sheet asks can go away under it (the last spot went, so there is no quote): it closes, and the page says why.
    val showing =
        sheet?.takeUnless { it == CrewDayVisitSheet.Card && cardStatus }
            // Not theirs to save any more: the sheet goes with the names in it, and doesn't come up again by itself.
            ?.takeUnless { it == CrewDayVisitSheet.HomeSave && homeSave?.canSave != true }
            ?.takeIf { visit != null && it.fits(visit, card.takeUnless { unknown }, open = payNote?.known == false) }
    LaunchedEffect(sheet, showing, visit == null) {
        if (visit != null && showing == null) sheet = null
    }
    CrewDayRefreshing {
        viewModel.refresh(quiet = viewModel.state.value.loaded != null)
        viewModel.openLateBankPage()
    }
    // A card is being asked while the crew waits on the street: every few seconds count.
    if (visit?.walkUp?.state == "asking") CrewDayRefreshing(ASKING_MS) { viewModel.refresh() }
    CrewDayWhenClosed(state) { sheet = null }
    CrewDayCardHost(viewModel)
    CrewDayDebitHost(viewModel.debit)
    val otherDays = remember { BringIntoViewRequester() }
    val toOtherDays = rememberCoroutineScope()
    // Booked after all, here or elsewhere: what went wrong with the card before it says nothing any more.
    LaunchedEffect(visit?.agreement != null) { if (visit?.agreement != null) viewModel.clearProblem() }
    LaunchedEffect(visit?.id) {
        if (visit != null && !reviewed) {
            reviewed = true
            if (visit.canReserve()) open(CrewDayVisitSheet.Reserve)
        }
    }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            done.notice?.let(toast::success)
            // A first price from "Check my price" goes straight to the reservation.
            val priced = done.key == CrewDayVisitViewModel.DETAILS && viewModel.state.value.loaded?.quote != null
            if (priced) viewModel.forgetCard()
            // A read found out that it arrived: whatever else is open by now stays.
            val theirs = !done.late || (done.key == CrewDayVisitViewModel.APPEAL && sheet == CrewDayVisitSheet.Appeal)
            if (theirs) sheet = CrewDayVisitSheet.Reserve.takeIf { priced }
        }
    }
    CrewDayPage(
        title = visit?.pageTitle() ?: "Your visit",
        onBack = actions.onBack,
        state = state,
        onRetry = viewModel::load,
        tag = "crewDay.visit",
        toast = toast,
    ) { whole ->
        val read = whole.without(trouble)
        // Beside what the bank approved, paying and another card have their buttons there, and nowhere else on the page.
        val silent = unknown || finishing != null
        val asked = remember(payNote, approved) { viewModel.lastAsked() }
        val page = read.pageWhile(silent, asked)
        // Only while the report is open: closed elsewhere, it says nothing of how the visit is paid now.
        val settling = read.problem?.isOpen == true && read.numbers(CrewDayPayTap.Settle)
        val passed = settling && finishing == null && bankAnswered != null && bankAnswered == payNote?.tryId
        val answers = read.answers(silent, asked, passed)
        // Where the server offers no such tap, its own words say how the visit stands, also that the bank is being asked.
        val doubt = !read.bankWaiting && (payNote?.known == false || finishing?.seen == false) && read.offersPaying
        val thread = remember { BringIntoViewRequester() }
        val scope = rememberCoroutineScope()
        val onStep: (String) -> Unit = { key ->
            when (key) {
                "check_price", "edit_details" -> open(CrewDayVisitSheet.Details)
                "reserve" -> open(CrewDayVisitSheet.Reserve)
                "fix_card" -> open(CrewDayVisitSheet.Card)
                "access" -> open(CrewDayVisitSheet.Access)
                "pick_date" -> open(CrewDayVisitSheet.Dates)
                "report" ->
                    if (page.status == "done") {
                        viewModel.pauseAndReport { open(CrewDayVisitSheet.Report) }
                    } else {
                        open(CrewDayVisitSheet.Report)
                    }
                "add_to_report" -> open(CrewDayVisitSheet.Report)
                "leave" -> open(CrewDayVisitSheet.Leave)
                "cancel_dates" -> open(CrewDayVisitSheet.NoDate)
                "gate_ready" -> viewModel.gateReady()
                "price_again" -> viewModel.priceAgain()
                "looks_good" -> viewModel.looksGood(page.payBeside("looks_good"))
                "approve_extra" -> viewModel.answerExtra(approve = true)
                "decline_extra" -> viewModel.answerExtra(approve = false)
                "receipt" -> page.receipt?.let { actions.onOpenInvoice(it.invoiceId) }
                "ask_another_day" -> scope.launch { thread.bringIntoView() }
            }
        }
        val stage = page.stage()
        val foot = page.footSteps()
        // While somebody writes, paying is at the end of the page and not over it: no tap meant for "Send" lands there.
        var unsent by rememberSaveable { mutableStateOf(false) }
        val writes = crewDayTyping() || unsent
        // What is paid, with which card, is read whole: it can name two sums and two cards, and at a large text size the bar has no room for that.
        val wordy = page.payBeside("looks_good") != null && LocalDensity.current.fontScale >= STACK_TEXT
        // A message goes, and the page moves with it: a second tap meant for "Send" does nothing there, until a moment after.
        val sending = viewModel.writing.collectAsStateWithLifecycle().value.sending
        var held by remember { mutableStateOf(false) }
        LaunchedEffect(sending) {
            if (!sending && held) delay(HELD_MS)
            held = sending
        }
        val footContent: @Composable ColumnScope.() -> Unit = {
            CrewDayProblem(problem.takeIf { showing == null })
            if (foot.any { it.key == "looks_good" }) PayWords(page.payBeside("looks_good"))
            foot.forEach { StepButton(it, busy, demoted = false, onStep) }
            if (page.status == "done" && foot.any { it.key == "report" }) {
                CrewDayQuiet("Once you report a problem, $CARD_RESTS", Modifier.fillMaxWidth(), TextAlign.Center)
            }
        }
        Column(modifier = Modifier.fillMaxSize()) {
            CrewDayColumn(modifier = Modifier.weight(1f), stands = "${page.state.key}$doubt") {
                if (cardStatus && !doubt) CrewDayQuiet(CARD_STATUS_TEXT)
                if (doubt) {
                    val checking by viewModel.checking.collectAsStateWithLifecycle()
                    val checked by viewModel.payChecked.collectAsStateWithLifecycle()
                    PayUnknown(checked, payNote, checking, viewModel::checkAgain, strictCard, passed)
                }
                finishing?.takeIf { it.seen }?.let { approved ->
                    ApprovedByBank(read, approved, busy, viewModel::finishApproved) { open(CrewDayVisitSheet.Card) }
                }
                val crew: @Composable () -> Unit = {
                    page.day.crew?.let { crew ->
                        CrewDayCard { CrewDayCrewLine(crew, onOpen = { actions.onOpenBusiness(crew.businessUserId) }) }
                    }
                }
                val report: @Composable () -> Unit = { Report(page, busy, viewModel, answers) { open(CrewDayVisitSheet.Appeal) } }
                val said = problem.takeIf { showing == null && foot.isEmpty() }
                if (!unknown && finishing == null) CrewDayDebitPanel(page, viewModel.debit, busy == null)
                when (stage) {
                    CrewDayVisitStage.Finished -> {
                        FinishedWork(page, said, busy, onStep, viewModel::pay, report, doubt)
                        Conversation(page, viewModel, thread) { unsent = it }
                        crew()
                        if ((writes || wordy) && foot.isNotEmpty()) {
                            Column(
                                modifier = Modifier.testTag("crewDay.foot.inPage").deaf(sending || held),
                                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                                content = footContent,
                            )
                        }
                    }
                    CrewDayVisitStage.Receipt -> {
                        val firstPaid by viewModel.firstPaid.collectAsStateWithLifecycle()
                        Receipt(page, firstPaid, said, busy, onStep, actions.onOpenInvoice, { Later(page, busy, viewModel) }, report)
                        HomeSaveRow(viewModel, actions.onEditProfile) { open(CrewDayVisitSheet.HomeSave) }
                        Conversation(page, viewModel, thread)
                        crew()
                    }
                    CrewDayVisitStage.Before -> {
                        VisitHead(page)
                        if (trouble != null) {
                            val mayFix = page.actions.any { it.key == "edit_details" || it.key == "check_price" }
                            PriceTrouble(trouble, mayFix) { way ->
                                when (way) {
                                    CrewDayPriceTrouble.Way.Message -> scope.launch { thread.bringIntoView() }
                                    CrewDayPriceTrouble.Way.FixAddress -> open(CrewDayVisitSheet.Details)
                                    CrewDayPriceTrouble.Way.TryAgain -> viewModel.totalAgain()
                                    CrewDayPriceTrouble.Way.SeeTotal -> open(CrewDayVisitSheet.Reserve)
                                }
                            }
                        }
                        page.stop?.holdText?.let { CrewDayQuiet(it) }
                        CrewDayDamageNoted(page.existingDamage)
                        Share(page)
                        Asks(page, busy, viewModel, { open(CrewDayVisitSheet.AskPhoto) }) {
                            if (page.cardTerms != null) {
                                open(CrewDayVisitSheet.Card)
                            } else {
                                viewModel.useCard(null, "Use this card")
                            }
                        }
                        report()
                        if (page.quote != null) CrewDayPaused(page.paidRoutes)
                        ExtraWork(page, onOver = { scope.launch { viewModel.refresh() } })
                        CrewDayProblem(said)
                        val otherCard by viewModel.extraCard.collectAsStateWithLifecycle()
                        if (otherCard && page.extra != null && !unknown) {
                            CrewDayButton(
                                "Use another card for the extra",
                                viewModel::useCardForExtra,
                                Modifier.testTag("crewDay.extra.card.other"),
                                busy = busy == CrewDayVisitViewModel.CARD,
                            )
                        }
                        Steps(page, page.stepsFirst(), busy, onStep)
                        // Right under the crew's own dates where the day is off; else far down the page.
                        if (page.visit.off) OtherDays(page, busy, viewModel, Modifier.bringIntoViewRequester(otherDays))
                        CrewDayTimeline("Step by step", page.steps)
                        // A question is a conversation first: its answer is right under the buttons.
                        val talksFirst = page.status == "question"
                        if (talksFirst) Conversation(page, viewModel, thread)
                        // Done, and settled for nothing: the photos and words stay readable.
                        Work(page, "The finished work")
                        PriceCard(page)
                        CrewDayPackageCard(page.pack)
                        CrewDayCredit(page.credit)
                        BothWays(page.quote?.compare)
                        ByItself(page.byItself, page.day.crew?.name.orEmpty(), actions.onAskCrew)
                        Included(page)
                        PricePhotos(page, viewModel)
                        if (page.canShareAddress) {
                            CrewDayChoice(
                                page.addressShared,
                                { viewModel.shareAddress(!page.addressShared) },
                                "Let the crew see my address to work out the price",
                                detail = "It ends once you book or close the request.",
                                multiple = true,
                                enabled = busy == null,
                                modifier = Modifier.testTag("crewDay.shareAddress"),
                            )
                        }
                        crew()
                        // One that was called off has nothing more to come.
                        if (page.status != "cancelled") {
                            CrewDayAskLine(CrewDayAskSurface.Day, page.day.id, ABOUT_THIS_DAY, WHAT_NEXT, actions.onAskPantopus)
                        }
                        if (!talksFirst) Conversation(page, viewModel, thread)
                        Extras(page, toast)
                        if (!page.visit.off) OtherDays(page, busy, viewModel)
                        if (page.canAskDate != null) {
                            CrewDayButton(
                                "Ask for another day",
                                { open(CrewDayVisitSheet.AskDate) },
                                Modifier.testTag("crewDay.askDate"),
                                CrewDayButtonStyle.Quiet,
                                enabled = busy == null,
                            )
                        }
                        Steps(page, page.stepsLast(), busy, onStep)
                    }
                }
            }
            if (foot.isNotEmpty()) {
                CrewDayBottomBar(away = unsent || wordy, content = footContent)
            }
        }
    }
    if (visit != null) {
        CrewDayVisitSheets(
            showing,
            visit,
            viewModel,
            onNoDate = { open(CrewDayVisitSheet.NoDate) },
            onOtherDays = {
                open(null)
                toOtherDays.launch { otherDays.bringIntoView() }
            },
            onClose = { open(null) },
        )
    }
}

@Composable
private fun VisitHead(visit: CrewDayVisitDto) {
    val day = visit.day
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayQuiet(listOf(day.streetLabel, day.city).filter(String::isNotBlank).joinToString(", "))
        CrewDayHeading(day.title, style = PantopusTextStyle.h2)
        if (visit.visit.off) {
            Text(
                visit.visit.text,
                style = PantopusTextStyle.small.copy(textDecoration = TextDecoration.LineThrough),
                color = PantopusColors.appTextSecondary,
            )
        } else {
            CrewDayIconLine(PantopusIcon.CalendarDays, visit.visit.text)
        }
    }
    visit.today?.let { return TodayState(visit, it) }
    // A home that reserved can still help the day go ahead; the count only where the crew shows it.
    val count = day.card?.progress
    CrewDayStateCard(
        visit.state.tone,
        visit.state.title,
        visit.state.body,
        deadline = visit.state.deadlineLine,
        content =
            count?.let {
                {
                    Text(
                        day.card?.title.orEmpty(),
                        style = smallBold,
                        color = PantopusColors.appText,
                        modifier = Modifier.padding(bottom = Spacing.s2),
                    )
                    CrewDayProgress(it)
                }
            },
    )
}

/** While a reserved home waits for enough others, sharing the invitation is the useful thing to do. */
@Composable
private fun Share(visit: CrewDayVisitDto) {
    if (visit.day.card == null || !visit.day.canShare) return
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayButton(
            "Share with a neighbor",
            { context.shareCrewDay(visit.day) },
            Modifier.testTag("crewDay.share"),
            icon = PantopusIcon.Share,
        )
        CrewDayQuiet("Only the public invitation is shared.", Modifier.fillMaxWidth(), TextAlign.Center)
    }
}

/** What can be done now, in the server's order; a step this build doesn't know is left out. */
private fun CrewDayVisitDto.known(): List<CrewDayActionDto> =
    actions.filter {
        it.key in KNOWN && (it.key != "receipt" || receipt?.path != null) && (it.key != "fix_card" || takesCard)
    }.let(::stepsToday)

/** Leaving a visit that is booked, and a word that something is wrong before the work, stand last on the page. */
private fun CrewDayVisitDto.stepsLast(): List<CrewDayActionDto> =
    if (agreement == null) emptyList() else known().filter { it.key == "leave" || (it.key == "report" && it.style == "quiet") }

private fun CrewDayVisitDto.stepsFirst(): List<CrewDayActionDto> = known() - stepsLast().toSet()

/** Paying for finished work and saying something is wrong stay at the page's foot, together. */
private fun CrewDayVisitDto.footSteps(): List<CrewDayActionDto> =
    if (stage() != CrewDayVisitStage.Finished) emptyList() else known().filter { it.key in FOOT }.map(::besidePay)

/** Where the page itself has the button to pay, the server's "Review and pay" is only the way to another card. */
private fun CrewDayVisitDto.besidePay(step: CrewDayActionDto): CrewDayActionDto =
    if (step.key == "fix_card" && payBeside(CrewDayVisitViewModel.PAY) != null) {
        step.copy(label = "Use another card", style = "secondary")
    } else {
        step
    }

/** Takes no tap while [held]; what is in it looks the same. */
private fun Modifier.deaf(held: Boolean): Modifier =
    if (!held) {
        this
    } else {
        pointerInput(Unit) {
            awaitPointerEventScope {
                while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
            }
        }
    }

private const val HELD_MS = 1_000L
private const val WHAT_NEXT = "What happens next with my visit?"
private val FOOT = setOf("looks_good", "fix_card", "report")

/** The steps a finished visit keeps on its page rather than at its foot. */
internal fun CrewDayVisitDto.pageSteps(): List<CrewDayActionDto> = known().filterNot { step -> footSteps().any { it.key == step.key } }

@Composable
internal fun Steps(
    visit: CrewDayVisitDto,
    steps: List<CrewDayActionDto>,
    busy: String?,
    onStep: (String) -> Unit,
) {
    if (steps.isEmpty()) return
    // Sharing is the one main button while the day is still forming.
    val sharing = visit.day.card != null && visit.day.canShare
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        steps.forEach { step ->
            StepButton(step, busy, demoted = sharing, onStep)
            if (step.key == "approve_extra") visit.extra?.holdText?.let { CrewDayQuiet(it) }
        }
    }
}

@Composable
private fun StepButton(
    step: CrewDayActionDto,
    busy: String?,
    demoted: Boolean,
    onStep: (String) -> Unit,
) {
    val style = crewDayButtonStyle(step.style)
    CrewDayButton(
        step.label,
        { onStep(step.key) },
        Modifier.testTag("crewDay.step.${step.key}"),
        style = if (demoted && style == CrewDayButtonStyle.Primary && step.key != "fix_card") CrewDayButtonStyle.Secondary else style,
        busy = busy == step.key,
        enabled = busy == null || busy == step.key,
    )
}

private val KNOWN =
    setOf(
        "check_price", "edit_details", "reserve", "fix_card", "access", "pick_date", "report", "add_to_report", "leave",
        "cancel_dates", "gate_ready", "looks_good", "approve_extra", "decline_extra", "receipt", "ask_another_day",
        "price_again",
    )

private fun priceTitle(visit: CrewDayVisitDto): String =
    when {
        visit.agreement == null -> "Your price"
        visit.status == "cancelled" && visit.work != null -> "What you first agreed"
        else -> "Your agreement"
    }

/** What it costs and for what: the price to reserve, then the agreement as it stands. */
@Composable
private fun PriceCard(visit: CrewDayVisitDto) {
    val agreement = visit.agreement
    val terms = visit.quote ?: agreement ?: return
    CrewDayCard(title = priceTitle(visit), modifier = Modifier.testTag("crewDay.price")) {
        ExactTotal(visit)
        CrewDayRows(visitRows(visit) + priceRows(terms) + cardRows(agreement), lined = true)
        TaxInside(terms)
        terms.scope?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
    }
}

internal fun visitAddress(visit: CrewDayVisitDto): String? =
    visit.address?.let { listOfNotNull(it.line, it.city).filter(String::isNotBlank).joinToString(", ") }

internal fun visitRows(visit: CrewDayVisitDto): List<CrewDayRowText> =
    listOfNotNull(
        visitAddress(visit)?.let {
            CrewDayRowText("Your home", it)
        },
    )

internal fun cardRows(terms: CrewDayTermsDto?): List<CrewDayRowText> =
    listOfNotNull(terms?.cardText?.let { CrewDayRowText(it.replaceFirstChar(Char::uppercase), terms.cardStatus.orEmpty()) })

@Composable
private fun Included(visit: CrewDayVisitDto) {
    val day = visit.day
    CrewDayCard(title = "What's included") {
        CrewDayChecks(day.included)
        if (day.excluded.isNotEmpty()) CrewDayNamed("Extra", day.excluded.sentences())
        // Nothing is left to get ready once the work is done.
        day.prepNote?.takeIf { it.isNotBlank() && visit.work == null }?.let { CrewDayNamed("Before the visit", it) }
    }
}

@Composable
private fun PricePhotos(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
) {
    val request = visit.request?.takeIf { visit.status == "price_pending" || visit.status == "waitlisted" } ?: return
    // With the tax on top every price is listed: only the tax is missing, and no photo helps with that.
    if (visit.day.priceOptions.any { it.taxAdded }) return
    val sending by viewModel.pricePhotos.photos.collectAsStateWithLifecycle()
    CrewDayCard(title = "Photos for your price") {
        CrewDayQuiet("Optional. They help the crew price your home. Only the crew and Pantopus see them.")
        CrewDayPhotos(request.photos, "Your photo", onRemove = viewModel::removePricePhoto)
        CrewDayPhotoPicker(sending, viewModel.pricePhotos, stored = request.photos.size)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Conversation(
    visit: CrewDayVisitDto,
    viewModel: CrewDayVisitViewModel,
    place: BringIntoViewRequester,
    onUnsent: (Boolean) -> Unit = {},
) {
    val writing by viewModel.writing.collectAsStateWithLifecycle()
    val crew = visit.day.crew?.name ?: "the crew"
    CrewDayCard(title = "Messages with $crew", modifier = Modifier.bringIntoViewRequester(place)) {
        CrewDayThread(
            visit.thread,
            crew,
            crewSide = false,
            writing,
            onSend = viewModel::send.takeIf { visit.canMessage },
            onUnsent = onUnsent,
        )
        if (visit.actions.any { it.key == "access" }) {
            CrewDayQuiet("Keep gate codes out of messages. Add them as access instructions.")
        }
    }
}

@Composable
private fun Extras(
    visit: CrewDayVisitDto,
    toast: ToastController,
) {
    val context = LocalContext.current
    val calendar: (@Composable (Modifier) -> Unit)? =
        visit.calendar?.let {
            { modifier ->
                CrewDayButton(
                    "Calendar",
                    { if (!context.addCrewDayToCalendar(visit)) toast.error("No calendar app is set up on this phone.") },
                    modifier.testTag("crewDay.calendar"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.CalendarPlus,
                )
            }
        }
    val share: (@Composable (Modifier) -> Unit)? =
        if (!visit.day.canShare || visit.day.card != null) {
            null
        } else {
            { modifier ->
                CrewDayButton(
                    "Share",
                    { context.shareCrewDay(visit.day) },
                    modifier.testTag("crewDay.share"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.Share,
                )
            }
        }
    if (calendar == null && share == null) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (calendar != null && share != null) CrewDayPair(calendar, share) else (calendar ?: share)?.invoke(Modifier)
        if (share != null) CrewDayQuiet("Sharing shows the public offer, never your visit.", Modifier.fillMaxWidth(), TextAlign.Center)
    }
}
