package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayBusyDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDaysDto
import app.pantopus.android.data.api.models.crewday.CrewDayPointDto
import app.pantopus.android.data.crewday.CrewDayForm
import app.pantopus.android.data.crewday.crewKeepsCents
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId

private val REACH = listOf(200 to "Just this street", 400 to "A few blocks", 800 to "About half a mile")
private val REPLY = listOf(4, 12, 24, 48, 72)
private const val MOST_BUSY = 8
private const val MOST_HOMES = 6
private const val MOST_EXTRAS = 4
private const val MOST_INCLUDED = 6
private const val MOST_EXCLUDED = 4
private const val DECIDE_HOUR = 18
private const val BUSY_HOURS = 2L

/** The parts of a day's form, each while it may still change. */
@Composable
internal fun CrewDayFormFields(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
    /** One step of a new day's form, or null: all of it on one page. */
    step: Int? = null,
) {
    if (step != CrewDayEditorViewModel.PRICES) WorkAndTime(ui, viewModel)
    if (step != CrewDayEditorViewModel.WORK) PricesAndScope(ui, viewModel)
}

@Composable
private fun WorkAndTime(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    if (ui.can("service") && !viewModel.offering) {
        CrewDayCard(title = "The work") {
            CrewDaySelect("Service", ui.list.services.map { it.key to (it.formLabel ?: it.label) }, ui.form.service, viewModel::pickService)
            val closed = ui.list.services.firstOrNull { it.key == ui.form.service }?.closedText?.takeIf(String::isNotBlank)
            (closed ?: ui.otherService)?.let { CrewDayCaution(it) }
        }
    }
    if (ui.can("service_date")) {
        WhereAndWhen(ui, viewModel)
    } else if (ui.asksTeam) {
        CrewDayCard { CrewDayFormTeam(ui, viewModel) }
    }
    if (ui.can("capacity")) HowManyHomes(ui, viewModel)
    if (ui.can("rain_date")) RainDate(ui, viewModel)
}

private const val RAIN_DAYS = 14L

/** A backup date, said on the invitation. It holds nothing, and the crew's calendar is checked again before it is offered. */
@Composable
private fun RainDate(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    val visit = runCatching { LocalDate.parse(form.serviceDate) }.getOrNull()
    val on = form.rainDate.isNotEmpty()
    CrewDayCard(title = "Rain date") {
        CrewDayChoice(
            on,
            {
                val next = if (on) "" else visit?.plusDays(1)?.toString().orEmpty()
                viewModel.change { it.copy(rainDate = next, rainStart = it.windowStart, rainEnd = it.windowEnd) }
            },
            "Offer a rain date",
            detail = if (visit == null) "Pick the date of the visit first." else "Each home chooses it, or cancels free.",
            multiple = true,
            enabled = visit != null,
        )
        if (on && visit != null) {
            CrewDayDateField(
                "Backup date",
                form.rainDate,
                { date -> viewModel.change { it.copy(rainDate = date) } },
                Modifier.testTag("crewDay.editor.rainDate"),
                earliest = visit.plusDays(1),
                hint = listOfNotNull("Within $RAIN_DAYS days of the visit.", ui.limits?.rainText).joinToString(" "),
            )
            val rain = ui.rainDay.about(form.rainDate)
            rain?.why?.let { CrewDayCaution(it) }
            rain?.note?.let { CrewDayQuiet(it) }
            CrewDayHours(form.rainStart.ifEmpty { form.windowStart }, form.rainEnd.ifEmpty { form.windowEnd }) { start, end ->
                viewModel.change { it.copy(rainStart = start, rainEnd = end) }
            }
            rain?.hoursText?.let { CrewDayQuiet("Hours on that date: $it.") }
            CrewDayDateLookLines(ui.rainLook, ui.asked(rain = true), "crewDay.editor.rain")
            CrewDayCaution("This time isn't held for you. We check your calendar again before you offer it.", icon = PantopusIcon.Clock)
        }
    }
}

@Composable
private fun PricesAndScope(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    Template(ui, viewModel)
    Prices(ui, viewModel)
    WorthIt(ui, viewModel)
    WhatToKnow(ui, viewModel)
    if (viewModel.offering) {
        OfferWords(viewModel, viewModel.offerDaysOf(ui))
        return
    }
    CrewDayCard(title = "Who can find it") {
        val found = ui.form.discoverable
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayChoice(
                !found,
                { viewModel.change { it.copy(discoverable = false) } },
                "Only people with the link",
                detail = "You share the link or a printed card.",
            )
            CrewDayChoice(
                found,
                { viewModel.change { it.copy(discoverable = true) } },
                "Also people nearby on Pantopus",
                detail = "It shows on your page and to homes inside the area.",
            )
        }
    }
}

@Composable
private fun WhereAndWhen(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    CrewDayCard(title = if (viewModel.offering) "When" else "Where and when") {
        // An offer's street and area come from the homes that asked.
        if (viewModel.offering) CrewDayQuiet("Near ${form.streetLabel}, ${form.city}.") else Street(ui, viewModel)
        ui.limits?.let { CrewDayQuiet(it.line()) }
        CrewDayDateField(
            "Date",
            form.serviceDate,
            // Another date starts over with its own jobs and its own deadlines.
            {
                    date ->
                viewModel.change { it.copy(serviceDate = date, busy = emptyList(), decideBy = null, bookingClosesAt = null, rainDate = "") }
            },
            Modifier.testTag("crewDay.editor.date"),
            earliest = viewModel.firstOfferDate(ui),
            latest = LocalDate.now().plusDays(ui.list.limits.horizonDays.toLong()),
        )
        val picked = ui.pilotDay.about(form.serviceDate)
        picked?.why?.let { CrewDayCaution(it) }
        picked?.note?.let { CrewDayQuiet(it) }
        CrewDayHours(form.windowStart, form.windowEnd) { start, end ->
            viewModel.change { it.at(start, end) }
        }
        picked?.hoursText?.let { CrewDayQuiet("Hours on that date: $it.") }
        CrewDayDateLookLines(ui.look, ui.asked(rain = false), "crewDay.editor")
        if (ui.asksTeam) CrewDayFormTeam(ui, viewModel)
        CrewDayChoice(
            ui.otherWork,
            { viewModel.setOtherWork(!ui.otherWork) },
            "I have other work that day",
            detail = "Offer only the time that's left. Homes never see your other jobs.",
            multiple = true,
        )
        if (ui.otherWork) OtherWork(ui, viewModel)
    }
}

@Composable
private fun Street(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    val suggestions = rememberAddressSuggestions()
    val placed = form.center != null && form.center?.latitude != 0.0 && form.streetLabel.isNotBlank()
    CrewDayField(
        label = "Any address on the street",
        value = ui.street,
        onValue = { typed ->
            if (typed != ui.street) {
                viewModel.typeStreet(typed)
                suggestions?.onTextChanged(typed)
            }
        },
        placeholder = "1410 Maple Street",
        hint =
            if (placed) {
                "Homes will see \"${form.streetLabel}, ${form.city}\", never this address."
            } else {
                "It sets the middle of the area. Homes see only the street and city. Pick it from the list."
            },
        max = 200,
        testTag = "crewDay.editor.street",
        keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
    )
    AddressSuggestionList(suggestions, "crewDay.street", keepAboveKeyboard = true) { picked ->
        val line = picked.address.orEmpty()
        // Without its point a street has no middle, and the form asks for one from the list.
        val at = picked.latitude?.let { latitude -> picked.longitude?.let { CrewDayPointDto(latitude, it) } }
        viewModel.typeStreet(line)
        viewModel.change {
            it.copy(streetLabel = line.streetOnly(), city = picked.city.orEmpty(), state = picked.state.orEmpty(), center = at)
        }
    }
    val most = ui.limits?.maxRadiusM ?: Int.MAX_VALUE
    // What a draft already says stays in the list, also when it is too far.
    // The far distance, for a team Pantopus said yes to; its words are the server's.
    val far = ui.teams?.reaches?.firstOrNull { it.needsYes && ui.team?.far?.allowed == true }
    val usual = (REACH + listOfNotNull(far?.let { it.meters to it.label })).filter { it.first <= most || it.first == form.radiusM }
    val reach = usual.takeIf { all -> all.any { it.first == form.radiusM } } ?: (usual + (form.radiusM to "${form.radiusM} meters"))
    CrewDaySelect("How far you'll go", reach, form.radiusM, { meters -> viewModel.change { it.copy(radiusM = meters) } })
    if (form.radiusM > most) CrewDayCaution("$most meters at most for now.")
}

/** The crew's usual prices and work for this service: used with a tap, and kept only with a tap. */
@Composable
private fun Template(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val templates = ui.list.templates?.takeIf { ui.editable == null } ?: return
    val mine = templates.firstOrNull { it.service == ui.form.service }
    val saved by viewModel.templateSaved.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    CrewDayCard(title = "Your usual prices") {
        if (mine != null) {
            CrewDayButton(
                "Use my saved prices and work",
                { viewModel.useTemplate(mine) },
                Modifier.testTag("crewDay.template.use"),
                CrewDayButtonStyle.Secondary,
            )
        }
        if (saved) {
            CrewDayIconLine(PantopusIcon.CheckCircle, "Saved for your next days.", tint = PantopusColors.success)
        } else {
            CrewDayButton(
                if (mine == null) "Save what's below as my usual" else "Replace them with what's below",
                viewModel::saveTemplate,
                Modifier.testTag("crewDay.template.save"),
                CrewDayButtonStyle.Quiet,
                busy = busy == CrewDayEditorViewModel.TEMPLATE,
            )
        }
        CrewDayQuiet("Homes that already agreed keep their price and work.")
    }
}

private val OFFER_HOURS = listOf(12, 18, 24)
private val OFFER_DAYS = listOf(10, 7, 5)

/** What the homes read beside the terms, and how long the offer stands. */
@Composable
private fun OfferWords(
    viewModel: CrewDayEditorViewModel,
    /** Where homes answer one by one it stands for days; null: for hours. */
    range: CrewDayOfferDaysDto?,
) {
    val note by viewModel.offerNote.collectAsStateWithLifecycle()
    val hours by viewModel.offerHours.collectAsStateWithLifecycle()
    CrewDayCard(title = "Your offer") {
        CrewDayField(
            "A word to the homes (optional)",
            note,
            viewModel::writeOfferNote,
            hint = "Phone numbers and email addresses are taken out.",
            lines = 2,
            max = 300,
            testTag = "crewDay.offer.note",
        )
        if (range != null) {
            val picked by viewModel.offerDays.collectAsStateWithLifecycle()
            val days = (OFFER_DAYS.filter { it in range.least..range.usual } + range.least + range.usual).distinct().sortedDescending()
            CrewDaySelect(
                "How long your offer stands",
                days.map { it to "$it days" },
                picked ?: range.usual,
                viewModel::offerForDays,
                Modifier.testTag("crewDay.form.offerDays"),
            )
        } else {
            CrewDaySelect("It stands for", OFFER_HOURS.map { it to "$it hours" }, hours, viewModel::offerFor)
        }
    }
}

/** "123 Maple Lane" as "Maple Lane": the street, never the house. */
private fun String.streetOnly(): String = replace(Regex("^\\s*\\d+\\S*\\s+"), "").substringBefore(',').trim()

/** The day's first two hours, to start a busy time with. */
private fun CrewDayForm.firstHours(): CrewDayBusyDto {
    val end = runCatching { LocalTime.parse(windowStart).plusHours(BUSY_HOURS).toString() }.getOrDefault(windowEnd)
    return CrewDayBusyDto(windowStart, if (end > windowStart) minOf(end, windowEnd) else windowEnd)
}

@Composable
private fun OtherWork(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    val jobs = ui.jobs?.filterNot { it.otherTeam }
    val others = ui.jobs.orEmpty().filter { it.otherTeam }
    when {
        form.serviceDate.isEmpty() -> CrewDayQuiet("Pick the date to see your other jobs.")
        jobs == null -> Unit
        jobs.isEmpty() && ui.calendarTimes.isNotEmpty() -> Unit
        jobs.isEmpty() -> CrewDayQuiet("Nothing is on your Pantopus calendar that day. Add the hours you're busy.")
        else -> CrewDayQuiet("On your calendar: ${jobs.map { "${it.what}, ${it.timeText}" }.distinct().joinToString("; ")}.")
    }
    if (ui.calendarTimes.isNotEmpty()) {
        val each = ui.calendarTimes.map { job -> "${job.what}, ${job.timeText}" + job.teamName?.let { " ($it)" }.orEmpty() }
        CrewDayIconLine(
            PantopusIcon.Calendar,
            "${each.distinct().joinToString("; ")}. That time is left out already, so you don't have to add it.",
            Modifier.testTag("crewDay.form.calendarTimes"),
        )
    }
    if (others.isNotEmpty()) {
        val each = others.joinToString("; ") { job -> "${job.what}, ${job.timeText}" + job.teamName?.let { " ($it)" }.orEmpty() }
        CrewDayIconLine(PantopusIcon.Users, "Other teams then: $each. That time stays open for this one.")
    }
    form.busy.forEachIndexed { at, job ->
        CrewDayFramed {
            CrewDayHeading("Other job ${at + 1}", style = smallBold)
            CrewDayHours(job.start, job.end) { start, end ->
                viewModel.change { it.copy(busy = it.busy.mapIndexed { i, b -> if (i == at) CrewDayBusyDto(start, end) else b }) }
            }
            Remove("Remove other job ${at + 1}") { viewModel.change { it.copy(busy = it.busy.filterIndexed { i, _ -> i != at }) } }
        }
    }
    if (form.busy.size < MOST_BUSY && form.serviceDate.isNotEmpty()) {
        Add("Add busy hours") { viewModel.change { it.copy(busy = it.busy + it.firstHours()) } }
    }
    if (!ui.asksMinutes) HomeMinutes(ui, viewModel)
}

/** How long the crew counts for one home. In the pilot for every day; else only where other jobs leave less time. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HomeMinutes(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    val fits = ui.fits
    val refused = viewModel.refusedHere(CrewDayEditorViewModel.MINUTES_FIELD)
    // Without other work nothing of the day is taken.
    val time = if (ui.otherWork) "the time left" else "these hours"
    CrewDayField(
        label = "Minutes for one home",
        modifier = Modifier.bringIntoViewRequester(rememberPlace(refused)),
        error = refused?.text,
        value = form.minutesPerHome?.toString().orEmpty(),
        onValue = { typed -> viewModel.change { it.copy(minutesPerHome = typed.filter(Char::isDigit).toIntOrNull()) } },
        hint =
            when (fits) {
                null -> "Your way there included.".takeIf { ui.asksMinutes }
                0 -> "No home fits in $time."
                else -> "$fits ${if (fits == 1) "home fits" else "homes fit"} in $time."
            },
        max = 3,
        testTag = "crewDay.editor.minutes",
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
    )
}

/** What was refused about this very field, as long as nothing else was said since. */
@Composable
internal fun CrewDayEditorViewModel.refusedHere(field: String): CrewDayRefusedField? {
    val at by refusedAt.collectAsStateWithLifecycle()
    val said by problem.collectAsStateWithLifecycle()
    return at?.takeIf { it.field == field && it.text == said }
}

/** A place on the page that it goes to when something is refused there. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun rememberPlace(refused: CrewDayRefusedField?): BringIntoViewRequester {
    val place = remember { BringIntoViewRequester() }
    LaunchedEffect(refused?.press) { if (refused != null) place.bringIntoView() }
    return place
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HowManyHomes(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    val most = ui.list.limits.capacity
    CrewDayCard(title = "Homes") {
        val fits = ui.fits
        ui.route?.let { route -> route.text?.let { if (route.open) CrewDayQuiet(it) else CrewDayCaution(it) } }
        CrewDaySelect(
            "How many homes can you do?",
            (1..most).map { it to if (fits != null && it > fits) "$it (more than fits)" else "$it" },
            form.capacity,
            viewModel::pickHomes,
            Modifier.testTag("crewDay.editor.capacity"),
            hint = "Up to $most. A full route offers a waitlist.",
        )
        val refused = viewModel.refusedHere(CrewDayEditorViewModel.CAPACITY_FIELD)
        Column(Modifier.bringIntoViewRequester(rememberPlace(refused))) { CrewDayProblem(refused?.text) }
        if (ui.asksMinutes) HomeMinutes(ui, viewModel)
        // Around jobs it has anyway the crew comes whoever books, so that isn't asked.
        if (ui.can("commitment") && !viewModel.fill) {
            Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading("When does it go ahead?", style = smallBold)
                CrewDayChoice(
                    !form.conditional,
                    { viewModel.change { it.copy(conditional = false) } },
                    "Guaranteed",
                    detail = "You come whoever books. Best when you have a job nearby.",
                )
                CrewDayChoice(
                    form.conditional,
                    { viewModel.change { it.copy(conditional = true, minHomes = it.minHomes.coerceIn(2, it.capacity)) } },
                    "Only with enough homes",
                    detail =
                        "It confirms by itself at your minimum. You can confirm sooner at the same prices. If it falls short, nobody pays.",
                    enabled = form.capacity >= 2,
                )
            }
        }
        if (form.conditional && ui.can("min_homes")) {
            CrewDaySelect("Homes you need", (2..form.capacity.coerceAtLeast(2)).map { it to "$it" }, form.minHomes, { homes ->
                viewModel.change { it.copy(minHomes = homes) }
            })
            CrewDayDateField(
                "Decide by",
                form.decideBy?.let(::localDate).orEmpty(),
                { date -> viewModel.change { it.copy(decideBy = sixPm(date)) } },
                hint = "At least two days before. Empty: a week before.",
            )
        }
    }
}

private fun localDate(at: String): String =
    runCatching { OffsetDateTime.parse(at).atZoneSameInstant(ZoneId.systemDefault()).toLocalDate().toString() }.getOrDefault("")

/** The end of the working day on [date], on this phone's clock. */
private fun sixPm(date: String): String? =
    runCatching { LocalDate.parse(date).atTime(DECIDE_HOUR, 0).atZone(ZoneId.systemDefault()).toInstant().toString() }.getOrNull()

@Composable
private fun Prices(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    CrewDayCard(title = "Prices") {
        CrewDayQuiet(
            "Totals homes pay, tax included. For a customer new to you, Pantopus keeps ${percent(ui.list.feePct)} of the price " +
                "before tax, card processing included. One who paid you before has another rate. The price stays the same if " +
                "someone cancels.",
        )
        if (ui.can("tax_rate_bp")) {
            CrewDayField(
                label = "Sales tax inside these prices, %",
                value = ui.tax,
                onValue = viewModel::typeTax,
                hint = ui.list.taxNote?.takeIf(String::isNotBlank),
                max = 6,
                testTag = "crewDay.editor.tax",
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
            )
            CrewDayChoice(
                ui.form.notTaxed,
                { viewModel.sayNotTaxed(!ui.form.notTaxed) },
                "This work isn't taxed",
                Modifier.testTag("crewDay.editor.notTaxed"),
                multiple = true,
            )
        }
        // The sentence names the option: one that was taken off the form isn't there to stand at.
        val refused = viewModel.refusedHere(CrewDayEditorViewModel.OPTIONS_FIELD)
        Column(Modifier.bringIntoViewRequester(rememberPlace(refused))) { CrewDayProblem(refused?.text) }
        val packs = ui.packs
        if (packs != null) {
            CrewDayPackageRows(packs, ui.packNames, viewModel::setPacks)
        } else {
            CrewDayHeading("Kinds of homes", style = smallBold)
            ui.homes.forEachIndexed { at, line ->
                PriceRow(
                    ui,
                    line,
                    "Home",
                    at,
                    viewModel::setHome,
                    onRemove = { viewModel.removeLine(line.key) }.takeIf { ui.homes.size > 1 },
                )
            }
            if (ui.homes.size < MOST_HOMES) Add("Add a kind of home", viewModel::addHome)
        }
        CrewDayHeading("Extras", style = smallBold)
        ui.extras.forEachIndexed { at, line -> PriceRow(ui, line, "Extra", at, viewModel::setExtra) { viewModel.removeLine(line.key) } }
        if (ui.extras.size < MOST_EXTRAS) Add("Add an extra", viewModel::addExtra)
        val hours = (REPLY + ui.form.replyHours).distinct().sorted()
        CrewDaySelect(
            "Answer quotes within",
            hours.map {
                it to "$it hours"
            },
            ui.form.replyHours,
            { h -> viewModel.change { it.copy(replyHours = h) } },
        )
    }
}

@Composable
@Suppress("LongParameterList")
private fun PriceRow(
    ui: CrewDayEditorUi,
    line: CrewDayPriceLine,
    kind: String,
    at: Int,
    onLine: (CrewDayPriceLine) -> Unit,
    onRemove: (() -> Unit)?,
) {
    CrewDayFramed {
        CrewDayField(
            label = "$kind ${at + 1}",
            value = line.label,
            onValue = { onLine(line.copy(label = it)) },
            placeholder = if (kind == "Home") "One story" else "Gutter guards",
            max = 60,
            testTag = "crewDay.editor.$kind.$at.name",
        )
        val cents = line.cents
        if (!line.needsLook) {
            val rate = ui.taxRateBp
            CrewDayMoneyField(
                label = "Total, tax included",
                typed = line.typed,
                onTyped = { onLine(line.copy(typed = it)) },
                hint =
                    if (cents != null && rate != null) {
                        "You keep ${crewDollars(crewKeepsCents(cents, rate, ui.list.feePct))} from a customer new to you."
                    } else {
                        null
                    },
                testTag = "crewDay.editor.$kind.$at.price",
            )
        }
        CrewDayChoice(
            line.needsLook,
            { onLine(line.copy(needsLook = !line.needsLook, typed = "", usualItemId = null)) },
            "I look at each one and send a private quote",
            multiple = true,
            titleStyle = PantopusTextStyle.small,
        )
        // A saving is only ever shown against the crew's own published price for the same work.
        val picked = line.usualItemId
        val higher =
            if (kind == "Home" && cents != null) {
                ui.list.usualPrices.filter { it.priceCents > cents || it.id == picked }
            } else {
                emptyList()
            }
        if (higher.isNotEmpty()) {
            CrewDaySelect<String?>(
                "Show a saving against",
                listOf<Pair<String?, String>>(null to "Don't show a saving") +
                    higher.map { it.id to "${it.name}, ${crewDollars(it.priceCents)}" },
                line.usualItemId,
                { onLine(line.copy(usualItemId = it)) },
                hint = "Only your own catalog price for the same work.",
            )
        }
        if (picked != null && !line.needsLook) {
            val against = higher.firstOrNull { it.id == picked }
            if (against != null) SameWork(line, against, ui.form.notTaxed, onLine) else line.usual?.let { CrewDayQuiet(it.text) }
        }
        onRemove?.let { Remove("Remove ${line.label.ifBlank { "$kind ${at + 1}" }}", it) }
    }
}

@Composable
private fun WhatToKnow(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    CrewDayCard(title = "What homes should know") {
        Lines("What's included", form.included, MOST_INCLUDED, "Clear gutters and flush downspouts") { lines ->
            viewModel.change { it.copy(included = lines) }
        }
        Lines("What's extra", form.excluded, MOST_EXCLUDED, "Repairs need separate approval") { lines ->
            viewModel.change { it.copy(excluded = lines) }
        }
        CrewDayField(
            label = "Before the visit (optional)",
            value = form.prepNote,
            onValue = { words -> viewModel.change { it.copy(prepNote = words) } },
            placeholder = "Please leave the side gate accessible.",
            hint = "Shown before they book. Don't ask for gate codes here: homes add those privately after booking.",
            lines = 2,
        )
        CrewDayChoice(
            form.outsideOnly,
            { viewModel.change { it.copy(outsideOnly = !it.outsideOnly) } },
            "The work is all outside",
            detail = "We tell homes they don't need to be there.",
            multiple = true,
        )
    }
}

/** Lines a person adds and removes ("What's included"). */
@Composable
private fun Lines(
    label: String,
    lines: List<String>,
    most: Int,
    placeholder: String,
    onLines: (List<String>) -> Unit,
) {
    CrewDayHeading(label, style = smallBold)
    lines.forEachIndexed { at, line ->
        val change = { words: String -> onLines(lines.mapIndexed { i, old -> if (i == at) words else old }) }
        Row(verticalAlignment = Alignment.Bottom) {
            CrewDayField(
                "$label, line ${at + 1}",
                line,
                change,
                Modifier.weight(1f),
                placeholder = placeholder,
                max = 120,
            )
            Box(
                modifier =
                    Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { onLines(lines.filterIndexed { i, _ -> i != at }) }
                        .testTag("crewDay.editor.removeLine.$at"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(PantopusIcon.Trash2, "Remove line ${at + 1}", size = 20.dp, tint = PantopusColors.appTextSecondary)
            }
        }
    }
    if (lines.size < most) Add("Add a line") { onLines(lines + "") }
}

@Composable
internal fun CrewDayFramed(content: @Composable () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)).padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) { content() }
}

@Composable
private fun Add(
    label: String,
    onAdd: () -> Unit,
) = CrewDayButton(label, onAdd, style = CrewDayButtonStyle.Secondary, icon = PantopusIcon.Plus)

@Composable
private fun Remove(
    label: String,
    onRemove: () -> Unit,
) = CrewDayButton(label, onRemove, style = CrewDayButtonStyle.Quiet, icon = PantopusIcon.Trash2)
