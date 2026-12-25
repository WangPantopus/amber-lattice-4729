@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.data.api.models.listings.ListingCategory
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealLevels
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealPermission
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.deals.bid.otherClock
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** The ways from "Find it for me". */
class FindItemRoutes(
    val onBack: () -> Unit,
    val onDeal: (dealId: String) -> Unit,
    val onAddHome: () -> Unit,
    val onTakenCareOf: () -> Unit,
)

private const val MOST_WORDS = 100

@Composable
fun FindItemScreen(
    routes: FindItemRoutes,
    viewModel: FindItemViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LaunchedEffect(ui.openDeal) { ui.openDeal?.let(routes.onDeal) }
    CarePage(
        title = if (ui.changes) "Change search" else "Find it for me",
        onBack = routes.onBack,
        modifier = Modifier.testTag("findItem.page"),
        footer = if (ui.loading || ui.failed || ui.savedOnly != null) null else ({ FindFooter(ui, online, viewModel) }),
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
            else -> FindFields(ui, viewModel, routes)
        }
    }
}

@Composable
private fun FindFooter(
    ui: FindItemUi,
    online: Boolean,
    viewModel: FindItemViewModel,
) = DealFooter(
    DealAction(
        if (ui.changes) "Use these instructions" else "Start looking",
        viewModel::start,
        enabled = online && ui.reading.settled && !ui.noHome,
        busy = ui.working,
        tag = "findItem.start",
    ),
    DealAction(
        "Save search only",
        viewModel::saveOnly,
        enabled = online,
        busy = ui.saving,
        tag = "findItem.saveOnly",
    ).takeIf { !ui.changes },
    when {
        !online -> DealWords.OFFLINE
        ui.tried && ui.reading.settled -> ui.read?.problems?.firstOrNull()?.line
        else -> null
    },
)

@Composable
private fun FindFields(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
    routes: FindItemRoutes,
) {
    val draft = ui.draft
    if (ui.noHome) {
        DealCard(
            "Add your home to search near it.",
            "The distance is counted from your home. Nobody sees it.",
            Modifier.testTag("findItem.noHome"),
            tone = DealTone.Warn,
            onClick = routes.onAddHome,
        )
    }
    DealGroup {
        DealHeading(
            ui.read?.title?.takeIf { !draft.isEmpty && it.isNotBlank() } ?: "What are you looking for?",
            Modifier.testTag("findItem.title"),
        )
        PantopusTextField(
            label = "One of these",
            value = draft.query,
            onValueChange = { viewModel.change(draft.copy(query = it.take(MOST_WORDS))) },
            placeholder = "Standing desk",
            fieldTestTag = "findItem.query",
            namesTheField = true,
        )
        ui.problem("query")?.let { DealProblem(it) }
    }
    WhatItIs(ui, viewModel)
    WhereAndWhen(ui, viewModel)
    DealGroup {
        DealLabel("Priority")
        DealSegments(PRIORITIES, draft.priority, { viewModel.change(draft.copy(priority = it)) }, "findItem.priority")
    }
    if (ui.canNegotiate || draft.negotiates) Negotiating(ui, viewModel)
    DealChoice(
        "Ask sellers what their listing doesn’t say",
        "A seller reads the question, never who asked it.",
        draft.ask,
        { viewModel.change(draft.copy(ask = !draft.ask)) },
        Modifier.testTag("findItem.ask"),
        kind = ChoiceKind.Toggle,
    )
    FindPermission(ui, viewModel, routes)
}

private val PRIORITIES = listOf("best_value" to "Best value", "soonest" to "Soonest", "lowest_cost" to "Lowest cost")
private val CONDITIONS =
    listOf(
        null to "Any",
        "new" to "New",
        "like_new" to "Like new or better",
        "good" to "Good or better",
        "fair" to "Fair or better",
    )

/** The kind of thing, what it must have, and in what condition. */
@Composable
private fun WhatItIs(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) = DealGroup {
    val draft = ui.draft
    var musts by rememberSaveable { mutableStateOf(false) }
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
                    ) { viewModel.change(draft.copy(category = it, kind = null)) }
                }
                if (kinds.isNotEmpty()) {
                    add {
                        ChoiceRow("Kind", kinds.map { it.kind to it.label }, ui.kind, "findItem.kind") {
                            viewModel.change(draft.copy(kind = it, category = ui.category))
                        }
                    }
                }
                add {
                    DealRow(
                        "Must have",
                        ui.read?.summary?.firstOrNull { it.label == "Must have" }?.value ?: "Nothing in particular",
                        Modifier.testTag("findItem.must"),
                        onClick = { musts = true },
                    )
                }
                add {
                    ChoiceRow("Condition", CONDITIONS, draft.condition, "findItem.condition") {
                        viewModel.change(draft.copy(condition = it))
                    }
                }
            },
    )
    ui.problem("must")?.let { DealProblem(it) }
    if (musts) MustSheet(ui, onSave = { viewModel.change(draft.copy(must = it)) }) { musts = false }
}

/** One of a few, from a menu under its row. */
@Composable
private fun <T> ChoiceRow(
    label: String,
    options: List<Pair<T, String>>,
    chosen: T,
    tag: String,
    onChoose: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        DealRow(
            label,
            options.firstOrNull { it.first == chosen }?.second ?: "Any",
            Modifier.testTag(tag),
            onClick = { open = true },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = PantopusColors.appSurface) {
            options.forEach { (option, words) ->
                val on = option == chosen
                DropdownMenuItem(
                    text = {
                        Text(
                            words,
                            fontSize = 16.sp,
                            fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                            color = PantopusColors.appText,
                        )
                    },
                    onClick = {
                        open = false
                        onChoose(option)
                    },
                    modifier = Modifier.testTag("$tag.$option").semantics { selected = on },
                )
            }
        }
    }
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
                subtitle = "Only what a seller confirmed counts." + if (ui.draft.ask) " What a listing doesn’t say, I ask." else "",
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

/** How they get it, by when, how far, the most it may cost, and until when to look. */
@Composable
private fun WhereAndWhen(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) = DealGroup {
    val draft = ui.draft
    val zone = ui.zone
    val way = WAYS.first { it.first == draft.way }.second
    DealLabel("How do you want it?")
    DealSegments(WAYS, draft.way, { viewModel.change(draft.copy(way = it)) }, "findItem.way")
    DealRowsCard(
        rows =
            listOf(
                {
                    val by = "${if (draft.way == FindItemDraft.EITHER) "Pickup or delivery" else way} by"
                    DayAndHourRow(by, draft.by, zone, "No day", "findItem.by", ui.problem("by")) { viewModel.change(draft.copy(by = it)) }
                },
                {
                    DealNumberRow(
                        "Search within",
                        draft.radius,
                        { viewModel.change(draft.copy(radius = it.digits(2))) },
                        after = "miles",
                        placeholder = "Miles",
                        problem = draft.radiusProblem,
                        tag = "findItem.radius",
                    )
                },
                {
                    DealNumberRow(
                        "Max total",
                        draft.limit,
                        { viewModel.change(draft.copy(limit = cleanDollars(it))) },
                        before = "$",
                        decimal = true,
                        problem = draft.limitProblem ?: ui.problem("limit_cents"),
                        tag = "findItem.limit",
                    )
                },
                {
                    DayAndHourRow(
                        "Stop looking",
                        draft.until ?: ui.read?.terms?.until,
                        zone,
                        "Choose",
                        "findItem.until",
                        ui.problem("until"),
                        canClear = false,
                    ) { viewModel.change(draft.copy(until = it)) }
                },
            ),
    )
    DealNote("The total is with delivery. Only you see it.")
    zone.otherClock()?.let { DealNote("Times are at your home: $it.") }
}

private val WAYS =
    listOf(FindItemDraft.DELIVERY to "Delivery", FindItemDraft.PICKUP to "Pickup", FindItemDraft.EITHER to "Either")

@Composable
private fun Negotiating(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
) {
    val draft = ui.draft
    DealGroup {
        DealLabel("What can I do for you?")
        DealLevels(
            ui.read?.levels.orEmpty(),
            if (draft.negotiates) DealLevelDto.NEGOTIATE else DealLevelDto.ASSIST,
            { viewModel.change(draft.copy(negotiates = it == DealLevelDto.NEGOTIATE)) },
            "findItem.level",
        )
    }
    if (!draft.negotiates) return
    val amount: @Composable (String, String, String?, String, (String) -> Unit) -> Unit = { label, value, problem, tag, set ->
        DealNumberRow(label, value, { set(cleanDollars(it)) }, before = "$", decimal = true, problem = problem, tag = tag)
    }
    DealGroup {
        DealLabel("How I negotiate")
        DealRowsCard(
            rows =
                listOf(
                    {
                        amount("Aim for", draft.aim, draft.aimProblem ?: ui.problem("target_cents"), "findItem.aim") {
                            viewModel.change(draft.copy(aim = it))
                        }
                    },
                    {
                        amount("Last offer", draft.last, draft.lastProblem ?: ui.problem("last_cents"), "findItem.last") {
                            viewModel.change(draft.copy(last = it))
                        }
                    },
                    {
                        amount(
                            "More for the same day",
                            draft.sameDay,
                            draft.sameDayProblem ?: ui.problem("same_day_cents"),
                            "findItem.sameDay",
                        ) {
                            viewModel.change(draft.copy(sameDay = it))
                        }
                    },
                    {
                        ChoiceRow(
                            "Sellers a day, at most",
                            (1..FindItemDraft.MOST_PER_DAY).map { it to "$it" },
                            draft.perDay,
                            "findItem.perDay",
                        ) { viewModel.change(draft.copy(perDay = it)) }
                    },
                ),
        )
        DealNote("The first is my first offer, with delivery. The second is my last one. Both of the others can stay empty.")
        DealChoice(
            "I can load it",
            "Then I may offer that, too.",
            draft.canLoad,
            { viewModel.change(draft.copy(canLoad = !draft.canLoad)) },
            Modifier.testTag("findItem.canLoad"),
            kind = ChoiceKind.Toggle,
        )
    }
}

/** What Pantopus may do and never does, whole, before the button that allows it. */
@Composable
private fun FindPermission(
    ui: FindItemUi,
    viewModel: FindItemViewModel,
    routes: FindItemRoutes,
) {
    val read = ui.read
    when {
        read != null -> DealPermission(read, ui.reading.settled, "What sellers see")
        ui.reading.failed != null ->
            DealCard(ui.reading.failed, null, Modifier.testTag("findItem.unread"), tone = DealTone.Warn, live = true) {
                CareTextAction(DealWords.TRY_AGAIN, viewModel::readAgain)
            }
        else -> DealNote("Reading it back…")
    }
    DealGroup {
        read?.linkedLine?.let { DealNote(it) }
        read?.endsLine?.let {
            DealNote(
                "$it ${if (ui.draft.negotiates) "You approve before I buy." else "You make every offer."}",
                Modifier.testTag("findItem.ends"),
            )
        }
        DealNote(DealWords.PROMISE)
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
