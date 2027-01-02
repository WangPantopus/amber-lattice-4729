package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayTermsDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayReason
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayPriceTrouble
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayTaxLine
import app.pantopus.android.ui.screens.crewday.TOTAL_UNKNOWN
import app.pantopus.android.ui.screens.crewday.crew.exactDollars
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.exactRows
import app.pantopus.android.ui.screens.crewday.taxTrouble

// The price of a visit: its rows, and what the page says while there is no total to say yes to. A price with the tax in it reads
// as it always did.

/** One line of work whose price holds the whole tax: the tax can stand on its own line, to the cent. */
private val CrewDayTermsDto.taxApart: Boolean get() = taxCents > 0 && items.singleOrNull()?.priceCents == totalCents

internal fun priceRows(
    terms: CrewDayTermsDto,
    total: String = "Total",
): List<CrewDayRowText> {
    if (terms.taxAdded || !terms.priced) {
        // What was agreed stays readable, also where its parts aren't known. A price without all of them never gets here before the yes.
        return terms.exactRows(total).ifEmpty { listOfNotNull(terms.total?.let { CrewDayRowText(total, exactDollars(it), strong = true) }) }
    }
    val lines =
        if (terms.taxApart) {
            listOf(
                CrewDayRowText(terms.items.single().label, crewDollars(terms.totalCents - terms.taxCents)),
                CrewDayRowText("Sales tax", crewDollars(terms.taxCents)),
            )
        } else {
            terms.items.map { CrewDayRowText(it.label, crewDollars(it.priceCents)) }
        }
    return lines + CrewDayRowText(total, crewDollars(terms.totalCents), strong = true)
}

/** "Includes $14.09 sales tax", where the tax has no line of its own. */
@Composable
internal fun TaxInside(terms: CrewDayTermsDto) {
    if (!terms.taxAdded && !terms.taxApart) CrewDayTaxLine(terms.taxCents)
}

/** Above the rows before the yes, where the invitation said another sum. */
@Composable
internal fun ExactTotal(visit: CrewDayVisitDto) {
    val price = visit.quote?.takeIf { it.taxAdded && it.priced } ?: return
    val said = visit.day.priceOptions.firstOrNull { it.id != null && it.id == visit.request?.optionId }?.priceCents ?: return
    if (said == price.totalCents) return
    CrewDayQuiet("Your exact total is ${exactDollars(price.totalCents)}. The price on the invitation was an estimate.")
}

/** What a refused yes means for the price, once the visit was read again; null: the server's own sentence says it. */
internal fun CrewDayVisitDto.priceTrouble(
    error: NetworkError,
    /** The total they said yes to. */
    agreed: Int?,
): CrewDayPriceTrouble? {
    if (agreement != null) return null
    val code = error.crewDayCode
    val changed = code == "QUOTE_CHANGED" || (code == "TAX_NOT_KNOWN" && error.crewDayReason == "CHANGED")
    return agreed?.takeIf { changed }?.let(::totalChanged) ?: error.taxTrouble?.copy(about = quote)
}

/** Null where only the revision is new: the total is the same, and nothing says that it changed. */
internal fun CrewDayVisitDto.totalChanged(was: Int): CrewDayPriceTrouble? =
    quote?.takeIf { it.taxAdded && it.priced && it.totalCents != was }?.let { now ->
        CrewDayPriceTrouble(
            "Your total changed",
            "It was ${exactDollars(was)} and is now ${exactDollars(now.totalCents)}. " +
                "Nothing was charged. Please look at it and agree again.",
            CrewDayPriceTrouble.Way.SeeTotal,
            about = now,
        )
    }

/** What stands on the page now: a refusal until the price is another one, or a price that isn't whole. */
internal fun CrewDayVisitDto.troubleNow(refused: CrewDayPriceTrouble?): CrewDayPriceTrouble? =
    when {
        // Without a quote the visit's own state says why, in the server's words.
        agreement != null || quote == null -> null
        refused != null && refused.about == quote -> refused
        quote?.priced == false -> TOTAL_UNKNOWN
        else -> null
    }

/** While the total isn't known the page shows no price and no way to a card. */
internal fun CrewDayVisitDto.without(trouble: CrewDayPriceTrouble?): CrewDayVisitDto =
    if (trouble?.blocks == true) copy(quote = null, actions = actions.filter { it.key != "reserve" }) else this

/** Under the visit's own state: why there is no total, or that it changed, and the one thing to do. */
@Composable
internal fun PriceTrouble(
    trouble: CrewDayPriceTrouble,
    /** The server lets the address be changed now. */
    mayFix: Boolean,
    onWay: (CrewDayPriceTrouble.Way) -> Unit,
) {
    val label =
        when (trouble.way) {
            CrewDayPriceTrouble.Way.Message -> "Message the crew"
            CrewDayPriceTrouble.Way.FixAddress -> "Fix my address".takeIf { mayFix }
            CrewDayPriceTrouble.Way.TryAgain -> "Try again"
            CrewDayPriceTrouble.Way.SeeTotal -> "See the new total"
        }
    CrewDayStateCard("warn", trouble.title, trouble.body, Modifier.testTag("crewDay.priceTrouble"))
    label?.let {
        CrewDayButton(it, { onWay(trouble.way) }, Modifier.testTag("crewDay.priceTrouble.way"), CrewDayButtonStyle.Secondary)
    }
}
