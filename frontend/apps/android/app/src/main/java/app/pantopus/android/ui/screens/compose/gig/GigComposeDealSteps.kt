@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.compose.gig

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealLevelThenDto
import app.pantopus.android.data.api.models.deals.SuggestionActionDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.businesses.localrequests.BusinessesMayAnswer
import app.pantopus.android.ui.screens.deals.AT_THE_SAME_PRICE
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.POSTER_HANDLES
import app.pantopus.android.ui.screens.deals.POSTER_LEVELS
import app.pantopus.android.ui.screens.deals.bid.rangeWords
import app.pantopus.android.ui.screens.deals.handle.DealPriority
import app.pantopus.android.ui.screens.deals.handle.HandleItSheet
import app.pantopus.android.ui.screens.deals.handle.HandleItTerms
import app.pantopus.android.ui.screens.deals.handle.HandleItUi
import app.pantopus.android.ui.screens.deals.handle.MustRow
import app.pantopus.android.ui.screens.deals.handle.NegotiateTerms
import app.pantopus.android.ui.screens.deals.handle.TimeOfDayLearning
import app.pantopus.android.ui.screens.deals.handle.aboutTask
import app.pantopus.android.ui.screens.deals.handle.dayWords
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.deals.handle.mustWords
import app.pantopus.android.ui.screens.deals.handle.tradeable
import app.pantopus.android.ui.screens.deals.handle.untilForNewTask
import app.pantopus.android.ui.screens.deals.handle.untilWords
import app.pantopus.android.ui.screens.deals.learning.LocalPreferenceLink
import app.pantopus.android.ui.screens.deals.learning.SuggestionHere
import app.pantopus.android.ui.screens.deals.learning.answeredWords
import app.pantopus.android.ui.screens.deals.learning.learningIsOn
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.shared.wizard.blocks.HeadlineBlock
import app.pantopus.android.ui.screens.shared.wizard.blocks.SubcopyBlock
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.delay
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

/*
 * What the deal agent adds to the composer (docs/product/deal-agent/design-revision-2.html, 01A and 01B; drawings 11 to 13):
 * a step for what the job includes, the one sheet from the price step, and a review that keeps apart what everyone sees and
 * what only the poster sees. All of it is there only while `gig_scope` is on.
 */

/** "What must the job include?" (11) */
@Composable
internal fun IncludesStep(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) {
    val ui = state.includes ?: return
    HeadlineBlock("What must the job include?")
    SubcopyBlock(ui.lead)
    val picks = state.form.includes.orEmpty()
    IncludesFields(ui, picks, vm::setIncludes, onRetry = { vm.loadIncludes(again = true) })
    if (learningIsOn()) IncludesSuggestion(ui, picks, vm)
}

/** What may be remembered about the rows of this kind of work (67B). "Just this time" ticks the row here and keeps nothing. */
@Composable
private fun IncludesSuggestion(
    ui: IncludesUi,
    picks: Includes,
    vm: GigComposeViewModel,
) {
    var answered by remember { mutableStateOf<String?>(null) }
    val again = { vm.loadIncludes(again = true) }
    SuggestionHere(
        ui.suggestion,
        answered,
        onAnswered = { suggestion, answer ->
            answered = answeredWords(answer)
            val row = ui.offers?.firstOrNull { it.key == suggestion.id.substringAfterLast(':') && it.key !in picks }
            if (answer == SuggestionActionDto.ONCE && row != null && picks.size < ui.most) vm.setIncludes(picks.toggled(row))
            again()
        },
        onStale = again,
    )
}

private fun String?.zoned(): ZonedDateTime? = gigInstant(this)?.atZone(ZoneId.systemDefault())

/** "Sat · 9 AM–noon", "Sat · 9 AM", "Flexible". */
internal fun whenWords(form: GigComposeFormState): String {
    if (form.way == GigEngagementMode.InstantAccept) return "As soon as someone accepts"
    val from = form.scheduledStartISO.zoned().takeIf { form.scheduleType == GigComposeScheduleType.OneTime }
    val to = form.deadlineISO.zoned()
    return when {
        from == null -> form.scheduleType?.label ?: "Any day"
        to != null && to.isAfter(from) && to.toLocalDate() == from.toLocalDate() -> "${dayWords(from)} · ${rangeWords(from, to)}"
        else -> "${dayWords(from)} · ${hourWords(from)}"
    }
}

/** True on a task with a day and a start: "Done by" sets its end, so a deadline of another day is all that is left to change. */
private fun GigComposeFormState.endsOnItsDay(): Boolean {
    val from = scheduledStartISO.zoned().takeIf { scheduleType == GigComposeScheduleType.OneTime } ?: return false
    return deadlineISO.zoned()?.let { it.toLocalDate() == from.toLocalDate() } ?: true
}

/** "Until", under the start: with it helpers can choose their own time inside the window. */
@Composable
internal fun WindowEndRow(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) {
    val start = state.form.scheduledStartISO.zoned() ?: return
    val end = state.form.deadlineISO.zoned()
    var picking by rememberSaveable { mutableStateOf(false) }
    var tooEarly by rememberSaveable { mutableStateOf(false) }
    DealGroup {
        DealRowsCard(
            rows =
                listOf(
                    {
                        DealRow(
                            "Done by",
                            end?.let(::hourWords) ?: "Any time",
                            Modifier.testTag("composeGig_windowEnd"),
                            onClick = { picking = true },
                            does = "Choose",
                        )
                    },
                ),
        )
        if (end != null) CareTextAction("Any time is fine", { vm.setWindowEnd(null) }, Modifier.testTag("composeGig_windowEnd.clear"))
        if (tooEarly) DealProblem("It has to be after the start, ${hourWords(start)}.")
        DealNote(
            if (end != null) {
                "Helpers choose their own time in between."
            } else {
                "Give an end too, and helpers choose their own time in between."
            },
        )
    }
    if (picking) {
        TimeOnlyPickerDialog(
            initial = end?.toLocalTime() ?: start.toLocalTime().let { if (it.hour < 21) it.plusHours(3) else LocalTime.of(23, 30) },
            onSelect = {
                picking = false
                tooEarly = !it.isAfter(start.toLocalTime())
                if (!tooEarly) vm.setWindowEnd(it)
            },
            onDismiss = { picking = false },
        )
    }
}

/** The task and when it is, over the price (01A). */
@Composable
internal fun PriceStepTask(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) = DealGroup {
    DealHeading(state.form.title.trim().ifEmpty { "Price" }, Modifier.testTag("gigCompose.price.title"))
    DealRowsCard(
        rows =
            listOf(
                {
                    DealRow(
                        "When",
                        whenWords(state.form),
                        Modifier.testTag("gigCompose.price.when"),
                        onClick = { vm.jumpToStep(GigComposeStep.FillGaps) },
                        does = "Change it",
                    )
                },
            ),
    )
}

/** The levels as the server lists them for this task; before it has answered, the two that every task with bids has. */
private val GigComposeUiState.levels: List<DealLevelDto>
    get() =
        when {
            !canNegotiate || form.way == GigEngagementMode.InstantAccept -> emptyList()
            else -> reading.understood?.levels.orEmpty().ifEmpty { if (takesBids) POSTER_LEVELS else emptyList() }
        }

private fun GigComposeUiState.levelOf(terms: HandleItTerms): DealLevelDto =
    (levels + POSTER_LEVELS + POSTER_HANDLES).first { it.id == if (counts(terms)) terms.negotiate.level else DealLevelDto.ASSIST }

/** Until when, as it was chosen or agreed to; before that, what the server would take. */
private fun GigComposeUiState.until(terms: HandleItTerms): String =
    terms.until ?: agreedUntil.takeUnless { form.hasDay } ?: form.untilShown()

private fun GigComposeFormState.untilShown(): String =
    untilForNewTask(
        scheduledStartISO.takeIf {
            scheduleType == GigComposeScheduleType.OneTime
        },
        deadlineISO,
    )

/** "Let Pantopus handle it", under the ways to set the price; once it has instructions, what they are. */
@Composable
internal fun HandleItEntry(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) {
    val terms = state.form.handleIt
    val line =
        if (terms == null) {
            DealWords.HANDLE_IT_LINE
        } else {
            listOfNotNull(
                state.levelOf(terms).title,
                terms.limit.takeIf { it.isNotEmpty() }?.let { "limit $$it" },
                untilWords(state.until(terms))?.let { "until $it" },
            ).joinToString(" · ")
        }
    DealCard(DealWords.HANDLE_IT, line, Modifier.testTag("gigCompose.handleIt"), tone = DealTone.Info, onClick = vm::openHandleIt)
}

@Composable
internal fun ComposerHandleItSheet(
    terms: HandleItTerms,
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) = HandleItSheet(
    ui =
        HandleItUi(
            terms = terms,
            asked = state.askedOfHelpers(),
            untilShown = state.form.untilShown(),
            about =
                aboutTask(
                    state.form.title,
                    state.form.scheduledStartISO.zoned(),
                    state.form.deadlineISO.zoned().takeIf {
                        state.form.scheduledStartISO != null
                    },
                ),
            posted = false,
            offers = state.form.way.asksPrice,
            levels = state.levels,
            reading = state.reading,
            tries = state.handleItTries,
            said = state.said,
            prefers = learningIsOn(),
        ),
    onTerms = vm::changeHandleIt,
    onUse = vm::useHandleIt,
    onManual = vm::keepManual,
    onClose = vm::closeHandleIt,
    onAgain = vm::readInstructionsAgain,
    learning =
        if (learningIsOn()) {
            {
                TimeOfDayLearning(
                    state.reading.read,
                    rememberPreferenceTrip(LocalPreferenceLink.current, vm::readInstructionsAgain),
                    onTime = { vm.changeHandleIt(terms.copy(preferTime = it, preferSaid = true)) },
                    onAgain = vm::readInstructionsAgain,
                )
            }
        } else {
            null
        },
)

/** "Review task" (13): the task as everyone will see it, then what only the poster sees. */
@Composable
internal fun ReviewTaskStep(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) {
    val form = state.form
    var showsIncluded by rememberSaveable { mutableStateOf(false) }
    var showsDetails by rememberSaveable { mutableStateOf(false) }
    HeadlineBlock("Review task")
    DealGroup(Modifier.testTag("gigReview.public")) {
        DealLabel("Everyone sees this")
        val place = if (form.locationMode == GigComposeLocationMode.Virtual) "online" else "your area"
        DealCard(
            form.title.trim(),
            listOfNotNull(whenWords(form), form.length?.shortWords, place).joinToString(" · "),
            Modifier.testTag("gigReview.task"),
        ) {
            form.description.trim().takeIf { it.isNotEmpty() && it != form.title.trim() }?.let {
                Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText)
            }
        }
        val included = state.includes?.labels(form.includes).orEmpty()
        DealRowsCard(
            rows =
                listOfNotNull(
                    {
                        DealRow(
                            "Kind of work",
                            form.category?.label ?: "Other",
                            Modifier.testTag("gigPicker.row.category"),
                            onClick = { vm.presentPicker(GigPickerSheet.Category) },
                            does = "Choose another",
                        )
                    },
                    { DealRow("Price", priceWords(form), Modifier.testTag("gigReview.price")) },
                    {
                        DealRow(
                            "Included",
                            when (included.size) {
                                0 -> "Nothing in particular"
                                1 -> "1 thing"
                                else -> "${included.size} things"
                            },
                            Modifier.testTag("gigReview.included"),
                            onClick = if (included.isEmpty()) null else ({ showsIncluded = !showsIncluded }),
                            does = if (showsIncluded) "Hide them" else "Show them",
                        )
                    },
                    form.photoIds.size.takeIf { it > 0 }?.let { count -> { DealRow("Photos", photosSummary(count)) } },
                    {
                        DealRow(
                            "Other details",
                            form.otherDetails(),
                            Modifier.testTag("gigReview.details"),
                            onClick = { showsDetails = !showsDetails },
                            does = if (showsDetails) "Hide them" else "Add or change them",
                        )
                    },
                ),
        )
        if (showsIncluded) included.forEach { DealNote("• $it") }
        // For everyone too, so they open here, not under what only the poster sees.
        if (showsDetails) GigComposeOptionsBlock(form = form, vm = vm, withCategory = false, withDeadline = !form.endsOnItsDay())
    }
    OnlyYouSeeThis(state, vm)
}

/** What was added beyond the needed: "Urgent · 2 tags", or that there is nothing. */
private fun GigComposeFormState.otherDetails(): String {
    val added =
        listOfNotNull(
            cancellationPolicy?.label,
            "Urgent".takeIf { isUrgent },
            tags.size.takeIf { it > 0 }?.let { if (it == 1) "1 tag" else "$it tags" },
        )
    return added.joinToString(" · ").ifEmpty { "None yet" }
}

/** "Get bids", or the price and who gets it. */
private fun priceWords(form: GigComposeFormState): String {
    val way = form.way.labelFor(form.category?.backendLabel)
    return if (form.way.asksPrice) "${form.priceValue?.let(::gigMoney) ?: "—"} · $way" else way
}

@Composable
private fun OnlyYouSeeThis(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
) = DealGroup(Modifier.testTag("gigReview.private")) {
    val form = state.form
    val terms = form.handleIt.takeIf { state.offersHandleIt && form.way != GigEngagementMode.InstantAccept }
    DealLabel("Only you see this")
    if (terms != null) {
        val way = state.levelOf(terms)
        DealCard(
            way.title,
            if (state.counts(terms)) way.line else DealWords.assistLine(form.way.asksPrice),
            Modifier.testTag("gigReview.assist"),
            tone = DealTone.Info,
            onClick = vm::openHandleIt,
        )
    }
    val asked = state.askedOfHelpers()
    val rows: List<Pair<String, String>?> =
        if (terms == null) {
            emptyList()
        } else {
            listOf(
                "Max total, with fees" to if (terms.limit.isEmpty()) "None" else "$${terms.limit}",
                ("Must include" to mustWords(asked, terms.must)).takeIf { asked.isNotEmpty() },
                "Compare until" to untilWords(state.until(terms)).orEmpty(),
                ("What matters most" to terms.priority.label).takeIf { terms.priority != DealPriority.BestValue },
                state.goesFirst?.let { AT_THE_SAME_PRICE to it },
            ) + if (state.takesBids && state.counts(terms) && terms.negotiate.talks) negotiateLines(terms, asked) else emptyList()
        }
    val address = ("Address" to locationSummary(form)).takeIf { form.locationMode != GigComposeLocationMode.Virtual }
    val shown = (rows + address).filterNotNull()
    if (shown.isNotEmpty()) DealRowsCard(rows = shown.map { (label, value) -> { DealRow(label, value) } })
    if (form.way == GigEngagementMode.InstantAccept) {
        form.holdCard?.let {
            DealRowsCard(rows = listOf({ DealRow("Held when someone accepts", "${form.priceValue?.let(::gigMoney)} on ${it.label}") }))
        }
    }
    val until = if (form.way == GigEngagementMode.InstantAccept) "someone accepts" else "you pick one"
    BusinessesMayAnswer()
    DealNote("Nothing is posted until you tap Post task. Helpers see your area, never your address, until $until.")
}

/** What Pantopus may offer and ask, on "Review task". */
private fun negotiateLines(
    terms: HandleItTerms,
    asked: List<MustRow>,
): List<Pair<String, String>?> {
    val negotiate = terms.negotiate
    val more = asked.tradeable(terms.must)
    return listOf(
        "First offer" to if (negotiate.aim.typed.isEmpty()) "None" else "$${negotiate.aim.typed}",
        "Last offer" to if (negotiate.last.isEmpty()) "None" else "$${negotiate.last}",
        ("Worth more to me" to negotiate.moreWords(more)).takeIf { (_, said) -> said != "None" },
        ("I can provide" to negotiate.provideWords(asked)).takeIf { negotiate.provide.isNotEmpty() },
        "I may ask about" to negotiate.questionWords(),
    )
}

/** After the post: whether the instructions are saved too. The task itself is up either way. */
@Composable
internal fun PostedInstructionsNote(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
    onPermission: (dealId: String, gigId: String) -> Unit,
) {
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.checkPostedInstructions() }
    when (state.instructions) {
        PostedInstructions.None -> Unit
        PostedInstructions.Saving -> DealCard("Saving your instructions…", null, Modifier.testTag("gigCompose.instructions.saving"))
        PostedInstructions.Saved -> {
            val chosen = state.form.handleIt?.takeIf(state::counts)?.negotiate
            DealCard(
                whatStarts(state.form.way.asksPrice, chosen),
                "${if (chosen?.handles == true) "You’ll pay to book." else "You’ll pick and pay."} See or change it in Taken care of.",
                Modifier.fillMaxWidth().testTag("gigCompose.instructions.saved"),
                tone = DealTone.Good,
                live = true,
            )
            NextPermission(state, vm, onPermission)
        }
        PostedInstructions.Changed ->
            DealCard(
                "Your task is posted. Your instructions aren’t on yet.",
                "What I may do has changed. Read it once more to turn them on.",
                Modifier.fillMaxWidth().testTag("gigCompose.instructions.changed"),
                tone = DealTone.Warn,
                live = true,
            ) { CareTextAction("Read them again", vm::readPostedInstructions, Modifier.testTag("gigCompose.instructions.read")) }
        PostedInstructions.Failed ->
            DealCard(
                "Your task is posted. I couldn’t save your instructions.",
                state.instructionsWhy,
                Modifier.fillMaxWidth().testTag("gigCompose.instructions.failed"),
                tone = DealTone.Warn,
                live = true,
            ) { CareTextAction(DealWords.TRY_AGAIN, vm::saveInstructions, Modifier.testTag("gigCompose.instructions.again")) }
    }
}

/** Booking by itself is allowed on a page of its own. It is offered once the post can't be undone any more. */
@Composable
private fun NextPermission(
    state: GigComposeUiState,
    vm: GigComposeViewModel,
    onPermission: (dealId: String, gigId: String) -> Unit,
) {
    val chosen = state.form.handleIt?.takeIf(state::counts)?.negotiate?.level
    val next = state.levels.firstOrNull { it.id == chosen }?.then?.takeIf { it.kind == DealLevelThenDto.HOLD_PERMISSION }
    val gigId = state.createdGigId
    val dealId = vm.postedDeal
    if (next == null || gigId == null || dealId == null) return
    val ends = state.postResult?.undoDeadlineEpochMs ?: 0L
    var isFinal by remember(gigId) { mutableStateOf(System.currentTimeMillis() >= ends) }
    LaunchedEffect(gigId, ends) {
        delay((ends - System.currentTimeMillis()).coerceAtLeast(0))
        isFinal = true
    }
    if (!isFinal) return
    DealGroup {
        DealNote(next.line, Modifier.testTag("gigCompose.permission.line"))
        CareButton(
            BOOKING_PERMISSION,
            { onPermission(dealId, gigId) },
            Modifier.fillMaxWidth().testTag("gigCompose.permission"),
        )
    }
}

/** What the page it opens is called. */
private const val BOOKING_PERMISSION = "Booking permission"

/** What Pantopus does from now on, by the level that counts. */
private fun whatStarts(
    setPrice: Boolean,
    chosen: NegotiateTerms?,
): String {
    val compares = if (setPrice) "I’ll compare the people who say yes" else "I’ll compare the bids"
    return when {
        chosen?.handles == true -> "$compares and reserve one helper for you."
        chosen != null -> "$compares and negotiate for you."
        else -> if (setPrice) "$compares." else "$compares for you."
    }
}
