@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.data.api.models.deals.HouseholdDto
import app.pantopus.android.data.api.models.deals.SuggestionActionDto
import app.pantopus.android.data.api.models.listings.ListingCategory
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.compose.listing.ComesIntoView
import app.pantopus.android.ui.screens.deals.AT_THE_SAME_PRICE
import app.pantopus.android.ui.screens.deals.AdjustRow
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.ChoiceRow
import app.pantopus.android.ui.screens.deals.DayAndHourRow
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.DollarsRow
import app.pantopus.android.ui.screens.deals.FirstOfferRow
import app.pantopus.android.ui.screens.deals.LevelChoices
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.deals.WhatYouGet
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.deals.from
import app.pantopus.android.ui.screens.deals.handle.untilWords
import app.pantopus.android.ui.screens.deals.learning.RepeatFields
import app.pantopus.android.ui.screens.deals.learning.RepeatRole
import app.pantopus.android.ui.screens.deals.learning.SuggestionHere
import app.pantopus.android.ui.screens.deals.learning.UsedHere
import app.pantopus.android.ui.screens.deals.learning.answeredWords
import app.pantopus.android.ui.screens.deals.learning.learningIsOn
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip
import app.pantopus.android.ui.screens.deals.rememberAsksFirst
import app.pantopus.android.ui.screens.deals.way
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** The ways from "Find it for me". */
class FindItemRoutes(
    val onBack: () -> Unit,
    val onDeal: (dealId: String) -> Unit,
    val onAddHome: () -> Unit,
    val onTakenCareOf: () -> Unit,
    /** One remembered preference. */
    val onPreference: (memoryId: String) -> Unit,
    /** A search somebody at home shared. */
    val onHomeSearch: (id: String) -> Unit = {},
    /** The search's page, and over it what "Handle everything" has to be allowed. */
    val onHold: (dealId: String) -> Unit = onDeal,
)

private const val MOST_WORDS = 100

@Composable
fun FindItemScreen(
    routes: FindItemRoutes,
    viewModel: FindItemViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.openDeal) { ui.openDeal?.let(if (ui.openHold) routes.onHold else routes.onDeal) }
    LaunchedEffect(ui.openHome) { ui.openHome?.let(routes.onHomeSearch) }
    val there = ui.somebodyLooks?.takeIf { !ui.typing }
    CarePage(
        title =
            when {
                ui.repeats -> "Change what repeats"
                ui.changes -> "Change search"
                else -> "Buy with Pantopus"
            },
        onBack = routes.onBack,
        modifier = Modifier.testTag("findItem.page"),
    ) {
        when {
            ui.savedOnly != null ->
                DealGroup(Modifier.testTag("findItem.savedOnly")) {
                    DealCard(ui.savedOnly.orEmpty(), null, tone = DealTone.Good, live = true)
                    CareButton("Done", routes.onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                }
            ui.refused != null -> {
                val existing = ui.existing
                DealCard(
                    ui.refused.orEmpty(),
                    null,
                    Modifier.testTag("findItem.refused"),
                    onClick = if (existing != null) ({ routes.onDeal(existing) }) else routes.onTakenCareOf,
                )
            }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 6)
            there != null ->
                SomebodyIsLooking(
                    there,
                    chosen = ui.homeWay,
                    working = ui.joining,
                    problem = ui.homeProblem,
                    onChoose = viewModel::chooseHome,
                    onContinue = viewModel::goOnFromHome,
                    onNotNow = routes.onBack,
                )
            else -> {
                FindFields(ui, viewModel, routes)
                FindButtons(ui, online, viewModel, routes)
            }
        }
    }
}

/** After the permission, never over it. */
@Composable
private fun FindButtons(
    ui: FindItemUi,
    online: Boolean,
    viewModel: FindItemViewModel,
    routes: FindItemRoutes,
) = DealButtons(
    DealAction(
        when {
            ui.changes -> "Use these instructions"
            ui.draft.repeat.on -> "Start repeating"
            else -> "Start looking"
        },
        viewModel::start,
        enabled = online && ui.reading.settled && !ui.noHome,
        busy = ui.working,
        tag = "findItem.start",
    ),
    quiet =
        when {
            ui.changes -> null
            // An alert doesn't repeat.
            ui.draft.repeat.on -> DealAction("Not now", routes.onBack, enabled = !ui.working, tag = "findItem.notNow")
            else ->
                DealAction(
                    "Save search only",
                    viewModel::saveOnly,
                    enabled = online,
                    busy = ui.saving,
                    tag = "findItem.saveOnly",
                )
        },
    why =
        when {
            !online -> DealWords.OFFLINE
            ui.tried && ui.reading.settled -> ui.read?.problems?.firstOrNull()?.line
            else -> null
        },
)

/** The short sheet of a buyer (78A): what, how much Pantopus does, a few rules, the rest on one row, and the whole permission. */
@Composable
private fun FindFields(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
    routes: FindItemRoutes,
) {
    val (draft, read) = (ui.draft to ui.read)
    // Without a first offer of their own it can't agree on anything: then it stands with the rules, not under the closed row.
    val asksFirst = rememberAsksFirst(ui.reading.settled, draft.negotiates, read?.suggested?.get(AIM)) || draft.handles
    if (ui.noHome) {
        DealCard(
            "Add your home to search near it.",
            "The distance is counted from your home. Nobody sees it.",
            Modifier.testTag("findItem.noHome"),
            tone = DealTone.Warn,
            onClick = routes.onAddHome,
        )
    }
    // Kept while the terms are read again, so that the page doesn't jump.
    val household = ui.understood?.household
    household?.existing?.takeIf { it.joined }?.let { FollowedAlready(it, routes.onHomeSearch) }
    FindGoal(ui, viewModel)
    LevelChoices(
        ui.understood?.levels.orEmpty(),
        draft.level,
        { viewModel.change(draft.at(it)) },
        "findItem.level",
    )
    // What the sheet alone doesn't give is said before it is begun.
    ui.then?.let { DealNote(it.line, Modifier.testTag("findItem.then")) }
    FindRules(ui, asksFirst, viewModel)
    household?.takeIf { !draft.repeat.on }?.let { home ->
        val choice = draft.shareHome?.let { if (it) HouseholdDto.HOME else HouseholdDto.ME } ?: home.choice
        WhoseSearch(home.copy(choice = choice)) { viewModel.change(draft.copy(shareHome = it)) }
    }
    val learns = learningIsOn()
    val onPreference = rememberPreferenceTrip(routes.onPreference, viewModel::returned)
    AdjustRow(
        listOfNotNull(read?.adjustLine, draft.repeat.words().takeIf { learns }).joinToString(" · "),
        ui.wrongInside(asksFirst),
        "findItem.adjust",
        startsOpen = learns && draft.repeat.on,
        tries = ui.tries,
    ) { FindAdjust(ui, asksFirst, learns, viewModel) }
    if (learns) FindLearning(ui, viewModel, onPreference)
    WhatYouGet(read?.get.orEmpty(), ui.reading.settled)
    FindPermission(ui, viewModel, routes)
}

/** What a preference decides here (68A), and a suggestion about how they want it (67B). */
@Composable
private fun FindLearning(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
    onPreference: ((memoryId: String) -> Unit)?,
) {
    val draft = ui.draft
    val read = ui.read
    if (draft.way == FindItemDraft.EITHER) UsedHere(read?.uses.orEmpty(), "prefer", onPreference)
    // What became of it stays in its place while the terms are read again without it.
    var answered by remember { mutableStateOf<String?>(null) }
    SuggestionHere(
        read?.suggestion,
        answered,
        onAnswered = { suggestion, answer ->
            answered = answeredWords(answer)
            // "Just this time" keeps nothing and sets the field of this sheet.
            val way = suggestion.id.substringAfterLast(':')
            if (answer == SuggestionActionDto.ONCE && way in setOf(FindItemDraft.DELIVERY, FindItemDraft.PICKUP)) {
                viewModel.change(draft.copy(prefer = way, preferSaid = true, learned = "[]"))
            } else {
                viewModel.readAgain()
            }
        },
        onStale = viewModel::readAgain,
    )
}

private const val AIM = "target_cents"

/** Something under the closed row isn't right: it opens. */
private fun FindItemUi.wrongInside(asksFirst: Boolean): Boolean =
    listOfNotNull(
        draft.lastProblem,
        problem("last_cents"),
        draft.sameDayProblem,
        problem("same_day_cents"),
        // One that was just filled in is still missing in the reading before it.
        (draft.aimProblem ?: problem(AIM).takeIf { reading.settled }).takeIf { !asksFirst },
        draft.repeat.wrong().values.firstOrNull(),
        read?.problems?.firstOrNull { it.field?.startsWith("repeat.") == true }?.line,
    ).isNotEmpty()

private val PRIORITIES = listOf(FindItemDraft.BEST_VALUE to "Best value", "soonest" to "Soonest", "lowest_cost" to "Lowest cost")
private val CONDITIONS =
    listOf(
        null to "Any",
        "new" to "New",
        "like_new" to "Like new or better",
        "good" to "Good or better",
        "fair" to "Fair or better",
    )

/** What it is called once these words were read; till then, and where they can't be, the words themselves. */
private fun FindItemUi.goalWords(): String =
    read?.title?.takeIf { reading.settled && it.isNotBlank() }
        ?: draft.query.trim().replaceFirstChar { it.uppercase() }.ifEmpty { understood?.title.orEmpty() }

/** The server's words for what it must have, or how many things were ticked while they aren't read. */
private fun FindItemUi.mustWords(): String {
    val count = draft.must.answers.size
    val said = read?.summary?.firstOrNull { it.label == "Must have" }?.value
    return when {
        reading.settled && said != null -> said
        count == 0 -> "Nothing in particular"
        else -> if (count == 1) "One thing" else "${DealWords.number(count).replaceFirstChar { it.uppercase() }} things"
    }
}

/** What they look for, and under it how far and by when: one line, which opens what it says. */
@Composable
private fun FindGoal(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) = DealGroup {
    val draft = ui.draft
    // With nothing said yet, saying it is the first thing to do.
    var open by rememberSaveable { mutableStateOf(draft.isEmpty) }
    val wrong = draft.radiusProblem != null || listOf("query", "by", "until").any { ui.problem(it) != null }
    LaunchedEffect(wrong) { if (wrong) open = true }
    DealHeading(
        if (draft.isEmpty) "What are you looking for?" else ui.goalWords(),
        Modifier.testTag("findItem.title"),
    )
    DealNoteAction(null, ui.farAndWhen(), { open = !open }, Modifier.testTag("findItem.goal"), arrow = !open)
    AnimatedVisibility(open) {
        DealGroup {
            PantopusTextField(
                label = "One of these",
                value = draft.query,
                onValueChange = { viewModel.change(draft.asking(it.take(MOST_WORDS))) },
                placeholder = "Standing desk",
                fieldTestTag = "findItem.query",
                namesTheField = true,
                modifier = Modifier.onFocusChanged { viewModel.typing(it.hasFocus) },
            )
            ui.problem("query")?.let { DealProblem(it) }
            ui.said.from("query")?.let { DealNote(it) }
            WhatAndWhere(ui, viewModel)
            ui.zone.otherClock()?.let { DealNote("Times are at your home: $it.") }
        }
    }
}

/** "Within 10 miles, by Sat at 6 PM" */
private fun FindItemUi.farAndWhen(): String {
    val far = draft.radius.toIntOrNull()?.let { "Within $it ${if (it == 1) "mile" else "miles"}" } ?: "How far and when"
    return listOfNotNull(far, untilWords(draft.by, zone)?.takeIf { !draft.repeat.on }?.let { "by $it" }).joinToString(", ")
}

/** The kind of thing, how far, by when, and until when to look. */
@Composable
private fun WhatAndWhere(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) {
    val draft = ui.draft
    val kinds = ui.list?.takeIf { it.category == ui.category }?.kinds.orEmpty()
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                add {
                    ChoiceRow(
                        "Category",
                        listOf<Pair<String?, String>>(null to "Any") + ListingCategory.entries.map { it.key to it.label },
                        ui.category,
                        "findItem.category",
                    ) { viewModel.change(draft.copy(category = it, kind = null, byHand = it != null)) }
                }
                if (kinds.isNotEmpty()) {
                    add {
                        ChoiceRow("Kind", kinds.map { it.kind to it.label }, ui.kind, "findItem.kind") {
                            viewModel.change(draft.copy(kind = it, category = ui.category, byHand = true))
                        }
                    }
                }
                add {
                    DealNumberRow(
                        "Search within",
                        draft.radius,
                        { viewModel.change(draft.copy(radius = it.digits(2))) },
                        after = "miles",
                        placeholder = "Miles",
                        problem = draft.radiusProblem,
                        tag = "findItem.radius",
                        from = ui.said.from("radius_miles"),
                    )
                }
                // One that repeats has its end below, and each time a day of its own.
                if (draft.repeat.on) return@buildList
                add {
                    DayAndHourRow("By when", draft.by, ui.zone, "No day", "findItem.by", ui.problem("by"), from = ui.said.from("by")) {
                        viewModel.change(draft.copy(by = it))
                    }
                }
                add {
                    DayAndHourRow(
                        "Stop looking",
                        draft.until ?: ui.understood?.terms?.until,
                        ui.zone,
                        "Choose",
                        "findItem.until",
                        ui.problem("until"),
                        canClear = false,
                    ) { viewModel.change(draft.copy(until = it)) }
                }
            },
    )
}

/** "Your rules": the most it may cost in all, what it must have, and a first offer where none could be suggested. */
@Composable
private fun FindRules(
    ui: FindItemUi,
    asksFirst: Boolean,
    viewModel: FindItemViewModel,
) = DealGroup {
    val draft = ui.draft
    var musts by rememberSaveable { mutableStateOf(false) }
    DealLabel("Your rules")
    // Pressed at the foot of the page while one of them is missing: they come into view, with why.
    val missing = ui.tried && listOfNotNull("limit_cents", AIM.takeIf { asksFirst }).any { ui.problem(it) != null }
    ComesIntoView(there = missing, times = ui.tries) {
        DealRowsCard(
            rows =
                buildList<@Composable () -> Unit> {
                    add {
                        DollarsRow(
                            if (draft.way == FindItemDraft.DELIVERY) "Max total, delivered" else "Max total",
                            draft.limit,
                            draft.limitProblem ?: ui.problem("limit_cents"),
                            "findItem.limit",
                            from = ui.said.from("limit_cents"),
                        ) { viewModel.change(draft.copy(limit = it)) }
                    }
                    if (asksFirst) add { FindFirst(ui, viewModel) }
                    add {
                        DealRow(
                            "Must have",
                            ui.mustWords(),
                            Modifier.testTag("findItem.must"),
                            onClick = { musts = true },
                            from = ui.said.from("must"),
                        )
                    }
                },
        )
    }
    ui.problem("must")?.let { DealProblem(it) }
    if (musts) MustSheet(ui, onSave = { viewModel.change(draft.copy(must = it)) }) { musts = false }
}

@Composable
private fun FindFirst(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) = FirstOfferRow(ui.draft.aim, ui.draft.aimProblem ?: ui.problem(AIM), "findItem.aim") {
    viewModel.change(ui.draft.copy(aim = it))
}

/** What it must have. Only what a seller confirmed counts. */
@Composable
private fun MustSheet(
    ui: FindItemUi,
    onSave: (ItemDraft) -> Unit,
    onClose: () -> Unit,
) {
    var kept by rememberSaveable { mutableStateOf(ui.draft.must.toJson()) }
    val must = remember(kept) { ItemDraft.fromJson(kept) ?: ItemDraft() }
    val wrong = ui.facts.any { ui.draft.copy(must = must).mustProblem(it) != null }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Check,
                tone = CareTone.Sky,
                title = "Must have",
                subtitle = "Only what a seller confirmed counts." + if (ui.asks) " What a listing doesn’t say, I ask." else "",
                primary = DecisionButton("Done", "done", enabled = !wrong),
            ),
        onButton = {
            onSave(must)
            onClose()
        },
        onClose = onClose,
        takesKeyboard = true,
        picture = {
            if (ui.facts.isEmpty()) {
                DealNote(
                    if (ui.kind == null) "Choose what kind of thing it is first." else "I can’t check anything about this kind of thing.",
                )
            } else {
                DealRowsCard(rows = ui.facts.map { fact -> { MustField(fact, must, ui.draft) { kept = it.toJson() } } })
            }
        },
    )
}

@Composable
private fun MustField(
    fact: FactRowDto,
    must: ItemDraft,
    draft: FindItemDraft,
    onChange: (ItemDraft) -> Unit,
) = Column(
    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp).testTag("must.${fact.key}"),
    verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    val said = must.answers[fact.key]
    Text(fact.question, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText)
    when (fact.type) {
        FactRowDto.YES_NO ->
            DealSegments(
                listOf<Pair<String?, String>>(null to "Doesn’t matter", "yes" to "Yes", "no" to "No"),
                said,
                { onChange(must.answered(fact.key, it)) },
                "must.${fact.key}",
            )
        FactRowDto.COUNT ->
            DealInput(
                said.orEmpty(),
                { onChange(must.answered(fact.key, it.digits(MOST_DIGITS))) },
                "${fact.question} At least",
                "must.${fact.key}.count",
                lead = "At least",
                hint = fact.unit.orEmpty(),
            )
        else -> {
            DealNote("At most. One side is enough.")
            SizeFields(fact, must, onChange)
        }
    }
    draft.copy(must = must).mustProblem(fact)?.let { DealProblem(it) }
}

private const val MOST_DIGITS = 3

private val WAYS =
    listOf(FindItemDraft.DELIVERY to "Delivery", FindItemDraft.PICKUP to "Pickup", FindItemDraft.EITHER to "Either")

private val PREFERS =
    listOf<Pair<String?, String>>(
        null to "Nothing first",
        FindItemDraft.DELIVERY to "Delivery first",
        FindItemDraft.PICKUP to "Pickup first",
    )

/** What can stay closed: how they get it, in what condition, what counts most, and the offers of its own. */
@Composable
private fun FindAdjust(
    ui: FindItemUi,
    asksFirst: Boolean,
    learns: Boolean,
    viewModel: FindItemViewModel,
) {
    val draft = ui.draft
    DealLabel("How do you want it?")
    DealSegments(WAYS, draft.way, { viewModel.change(draft.copy(way = it)) }, "findItem.way")
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                if (learns && draft.way == FindItemDraft.EITHER) {
                    add {
                        ChoiceRow(AT_THE_SAME_PRICE, PREFERS, draft.preferShown(ui.understood?.terms), "findItem.prefer") {
                            viewModel.change(draft.copy(prefer = it, preferSaid = true, learned = "[]"))
                        }
                    }
                }
                add {
                    ChoiceRow("Condition", CONDITIONS, draft.condition, "findItem.condition") {
                        viewModel.change(draft.copy(condition = it))
                    }
                }
                add {
                    ChoiceRow("What matters most", PRIORITIES, draft.priority, "findItem.priority") {
                        viewModel.change(draft.copy(priority = it))
                    }
                }
                if (draft.negotiates) {
                    if (!asksFirst) add { FindFirst(ui, viewModel) }
                    addAll(offersOfItsOwn(ui, viewModel))
                }
            },
    )
    if (draft.asksWorth) WorthToYou(ui, viewModel)
    if (draft.negotiates) {
        DealChoice(
            "I can load it",
            "Then I may offer that, too.",
            draft.canLoad,
            { viewModel.change(draft.copy(canLoad = !draft.canLoad)) },
            Modifier.testTag("findItem.canLoad"),
            kind = ChoiceKind.Toggle,
        )
    }
    DealChoice(
        "Ask sellers what their listing doesn’t say",
        "A seller reads the question, never who asked it.",
        ui.asks,
        { viewModel.change(draft.copy(ask = !ui.asks)) },
        Modifier.testTag("findItem.ask"),
        kind = ChoiceKind.Toggle,
    )
    if (learns && (!ui.changes || ui.repeats)) {
        RepeatFields(
            RepeatRole.Buyer,
            draft.repeat,
            { viewModel.change(draft.copy(repeat = it)) },
            ui.read?.problems.orEmpty(),
            always = ui.repeats,
        )
    }
}

/** What brings one thing before another that costs less: theirs alone, and never an offer. */
@Composable
private fun WorthToYou(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) {
    val draft = ui.draft
    DealLabel("Worth to you")
    DealRowsCard(
        rows =
            buildList<@Composable () -> Unit> {
                if (draft.asksWorthDelivery) {
                    add {
                        DollarsRow(
                            "More for delivery",
                            draft.worthDelivery,
                            draft.worthDeliveryProblem ?: ui.problem("worth_delivery_cents"),
                            "findItem.worthDelivery",
                        ) { viewModel.change(draft.copy(worthDelivery = it)) }
                    }
                }
                add {
                    DollarsRow(
                        "More for having it today",
                        draft.worthToday,
                        draft.worthTodayProblem ?: ui.problem("worth_today_cents"),
                        "findItem.worthToday",
                    ) { viewModel.change(draft.copy(worthToday = it)) }
                }
            },
    )
    DealNote("Only you see this. Nothing over your total is shown.")
}

private fun offersOfItsOwn(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
): List<@Composable () -> Unit> {
    val draft = ui.draft
    return listOf(
        {
            DollarsRow(
                "Last offer",
                draft.last,
                draft.lastProblem ?: ui.problem("last_cents"),
                "findItem.last",
                note = "It can stay empty.",
            ) { viewModel.change(draft.copy(last = it)) }
        },
        {
            DollarsRow(
                "More for the same day",
                draft.sameDay,
                draft.sameDayProblem ?: ui.problem("same_day_cents"),
                "findItem.sameDay",
            ) { viewModel.change(draft.copy(sameDay = it)) }
        },
        {
            ChoiceRow(
                "Sellers a day, at most",
                (1..FindItemDraft.MOST_PER_DAY).map { it to "$it" },
                draft.perDay,
                "findItem.perDay",
            ) { viewModel.change(draft.copy(perDay = it)) }
        },
    )
}

/** What Pantopus may do and never does, whole, before the button that allows it. */
@Composable
private fun FindPermission(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
    routes: FindItemRoutes,
) {
    val (draft, read) = (ui.draft to ui.read)
    when {
        read != null ->
            WhatYouAllow(
                read,
                ui.reading.settled,
                listOfNotNull(read.linkedLine, read.endsLine).joinToString(" "),
                also = read.privateLine,
            )
        ui.waitsForFacts && ui.factsFailed ->
            DealSaid(
                DealWords.COULDNT_LOAD,
                Modifier.testTag("findItem.noFacts"),
                DealAction(DealWords.TRY_AGAIN, viewModel::readFactsAgain, tag = "findItem.factsAgain"),
            )
        ui.reading.failed != null -> {
            val existing = ui.reading.existing
            DealSaid(
                ui.reading.failed,
                Modifier.testTag("findItem.unread"),
                if (existing != null) {
                    DealAction("Open it", { routes.onDeal(existing) }, tag = "findItem.existing")
                } else {
                    ui.reading.way(viewModel::readAgain, routes.onTakenCareOf, viewModel::reload)
                },
            )
        }
        else -> DealNote(if (ui.waitsForFacts || draft.isReadable(ui.facts)) "Reading it back…" else "Check what is marked above first.")
    }
    read?.problems.orEmpty().filter { FindItemUi.isElsewhere(it.field) && it.field != "limit_cents" }.forEach { DealSaid(it.line) }
    ui.warning?.let { words ->
        val existing = ui.existing
        DealSaid(
            words,
            Modifier.testTag("findItem.warning"),
            existing?.let { DealAction("Open it", { routes.onDeal(it) }, tag = "findItem.existing") },
        )
    }
}
