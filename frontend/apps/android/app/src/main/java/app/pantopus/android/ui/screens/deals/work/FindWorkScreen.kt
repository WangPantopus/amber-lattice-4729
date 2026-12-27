@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.work

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.SuggestionActionDto
import app.pantopus.android.data.deals.IdentityBack
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.AdjustRow
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealButtons
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.HELPER_LEVELS
import app.pantopus.android.ui.screens.deals.LevelChoices
import app.pantopus.android.ui.screens.deals.WhatYouGet
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.deals.learning.RepeatFields
import app.pantopus.android.ui.screens.deals.learning.RepeatRole
import app.pantopus.android.ui.screens.deals.learning.SuggestionHere
import app.pantopus.android.ui.screens.deals.learning.UsedHere
import app.pantopus.android.ui.screens.deals.learning.answeredWords
import app.pantopus.android.ui.screens.deals.learning.learningIsOn
import app.pantopus.android.ui.screens.deals.learning.rememberPreferenceTrip
import app.pantopus.android.ui.screens.deals.rememberAsksFirst
import app.pantopus.android.ui.screens.deals.verified.BothVerified
import app.pantopus.android.ui.screens.deals.verified.VerifyWays
import app.pantopus.android.ui.screens.settings.rules.CarePage

class FindWorkRoutes(
    val onBack: () -> Unit,
    /** The search's own page, in place of this one. */
    val onDeal: (id: String) -> Unit,
    val verify: VerifyWays,
    val onTakenCareOf: () -> Unit,
    /** How they are paid. */
    val onPayouts: () -> Unit,
    /** One remembered preference. */
    val onPreference: (memoryId: String) -> Unit,
)

/** "Find work for me" (09A). */
@Composable
fun FindWorkScreen(
    routes: FindWorkRoutes,
    viewModel: FindWorkViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var categories by rememberSaveable { mutableStateOf(false) }
    var availability by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ui.openDeal) { ui.openDeal?.let(routes.onDeal) }
    // Back from verifying something, or from another app: it may be offered by now. What was typed stays.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { if (viewModel.ui.value.unverified != null) viewModel.readAgain() }
    CarePage(
        title =
            when {
                ui.repeats -> "Change what repeats"
                ui.dealId == null -> "Find work with Pantopus"
                else -> "Change search"
            },
        onBack = routes.onBack,
        modifier = Modifier.testTag("findWork.page"),
    ) {
        when {
            ui.refused != null -> DealCard(ui.refused.orEmpty(), null, Modifier.testTag("findWork.refused"), tone = DealTone.Warn)
            ui.failed -> DealCouldntLoad({ viewModel.load() }, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 6)
            else -> {
                FindWorkForm(ui, online, viewModel, routes, onCategories = { categories = true }, onAvailability = { availability = true })
                FindButtons(ui, online, viewModel, routes)
            }
        }
    }
    if (categories) {
        CategoriesSheet(
            ui.terms.categories,
            onSave = {
                categories = false
                viewModel.change(ui.terms.copy(categories = it))
            },
            onClose = { categories = false },
        )
    }
    if (availability) {
        AvailabilitySheet(
            ui.terms,
            ui.until,
            onSave = {
                availability = false
                viewModel.change(it)
            },
            onClose = { availability = false },
        )
    }
}

/** After the permission, never over it. */
@Composable
private fun FindButtons(
    ui: FindWorkUi,
    online: Boolean,
    viewModel: FindWorkViewModel,
    routes: FindWorkRoutes,
) = DealButtons(
    DealAction(
        when {
            ui.dealId != null -> "Use these instructions"
            ui.terms.repeat.on -> "Start repeating"
            else -> "Start looking"
        },
        viewModel::find,
        enabled = online && ui.canFind,
        busy = ui.busy,
        tag = "findWork.find",
    ),
    quiet = DealAction("Not now", routes.onBack, enabled = !ui.busy, tag = "findWork.notNow"),
    why = if (online) ui.missing else DealWords.OFFLINE,
)

/**
 * The short sheet of a helper (77A): what kind of work, how much Pantopus does, a few rules, the rest on one row, what they get
 * and the whole permission.
 */
@Composable
@Suppress("LongParameterList")
private fun FindWorkForm(
    ui: FindWorkUi,
    online: Boolean,
    viewModel: FindWorkViewModel,
    routes: FindWorkRoutes,
    onCategories: () -> Unit,
    onAvailability: () -> Unit,
) {
    val terms = ui.terms
    val read = ui.reading.read
    val asksFirst = rememberAsksFirst(ui.reading.settled, terms.level == DealLevelDto.NEGOTIATE, read?.suggested?.get(WorkTerms.AIM))
    ui.warning?.let { words ->
        DealSaid(
            words,
            Modifier.testTag("findWork.warning"),
            action = ui.existing?.let { id -> DealAction("See it", { routes.onDeal(id) }, tag = "findWork.existing") },
        )
    }
    ui.noHome?.let {
        DealCard(
            it,
            null,
            Modifier.testTag("findWork.addHome"),
            tone = DealTone.Warn,
            onClick = { routes.verify.onAddHome(false) },
            live = true,
        )
    }
    ui.noPayouts?.let {
        DealCard(it, null, Modifier.testTag("findWork.payouts"), tone = DealTone.Warn, onClick = routes.onPayouts, live = true)
    }
    WorkGoal(ui, viewModel, onCategories, onAvailability)
    val learns = learningIsOn()
    if (learns) UsedHere(read?.uses.orEmpty(), "categories", rememberPreferenceTrip(routes.onPreference, viewModel::returned))
    if (ui.canNegotiate) {
        // Such a yes as "Handle everything" is for one search.
        val levels =
            ui.reading.understood?.levels.orEmpty().ifEmpty { HELPER_LEVELS }.filterNot {
                terms.repeat.on && it.id == DealLevelDto.HANDLE
            }
        LevelChoices(levels, terms.level, { viewModel.change(terms.at(it)) }, tag = "findWork.level")
        levels.firstNotNullOfOrNull { level -> level.blocked?.takeIf { it.needs.isNotEmpty() } }?.let { blocked ->
            BothVerified(
                blocked.line,
                blocked.needs,
                back = ui.dealId?.let(IdentityBack::Deal) ?: IdentityBack.FindWork,
                ways = routes.verify,
                online = online,
                onRead = viewModel::readAgain,
            )
        }
    }
    WorkRules(ui, asksFirst, viewModel::change)
    AdjustRow(
        read?.adjustLine,
        ui.wrongInside(asksFirst),
        "findWork.adjust",
        tries = ui.tries,
    ) { WorkAdjust(ui, asksFirst, viewModel::change) }
    if (learns) WorkLearning(ui, viewModel)
    WhatYouGet(read?.get.orEmpty(), ui.reading.settled)
    HelperPermission(ui, viewModel::readAgain, routes.onTakenCareOf, viewModel::reload)
}

/** "Repeat this" (69), and what Pantopus may suggest to remember, right in the sheet it is about (67B). */
@Composable
private fun WorkLearning(
    ui: FindWorkUi,
    viewModel: FindWorkViewModel,
) {
    val terms = ui.terms
    val read = ui.reading.read
    // What became of it stays in its place while the terms are read again without it.
    var answered by remember { mutableStateOf<String?>(null) }
    SuggestionHere(
        read?.suggestion,
        answered,
        onAnswered = { suggestion, answer ->
            answered = answeredWords(answer)
            // The kind of work it names, on this sheet too: "just this time" keeps nothing anywhere else.
            val kind = suggestion.id.substringAfterLast(':')
            if (answer != SuggestionActionDto.NO && kind !in terms.categories) {
                viewModel.change(terms.copy(categories = terms.categories + kind))
            } else {
                viewModel.readAgain()
            }
        },
        onStale = viewModel::readAgain,
    )
    if (ui.dealId == null || ui.repeats) {
        RepeatFields(
            RepeatRole.Helper,
            terms.repeat,
            { viewModel.change(terms.repeating(it)) },
            read?.problems.orEmpty(),
            always = ui.repeats,
        )
    }
}

private const val RADIUS = "radius_miles"

/** Without a home there is nothing to look around. */
private val FindWorkUi.noHome: String? get() = problem(RADIUS)?.takeIf { "home" in it }

private fun FindWorkUi.wrongInside(asksFirst: Boolean): Boolean =
    listOfNotNull(
        problem("last_cents_per_hour"),
        problem("other_minutes"),
        // One that was just filled in is still missing in the reading before it.
        problem(WorkTerms.AIM).takeIf { !asksFirst && reading.settled },
    ).isNotEmpty()

/** "Yard work on Saturday", and under it when and how far: one line, which opens what it says. */
@Composable
private fun WorkGoal(
    ui: FindWorkUi,
    viewModel: FindWorkViewModel,
    onCategories: () -> Unit,
    onAvailability: () -> Unit,
) = DealGroup {
    val terms = ui.terms
    var open by rememberSaveable { mutableStateOf(terms.categories.isEmpty()) }
    val problems = listOf("categories", "windows", "until").mapNotNull(ui::problem)
    val wrong = problems.isNotEmpty() || (ui.problem(RADIUS) != null && ui.noHome == null)
    LaunchedEffect(wrong, terms.categories.isEmpty()) { if (wrong || terms.categories.isEmpty()) open = true }
    DealHeading(
        ui.reading.understood?.title?.takeIf { terms.categories.isNotEmpty() && it.isNotBlank() } ?: "Which jobs fit?",
        Modifier.testTag("findWork.title"),
    )
    val far = "within ${terms.radius.ifEmpty { "?" }} ${if (terms.radius == "1") "mile" else "miles"}"
    val line = (terms.windows.map(::windowWords) + far).joinToString(" · ")
    DealNoteAction(null, line, { open = !open }, Modifier.testTag("findWork.goal"), arrow = !open)
    AnimatedVisibility(open) {
        DealGroup {
            DealRowsCard(
                rows =
                    listOf(
                        {
                            DealRow(
                                "Categories",
                                terms.categories.joinToString(" · ").ifEmpty { "Choose" },
                                Modifier.testTag("findWork.categories"),
                                onClick = onCategories,
                            )
                        },
                        {
                            DealRow(
                                "Available",
                                terms.windows.joinToString("\n", transform = ::windowWords).ifEmpty { "Choose" },
                                Modifier.testTag("findWork.available"),
                                onClick = onAvailability,
                            )
                        },
                        {
                            DealNumberRow(
                                "Within",
                                terms.radius,
                                { viewModel.change(terms.copy(radius = it.digits(2))) },
                                after = if (terms.radius == "1") "mile" else "miles",
                                placeholder = "8",
                                problem = ui.problem(RADIUS).takeIf { ui.noHome == null },
                                tag = "findWork.radius",
                            )
                        },
                    ),
            )
            problems.forEach { DealProblem(it, Modifier.testTag("findWork.problem")) }
        }
    }
}
