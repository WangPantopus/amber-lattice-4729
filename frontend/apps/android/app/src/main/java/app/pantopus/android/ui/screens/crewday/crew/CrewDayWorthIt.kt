package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDaySameWork
import app.pantopus.android.data.api.models.crewday.CrewDayTripDto
import app.pantopus.android.data.api.models.crewday.CrewDayUsualPriceDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorthDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorthPriceDto
import app.pantopus.android.data.crewday.compared
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

// What the crew says once for each price before homes read a saving, and whether that discount is worth it to the crew. The
// sums and the sentences are the server's.

private const val TAX_ADDED =
    "Homes can't compare yet, because tax is added to your catalog price. We show it once tax is looked up for each home."
private val CONFIRMED = setOf("shown", "tax_added")

/**
 * That a catalog service is the same work, and whether sales tax is in its price. It can be left open: the day is as good
 * without a saving. Nothing is chosen for the crew.
 */
@Composable
internal fun SameWork(
    line: CrewDayPriceLine,
    item: CrewDayUsualPriceDto,
    /** The crew said that this work isn't taxed: then there is nothing to ask about tax. */
    untaxed: Boolean,
    onLine: (CrewDayPriceLine) -> Unit,
) {
    val stood = line.usual?.takeIf { it.itemId == item.id }
    val yes = line.said?.yes ?: (stood?.state in CONFIRMED)
    val tax = (if (line.said == null) stood?.tax else line.said.tax).takeIf { it != "none" }
    val amount = crewDollars(item.priceCents)
    val say = { now: String? -> onLine(line.copy(said = CrewDaySameWork(true, item.priceCents, now))) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayChoice(
            yes,
            { if (yes) onLine(line.copy(said = CrewDaySameWork(false))) else say(null) },
            "This is the same work as ${item.name}, $amount",
            Modifier.testTag("crewDay.sameWork.${line.key}"),
            detail = "The same kind of home, the same tasks, nothing left out.",
            multiple = true,
        )
        if (yes && !untaxed) {
            Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading("Is sales tax in the $amount?", style = smallBold)
                CrewDayChoice(tax == "inside", { say("inside") }, "Yes, it's in it", detail = "A home pays $amount.")
                CrewDayChoice(tax == "added", { say("added") }, "No, it's added", detail = "A home pays $amount and tax.")
            }
        }
        CrewDayQuiet(
            when {
                !yes ->
                    stood?.text?.takeIf { stood.state !in setOf("shown", "confirm") }
                        ?: "You can leave this open. Homes then see your price without a saving."
                tax == null && !untaxed -> "Say this, or untick the box above."
                tax == "added" && !untaxed && stood?.state != "shown" -> TAX_ADDED
                else -> "If a price or the work changes, we ask you again."
            },
        )
    }
}

/** Under the prices, for whoever sees money at the crew: what an hour leaves it by itself and on this trip. Kept nowhere. */
@Composable
internal fun WorthIt(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val worth by viewModel.worth.collectAsStateWithLifecycle()
    val old by viewModel.worthOld.collectAsStateWithLifecycle()
    val now = worth ?: return
    CrewDayCard(title = "Is this discount worth it?", modifier = Modifier.testTag("crewDay.worth")) {
        CrewDayQuiet(listOf(now.homesText, now.text).filter(String::isNotBlank).joinToString(" "))
        if (old) CrewDayQuiet("We couldn't work it out just now. What you see may be old.")
        now.prices.forEach { OnePrice(it) }
        TripMinutes(ui.homes.firstOrNull { it.usualItemId != null }?.trip, viewModel::sayTrip)
        if (now.missing.isNotEmpty()) Sentences("What we don't know", now.missing)
        if (now.counted.isNotEmpty()) GoesBy(now)
    }
}

private val TONE = mapOf("better" to "good", "worse" to "warn")
private val WAY =
    mapOf(
        "by_itself" to "By itself",
        "route_before" to "On this trip, catalog price",
        "route_after" to "On this trip, your price",
    )

@Composable
private fun OnePrice(price: CrewDayWorthPriceDto) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(price.label, style = smallBold)
        CrewDayChip(price.verdict.title, TONE[price.verdict.key] ?: "neutral")
        CrewDayRows(
            price.ways.map { way ->
                val hour = way.hourCents?.let { "${crewDollars(it)} an hour" } ?: "An hour isn't known"
                CrewDayRowText(WAY[way.key] ?: way.text, "$hour\n${crewDollars(way.homeCents)} a home")
            },
            lined = true,
        )
        if (price.verdict.text.isNotBlank()) {
            Text(price.verdict.text, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        if (price.change.isNotEmpty()) CrewDayNamed("What would change that", price.change.joinToString(". Or: ") + ".")
    }
}

/** The crew may say them and never must. Nobody but people who see money at the crew reads them. */
@Composable
private fun TripMinutes(
    trip: CrewDayTripDto?,
    onTrip: (CrewDayTripDto) -> Unit,
) {
    val now = trip ?: CrewDayTripDto()
    MinutesField("Driving, minutes (optional)", "There and back.", now.driveMinutes, "drive") { onTrip(now.copy(driveMinutes = it)) }
    MinutesField("Set-up, minutes (optional)", "Once a trip.", now.setupMinutes, "setup") { onTrip(now.copy(setupMinutes = it)) }
}

@Composable
private fun MinutesField(
    label: String,
    hint: String,
    minutes: Int?,
    tag: String,
    onMinutes: (Int?) -> Unit,
) = CrewDayField(
    label = label,
    value = minutes?.toString().orEmpty(),
    onValue = { typed -> onMinutes(typed.filter(Char::isDigit).toIntOrNull()?.coerceAtMost(MOST_MINUTES)) },
    hint = hint,
    max = 3,
    testTag = "crewDay.worth.$tag",
    keyboard = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
)

private const val MOST_MINUTES = 240

@Composable
private fun GoesBy(worth: CrewDayWorthDto) {
    var open by rememberSaveable { mutableStateOf(false) }
    CrewDayButton(if (open) "Hide what it goes by" else "What it goes by", { open = !open }, style = CrewDayButtonStyle.Quiet)
    if (open) Sentences(null, worth.counted)
}

@Composable
private fun Sentences(
    title: String?,
    lines: List<String>,
) = Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
    title?.let { CrewDayHeading(it, style = smallBold) }
    lines.forEach { CrewDayQuiet(it) }
}

/** On the day's own page: which prices wait for the crew's word, or lost it. Nothing where every saving stands or none was wanted. */
@Composable
internal fun SavingsWaiting(prices: List<CrewDayOptionDto>) =
    prices.filter { it.compared }.forEach { price ->
        price.usual?.takeIf { it.state != "shown" }?.let { CrewDayNamed(price.label, it.text) }
    }
