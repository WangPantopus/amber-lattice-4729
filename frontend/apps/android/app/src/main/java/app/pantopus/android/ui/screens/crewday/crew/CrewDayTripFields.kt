package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.crewday.tripControls
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayMoneyField
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId

private const val DECIDE_HOUR = 18

@Composable
internal fun CrewDayMinimumProceeds(
    ui: CrewDayEditorUi,
    model: CrewDayEditorViewModel,
) {
    val trip = ui.trip ?: return
    if (ui.list.tripControls?.leastProceeds != true) return
    CrewDayChoice(
        trip.asksProceeds,
        { model.pickMinimum(conditional = true, proceeds = true) },
        "Only if you keep a minimum amount",
        detail = "Pantopus checks held cards 24 hours before the visit. A saved card alone doesn't count.",
        modifier = Modifier.testTag("crewDay.editor.proceeds"),
    )
    if (!trip.asksProceeds) return
    CrewDayMoneyField(
        "Minimum after fees, excluding sales tax",
        trip.proceeds,
        { model.changeTrip(trip.copy(proceeds = it)) },
        hint = "Private to your business. Card fees are estimates.",
        testTag = "crewDay.editor.minProceeds",
    )
    CrewDayChoice(
        trip.needHomes,
        { model.changeTrip(trip.copy(needHomes = !trip.needHomes)) },
        "Also require a minimum number of homes",
        detail = "Both limits must be met.",
        multiple = true,
        enabled = ui.form.capacity >= 2 || trip.needHomes,
    )
}

@Composable
internal fun CrewDayTripFields(
    ui: CrewDayEditorUi,
    model: CrewDayEditorViewModel,
) {
    val trip = ui.trip ?: return
    val controls = ui.list.tripControls ?: return
    CrewDayCard(title = "Private trip conditions", modifier = Modifier.testTag("crewDay.editor.worth")) {
        CrewDayQuiet("Homes won't see these limits. Leave a field empty if it doesn't apply.")
        if (trip.asksProceeds) {
            crewCents(trip.proceeds)?.let { cents ->
                CrewDayQuiet("You need ${crewDollars(cents)} after fees, excluding tax. Only held cards count.")
            } ?: CrewDayCaution("Enter your minimum amount on the first step.")
        }
        Limit("Most stops", trip.stops, "maxStops") { model.changeTrip(trip.copy(stops = it)) }
        Limit("Maximum route minutes", trip.minutes, "routeMinutes") { model.changeTrip(trip.copy(minutes = it)) }
        Limit("Maximum travel minutes", trip.travel, "travelMinutes") { model.changeTrip(trip.copy(travel = it)) }
        PricesAndStories(ui, trip, model)
        if (model.offering && controls.acceptsItself == true) {
            CrewDayChoice(
                trip.thisOffer,
                { model.changeTrip(trip.copy(thisOffer = !trip.thisOffer)) },
                "Save my advance preference for this offer only",
                detail = "You still need to confirm this offer yourself. Nothing is accepted automatically.",
                multiple = true,
            )
        }
        val hasSaved = ui.list.templates.orEmpty().any { it.service == ui.form.service && it.worth != null }
        if (trip.active || trip.fromSaved || hasSaved) {
            CrewDayButton(
                "Clear conditions",
                { model.changeTrip(CrewDayTripDraft(clear = true, chooseMinimum = trip.asksProceeds && !trip.needHomes)) },
                style = CrewDayButtonStyle.Quiet,
            )
        }
        if (trip.clear && !trip.active) CrewDayCaution("Saving removes the private conditions. Check when the day goes ahead.")
    }
}

@Composable
private fun Limit(
    title: String,
    input: String,
    tag: String,
    set: (String) -> Unit,
) {
    CrewDayField(
        title,
        input,
        { if (it.all(Char::isDigit)) set(it) },
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Number),
        max = 5,
        testTag = "crewDay.editor.$tag",
    )
}

private fun <T> Set<T>.toggled(value: T): Set<T> = if (value in this) this - value else this + value

@Composable
private fun PricesAndStories(
    ui: CrewDayEditorUi,
    trip: CrewDayTripDraft,
    model: CrewDayEditorViewModel,
) {
    val prices = ui.fixedPrices()
    if (prices.isNotEmpty()) {
        CrewDayHeading("Limit to these fixed prices", style = smallBold)
        prices.forEach { price ->
            CrewDayChoice(
                price in trip.prices,
                { model.changeTrip(trip.copy(prices = trip.prices.toggled(price))) },
                "${price.name} · ${crewDollars(price.cents)}",
                multiple = true,
            )
        }
    }
    val heights = ui.availableStories()
    if (heights.isNotEmpty()) {
        CrewDayHeading("Limit to these heights", style = smallBold)
        heights.forEach { count ->
            CrewDayChoice(
                count in trip.stories,
                { model.changeTrip(trip.copy(stories = trip.stories.toggled(count))) },
                if (count == 1) "1 story" else "$count stories",
                multiple = true,
            )
        }
    }
    if (trip.missingPrice || !prices.containsAll(trip.prices) || !heights.containsAll(trip.stories)) {
        CrewDayCaution("The prices or heights changed. Clear the selection and choose again.")
        CrewDayButton(
            "Clear prices and heights",
            { model.changeTrip(trip.copy(prices = emptySet(), stories = emptySet(), missingPrice = false)) },
            style = CrewDayButtonStyle.Secondary,
        )
    }
}

@Composable
internal fun CrewDayCommitment(
    ui: CrewDayEditorUi,
    viewModel: CrewDayEditorViewModel,
) {
    val form = ui.form
    val proceeds = ui.trip?.asksProceeds == true
    if (ui.can("commitment") && !viewModel.fill) {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("When does it go ahead?", style = smallBold)
            CrewDayChoice(
                !form.conditional,
                { viewModel.pickMinimum(conditional = false, proceeds = false) },
                "Guaranteed",
                detail = "You come whoever books. Best when you have a job nearby.",
            )
            CrewDayChoice(
                form.conditional && !proceeds && ui.trip?.chooseMinimum != true,
                { viewModel.pickMinimum(conditional = true, proceeds = false) },
                "Only with enough homes",
                detail =
                    if (ui.trip == null) {
                        "It confirms by itself at your minimum. You can confirm sooner at the same prices. If it falls short, nobody pays."
                    } else {
                        "Pantopus checks how many cards are held. If the day falls short, nobody pays."
                    },
                enabled = form.capacity >= 2,
            )
            CrewDayMinimumProceeds(ui, viewModel)
        }
    }
    val needsCount = ui.trip?.chooseMinimum != true && (!proceeds || ui.trip?.needHomes == true)
    if (form.conditional && ui.can("min_homes") && needsCount) {
        CrewDaySelect("Homes you need", (2..form.capacity.coerceAtLeast(2)).map { it to "$it" }, form.minHomes, { homes ->
            viewModel.change { it.copy(minHomes = homes) }
        })
        if (!proceeds) {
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
