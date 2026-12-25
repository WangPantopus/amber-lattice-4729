@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.work

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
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
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.HELPER_LEVELS
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.rules.CarePage
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

class FindWorkRoutes(
    val onBack: () -> Unit,
    /** The search's own page, in place of this one. */
    val onDeal: (id: String) -> Unit,
    val onAddHome: () -> Unit,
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
    CarePage(
        title = if (ui.dealId == null) "Find work for me" else "Change search",
        onBack = routes.onBack,
        modifier = Modifier.testTag("findWork.page"),
        // With "Negotiate for me" the buttons come after the permission, not pinned over it.
        footer = { if (!ui.loading && !ui.failed && !ui.negotiates) FindBar(ui, online, viewModel) { availability = true } },
    ) {
        when {
            ui.refused != null -> DealCard(ui.refused.orEmpty(), null, Modifier.testTag("findWork.refused"), tone = DealTone.Warn)
            ui.failed -> DealCouldntLoad({ viewModel.load() }, busy = ui.loading)
            ui.loading -> CareRowsPlaceholder(rows = 6)
            else -> {
                FindWorkForm(ui, viewModel, routes, onCategories = { categories = true }, onAvailability = { availability = true })
                if (ui.negotiates) {
                    ui.missing?.let { DealCard(it, null, Modifier.testTag("findWork.missing"), tone = DealTone.Warn, live = true) }
                    FindButtons(ui, online, viewModel) { availability = true }
                }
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

@Composable
private fun FindBar(
    ui: FindWorkUi,
    online: Boolean,
    viewModel: FindWorkViewModel,
    onAvailability: () -> Unit,
) = DealFooter(
    primary = DealAction("Find matching jobs", viewModel::find, enabled = online && ui.canFind, busy = ui.busy, tag = "findWork.find"),
    quiet = DealAction("Edit availability", onAvailability, enabled = !ui.busy, tag = "findWork.editAvailability"),
    why = DealWords.OFFLINE.takeIf { !online },
)

/** The same two after the permission, as a part of the page. */
@Composable
private fun FindButtons(
    ui: FindWorkUi,
    online: Boolean,
    viewModel: FindWorkViewModel,
    onAvailability: () -> Unit,
) = Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
    if (!online) DealCard(DealWords.OFFLINE, null, Modifier.padding(bottom = 9.dp), tone = DealTone.Warn, live = true)
    CareButton(
        "Find matching jobs",
        viewModel::find,
        Modifier.fillMaxWidth().testTag("findWork.find"),
        kind = CareButtonKind.Filled,
        enabled = online && ui.canFind,
        busy = ui.busy,
    )
    CareTextAction("Edit availability", onAvailability, Modifier.testTag("findWork.editAvailability"), enabled = !ui.busy)
}

private val UNTIL = DateTimeFormatter.ofPattern("MMM d", Locale.US)

@Composable
@Suppress("LongMethod") // One form, row by row.
private fun FindWorkForm(
    ui: FindWorkUi,
    viewModel: FindWorkViewModel,
    routes: FindWorkRoutes,
    onCategories: () -> Unit,
    onAvailability: () -> Unit,
) {
    val terms = ui.terms
    ui.warning?.let { words ->
        DealSaid(
            words,
            Modifier.testTag("findWork.warning"),
            action = ui.existing?.let { id -> DealAction("See it", { routes.onDeal(id) }, tag = "findWork.existing") },
        )
    }
    val noHome = ui.problem("radius_miles")?.takeIf { "home" in it }
    if (noHome != null) {
        DealCard(
            noHome,
            null,
            Modifier.testTag("findWork.addHome"),
            tone = DealTone.Warn,
            onClick = routes.onAddHome,
            live = true,
        )
    }
    if (ui.canNegotiate) {
        DealGroup {
            DealHeading("What can I do for you?")
            DealLevels(HELPER_LEVELS, if (terms.negotiates) DealLevelDto.NEGOTIATE else DealLevelDto.ASSIST, {
                viewModel.change(terms.copy(negotiates = it == DealLevelDto.NEGOTIATE))
            }, tag = "findWork.level")
        }
    }
    DealGroup {
        DealHeading("Which jobs fit?")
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
                        DealNumberRow(
                            "Within",
                            terms.radius,
                            { viewModel.change(terms.copy(radius = it.digits(2))) },
                            after = if (terms.radius == "1") "mile" else "miles",
                            placeholder = "8",
                            problem = ui.problem("radius_miles").takeIf { noHome == null },
                            tag = "findWork.radius",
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
                            "Minimum net rate",
                            terms.minimum,
                            { viewModel.change(terms.copy(minimum = cleanDollars(it))) },
                            before = "$",
                            after = "/ hour",
                            decimal = true,
                            problem = ui.problem("min_net_cents_per_hour"),
                            tag = "findWork.minimum",
                        )
                    },
                ),
        )
        listOf("categories", "windows", "until").mapNotNull(ui::problem).forEach { DealProblem(it, Modifier.testTag("findWork.problem")) }
    }
    DealGroup {
        DealLabel("Travel estimates")
        DealRowsCard(
            rows =
                listOf(
                    {
                        DealNumberRow(
                            "Round-trip time allowance",
                            terms.tripMinutes,
                            { viewModel.change(terms.copy(tripMinutes = it.digits(3))) },
                            after = "min",
                            placeholder = "0 min",
                            enabled = terms.estimates,
                            tag = "findWork.trip",
                        )
                    },
                    {
                        DealNumberRow(
                            "Cost per mile",
                            terms.perMile,
                            { viewModel.change(terms.copy(perMile = cleanDollars(it))) },
                            before = "$",
                            placeholder = "$0",
                            decimal = true,
                            enabled = terms.estimates,
                            tag = "findWork.perMile",
                        )
                    },
                    {
                        DealNumberRow(
                            "Time between jobs",
                            terms.buffer,
                            { viewModel.change(terms.copy(buffer = it.digits(3))) },
                            after = "min",
                            placeholder = "0 min",
                            tag = "findWork.buffer",
                        )
                    },
                ),
        )
    }
    DealGroup {
        DealChoice(
            "Use my estimates",
            if (terms.estimates) {
                "Start with twice the straight-line distance. I can edit the trip before I bid."
            } else {
                "Travel isn’t counted. I can add the trip before I bid."
            },
            chosen = terms.estimates,
            onChoose = { viewModel.change(terms.copy(estimates = !terms.estimates)) },
            modifier = Modifier.testTag("findWork.estimates"),
            kind = ChoiceKind.Toggle,
        )
        if (!ui.negotiates) DealNote(untilLine(ui), Modifier.testTag("findWork.until"))
    }
    if (ui.negotiates) {
        HowINegotiate(ui, viewModel::change)
        HelperPermission(ui, viewModel::readAgain)
        DealNote(ui.reading.read?.endsLine ?: untilLine(ui), Modifier.testTag("findWork.until"))
    }
}

private fun untilLine(ui: FindWorkUi): String {
    val until = gigInstant(ui.until)?.atZone(ZoneId.systemDefault())?.format(UNTIL)
    return "I’ll find matches${until?.let { " until $it" }.orEmpty()}. You choose which bids to send."
}
