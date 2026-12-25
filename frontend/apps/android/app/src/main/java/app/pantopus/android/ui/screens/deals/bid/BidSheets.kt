@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.deals.bid

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.BidAnswerDto
import app.pantopus.android.data.api.models.deals.BidTripDto
import app.pantopus.android.data.api.models.deals.ExtraOfferDto
import app.pantopus.android.data.api.models.deals.GigRequirementDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SAVE = "save"
private const val CLEAR = "clear"
private const val EXTRAS_ARE_IN = "An extra is part of your total, so the poster always sees one price."

/** One thing the task asks for (17A): included, excluded or unsure, and any paid extra beside it. */
@Composable
internal fun RequirementSheet(
    requirement: GigRequirementDto,
    ui: BidFormUi,
    onSave: (String?) -> Unit,
    onExtras: (String?) -> Unit,
    onClose: () -> Unit,
) {
    var answer by rememberSaveable(requirement.key) { mutableStateOf(ui.form.answer(requirement.key)) }
    val price = ui.price?.let { "$${typedDollars(it)}" } ?: "price"
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.ClipboardList,
                tone = CareTone.Sky,
                title = requirement.label,
                subtitle = "The poster asked for this.",
                primary = DecisionButton("Save", SAVE, enabled = answer != null),
                quiet =
                    listOf(
                        DecisionButton("Clear my answer", CLEAR, enabled = ui.form.answer(requirement.key) != null || answer != null),
                    ),
            ),
        onButton = { if (it.key == SAVE) onSave(answer) else onSave(null) },
        onClose = onClose,
        picture = {
            DealGroup {
                DealChoice(
                    "Included",
                    "It’s part of your $price.",
                    answer == BidAnswerDto.INCLUDED,
                    { answer = BidAnswerDto.INCLUDED },
                    Modifier.testTag("bid.answer.included"),
                )
                DealChoice(
                    "Excluded",
                    ui.excludedLine(requirement),
                    answer == BidAnswerDto.EXCLUDED,
                    { answer = BidAnswerDto.EXCLUDED },
                    Modifier.testTag("bid.answer.excluded"),
                )
                DealChoice(
                    "Unsure",
                    "The poster sees that you haven’t said yet.",
                    answer == BidAnswerDto.UNSURE,
                    { answer = BidAnswerDto.UNSURE },
                    Modifier.testTag("bid.answer.unsure"),
                )
                if (ui.extras.isNotEmpty()) {
                    DealLabel(if (ui.extras.size == 1) "Paid extra" else "Paid extras", Modifier.padding(top = 6.dp))
                    DealRowsCard(
                        rows =
                            ui.extras.map { offer ->
                                {
                                    DealRow(
                                        offer.label,
                                        extrasWords(listOf(offer), ui.form).substringAfterLast(", "),
                                        onClick = { onExtras(answer) },
                                    )
                                }
                            },
                    )
                    DealNote(EXTRAS_ARE_IN)
                }
            }
        },
    )
}

/** What else can be paid for: how many of each, and what they cost together. */
@Composable
@Suppress("CyclomaticComplexMethod")
internal fun ExtrasSheet(
    offered: List<ExtraOfferDto>,
    form: BidForm,
    /** The whole bid: the extras are a part of it. */
    total: Double?,
    /** Under the title: whose total it is. */
    line: String = EXTRAS_ARE_IN,
    onSave: (Map<String, TypedExtra>) -> Unit,
    onClose: () -> Unit,
) {
    // Kept as the form's own text, so a turned phone doesn't lose what is typed here.
    var kept by rememberSaveable { mutableStateOf(BidForm(extras = form.extras).toJson()) }
    val typed = remember(kept) { BidForm.fromJson(kept)?.extras.orEmpty() }
    val change = { key: String, extra: TypedExtra -> kept = BidForm(extras = typed + (key to extra)).toJson() }
    val unpriced = offered.firstOrNull { it.maxQuantity > 1 && typed[it.key]?.let { one -> one.quantity > 0 && one.cents == null } == true }
    val sum = typed.values.sumOf { it.cents ?: 0 }
    val tooMuch = total != null && sum > 0 && sum >= Math.round(total * 100)
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.PlusCircle,
                tone = CareTone.Sky,
                title = "Other paid extras",
                subtitle = line,
                primary = DecisionButton("Save", SAVE, enabled = !tooMuch && unpriced == null),
                quiet = listOf(DecisionButton("No extras", CLEAR)),
            ),
        onButton = { onSave(if (it.key == SAVE) typed.filterValues { one -> one.cents != null } else emptyMap()) },
        onClose = onClose,
        takesKeyboard = true,
        picture = {
            DealGroup {
                offered.forEach { offer ->
                    val now = typed[offer.key] ?: TypedExtra()
                    DealRowsCard(
                        rows =
                            listOfNotNull(
                                offer.takeIf { it.maxQuantity > 1 }?.let {
                                    {
                                        CountRow(
                                            it.label,
                                            now.quantity,
                                            0..it.maxQuantity,
                                            tag = "bid.extra.${it.key}",
                                        ) { count -> change(it.key, if (count == 0) TypedExtra() else now.copy(quantity = count)) }
                                    }
                                },
                                offer.takeIf { it.maxQuantity == 1 || now.quantity > 0 }?.let {
                                    {
                                        DealNumberRow(
                                            if (offer.maxQuantity > 1) "Price for all of them" else offer.label,
                                            now.amount,
                                            { change(offer.key, now.copy(amount = cleanDollars(it))) },
                                            before = "$",
                                            decimal = true,
                                            tag = "bid.extraPrice.${offer.key}",
                                        )
                                    }
                                },
                            ),
                    )
                }
                unpriced?.let { DealNote("Give a price for “${it.label}”.", Modifier.testTag("bid.extras.unpriced")) }
                if (tooMuch) DealProblem("The extras are part of the total, so they have to be less than it.")
            }
        },
    )
}

/** A number with a button on each side of it. */
@Composable
internal fun CountRow(
    label: String,
    count: Int,
    range: IntRange,
    tag: String,
    onCount: (Int) -> Unit,
) = Row(
    modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
) {
    Text(label, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
    StepButton(PantopusIcon.Minus, "Fewer: $label", count > range.first, "$tag.less") { onCount(count - 1) }
    Text(
        "$count",
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = PantopusColors.appText,
        textAlign = TextAlign.Center,
        modifier = Modifier.widthIn(min = 28.dp).testTag(tag),
    )
    StepButton(PantopusIcon.Plus, "More: $label", count < range.last, "$tag.more") { onCount(count + 1) }
}

@Composable
private fun StepButton(
    icon: PantopusIcon,
    says: String,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
) = Box(
    modifier =
        Modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(6.dp)
            .clip(CircleShape)
            .background(PantopusColors.appSurfaceSunken)
            .border(1.dp, PantopusColors.appBorderStrong, CircleShape)
            .testTag(tag),
    contentAlignment = Alignment.Center,
) {
    PantopusIconImage(
        icon,
        says,
        size = 17.dp,
        strokeWidth = 2.4f,
        tint = if (enabled) PantopusColors.appText else PantopusColors.appTextMuted,
    )
}

/** Which of a time's three parts is being picked. */
private enum class TimePart { Day, From, To }

/** "Your time": from when to when they work, inside the time the poster chose. */
@Composable
@Suppress("CyclomaticComplexMethod")
internal fun YourTimeSheet(
    gig: GigDto,
    form: BidForm,
    onSave: (startsAt: String, endsAt: String) -> Unit,
    onClose: () -> Unit,
) {
    val zone = gig.zone
    val opens = (gig.timeWindowStart ?: gig.scheduledStart).zoned(zone)
    val closes = gig.timeWindowEnd.zoned(zone)
    val tomorrow = ZonedDateTime.now(zone).plusDays(1).withHour(9).withMinute(0).withSecond(0).withNano(0)
    val first = form.startsAt.zoned(zone) ?: opens ?: tomorrow
    val minutes = ((gig.estimatedDuration ?: 1.0) * 60).toLong().coerceAtLeast(15)
    var day by rememberSaveable { mutableStateOf(first.toLocalDate()) }
    var from by rememberSaveable { mutableStateOf(first.toLocalTime()) }
    var to by rememberSaveable { mutableStateOf((form.endsAt.zoned(zone) ?: first.plusMinutes(minutes)).toLocalTime()) }
    var picking by rememberSaveable { mutableStateOf<TimePart?>(null) }
    val start = day.atTime(from).atZone(zone)
    val end = day.atTime(to).atZone(zone)
    val problem = timeProblem(start, end, opens.takeIf { gig.timeWindowStart != null }, closes)
    // Only a task that spans days lets its helper choose one.
    val oneDay = opens != null && (closes == null || closes.toLocalDate() == opens.toLocalDate())
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Clock,
                tone = CareTone.Sky,
                title = "Your time",
                subtitle = windowWords(opens, closes) + gig.otherClock()?.let { " In $it." }.orEmpty(),
                primary = DecisionButton("Save", SAVE, enabled = problem == null),
                quiet = listOf(DecisionButton("Not now", CLEAR)),
            ),
        onButton = { if (it.key == SAVE) onSave(start.toInstant().toString(), end.toInstant().toString()) else onClose() },
        onClose = onClose,
        picture = {
            DealGroup {
                DealRowsCard(
                    rows =
                        listOfNotNull(
                            {
                                DealRow(
                                    "Day",
                                    start.format(DAY),
                                    Modifier.testTag("bid.time.day"),
                                    onClick = if (oneDay) null else ({ picking = TimePart.Day }),
                                )
                            },
                            {
                                DealRow(
                                    "From",
                                    start.format(CLOCK),
                                    Modifier.testTag("bid.time.from"),
                                    onClick = { picking = TimePart.From },
                                )
                            },
                            { DealRow("To", end.format(CLOCK), Modifier.testTag("bid.time.to"), onClick = { picking = TimePart.To }) },
                        ),
                )
                problem?.let { DealProblem(it) }
            }
        },
    )
    when (picking) {
        TimePart.Day ->
            FutureDatePickerDialog(day, { picked: LocalDate ->
                day = picked
                picking = null
            }, { picking = null }, confirmLabel = "Done")
        TimePart.From ->
            TimeOnlyPickerDialog(from, { picked: LocalTime ->
                // The end keeps its distance.
                val length = java.time.Duration.between(from, to).takeIf { !it.isNegative && !it.isZero }?.toMinutes() ?: minutes
                from = picked
                to = picked.plusMinutes(length)
                picking = null
            }, { picking = null })
        TimePart.To ->
            TimeOnlyPickerDialog(to, { picked: LocalTime ->
                to = picked
                picking = null
            }, { picking = null })
        null -> Unit
    }
}

private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

private fun windowWords(
    opens: ZonedDateTime?,
    closes: ZonedDateTime?,
): String =
    when {
        opens == null -> "The task has no day yet. Say when you can do it."
        closes == null -> "The task starts ${opens.format(DAY)} at ${opens.format(CLOCK)}."
        opens.toLocalDate() == closes.toLocalDate() -> "The task is ${opens.format(DAY)}, ${rangeWords(opens, closes)}."
        else -> "The task is open from ${opens.format(DAY)} to ${closes.format(DAY)}."
    }

private fun timeProblem(
    start: ZonedDateTime,
    end: ZonedDateTime,
    opens: ZonedDateTime?,
    closes: ZonedDateTime?,
): String? =
    when {
        !end.isAfter(start) -> "The end has to be after the start."
        start.isBefore(ZonedDateTime.now(start.zone)) -> "That time has passed. Choose another one."
        opens?.let { start.isBefore(it) } == true || closes?.let { end.isAfter(it) } == true -> "That’s outside the time the poster chose."
        else -> null
    }

/** "Your trip": the helper's own estimate for this one bid. Nobody else sees it, and it goes into no log. */
@Composable
internal fun TripSheet(
    trip: BidTripDto,
    busy: Boolean,
    onUse: (BidTripDto) -> Unit,
    onClose: () -> Unit,
) {
    var minutes by rememberSaveable { mutableStateOf("${trip.minutes}") }
    var miles by rememberSaveable { mutableStateOf(if (trip.miles % 1.0 == 0.0) "${trip.miles.toInt()}" else "${trip.miles}") }
    var perMile by rememberSaveable { mutableStateOf(typedDollars(trip.centsPerMile / 100.0)) }
    var other by rememberSaveable { mutableStateOf("${trip.otherMinutes}") }
    val typed =
        BidTripDto(
            minutes = minutes.toIntOrNull() ?: 0,
            miles = miles.toDoubleOrNull() ?: 0.0,
            centsPerMile = dollarsToCents(perMile) ?: 0,
            otherMinutes = other.toIntOrNull() ?: 0,
        )
    val inADay = typed.minutes <= DAY_MINUTES && typed.otherMinutes <= DAY_MINUTES
    val fits = inADay && typed.miles <= MOST_MILES && typed.centsPerMile <= MOST_PER_MILE
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Car,
                tone = CareTone.Sky,
                title = "Your trip",
                primary = DecisionButton("Use for this bid", SAVE, busy = busy, enabled = fits && !busy),
                quiet = listOf(DecisionButton("Not now", CLEAR)),
                ifNothing = "Only you see this.",
            ),
        onButton = { if (it.key == SAVE) onUse(typed) else onClose() },
        onClose = onClose,
        takesKeyboard = true,
        picture = {
            Column {
                DealRowsCard(
                    rows =
                        listOf(
                            {
                                DealNumberRow(
                                    "Round-trip time",
                                    minutes,
                                    { minutes = it.digits(4) },
                                    after = "min",
                                    placeholder = "0",
                                    tag = "trip.minutes",
                                )
                            },
                            {
                                DealNumberRow(
                                    "Miles there and back",
                                    miles,
                                    { typedMiles -> miles = typedMiles.filter { it.isDigit() || it == '.' }.take(5) },
                                    after = "mi",
                                    placeholder = "0",
                                    decimal = true,
                                    tag = "trip.miles",
                                )
                            },
                            {
                                DealNumberRow("Cost per mile", perMile, {
                                    perMile = cleanDollars(it)
                                }, before = "$", placeholder = "$0", decimal = true, tag = "trip.perMile")
                            },
                            {
                                DealNumberRow(
                                    "Setup and disposal time",
                                    other,
                                    { other = it.digits(4) },
                                    after = "min",
                                    placeholder = "0",
                                    tag = "trip.other",
                                )
                            },
                        ),
                )
                if (!fits) DealProblem("Check these numbers: a day at most, 500 miles and $10 a mile.", Modifier.padding(top = 8.dp))
            }
        },
    )
}

internal fun String.digits(most: Int): String = filter { it.isDigit() }.take(most)

private const val DAY_MINUTES = 1440
private const val MOST_MILES = 500.0
private const val MOST_PER_MILE = 1000
