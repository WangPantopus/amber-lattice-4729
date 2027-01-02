package app.pantopus.android.ui.screens.crewday

import androidx.compose.runtime.Composable
import app.pantopus.android.data.api.models.crewday.CrewDayAgreedDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayReserveOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayReason
import app.pantopus.android.ui.screens.crewday.crew.exactDollars

// A crew's price has the tax in it, or gets each home's own tax on top. With the tax on top every price is an estimate until the
// home's address was looked up, and its exact total stands in three rows. Every sum is the server's; the app works out none.

internal const val ESTIMATE_NOTE = "Sales tax depends on your address. You see your exact total before you reserve."

internal fun aboutPrice(cents: Int): String = "About ${crewDollars(cents)} with tax"

/** "$176", or "About $217.60 with tax"; null where the crew looks first. */
internal val CrewDayOptionDto.priceWords: String?
    get() = priceCents?.let { if (taxAdded) aboutPrice(it) else crewDollars(it) }

internal val CrewDayReserveOptionDto.priceWords: String get() = if (taxAdded) aboutPrice(priceCents) else crewDollars(priceCents)

/** The prices of this day are estimates. */
internal val CrewDayOfferDto.estimates: Boolean get() = priceFrom?.taxAdded == true || priceOptions.any { it.taxAdded }

/** The lowest price of an estimated day, in a list or on its invitation. */
internal fun CrewDayOfferDto.aboutFrom(cents: Int): String =
    if (priceOptions.size > 1) "From about ${crewDollars(cents)} with tax" else aboutPrice(cents)

private fun exactRows(
    before: Int?,
    tax: Int?,
    total: Int?,
    what: String,
    totalLabel: String = "Total",
): List<CrewDayRowText> =
    if (before == null || tax == null || total == null) {
        emptyList()
    } else {
        listOf(
            CrewDayRowText("Price before tax", exactDollars(before), detail = what.takeIf(String::isNotBlank)),
            CrewDayRowText("Sales tax", exactDollars(tax)),
            CrewDayRowText(totalLabel, exactDollars(total), strong = true),
        )
    }

/** Empty while a part isn't known. */
internal fun CrewDayTermsDto.exactRows(totalLabel: String): List<CrewDayRowText> =
    exactRows(priceBeforeTaxCents, tax, total, items.joinToString(", ") { it.label }, totalLabel)

/** Empty while a part isn't known. */
internal fun CrewDayAgreedDayDto.exactRows(work: String): List<CrewDayRowText> = exactRows(priceBeforeTaxCents, taxCents, totalCents, work)

/** Why there is no total to say yes to, or that it became another one; and what can be done about it. */
internal data class CrewDayPriceTrouble(
    val title: String,
    val body: String,
    val way: Way,
    /** The price it was said of: with another one it is over. */
    val about: CrewDayTermsDto? = null,
) {
    enum class Way { Message, FixAddress, TryAgain, SeeTotal }

    /** While it stands there is no yes. */
    val blocks: Boolean get() = way != Way.SeeTotal
}

internal val TOTAL_UNKNOWN =
    CrewDayPriceTrouble(
        "We can't confirm your total yet",
        "We don't know the sales tax for this visit yet, so you can't reserve it now. Nothing was charged.",
        CrewDayPriceTrouble.Way.Message,
    )

/** What the server says of a tax it can't tell; null from an older server, whose own sentence stays. A new reason is the first of them. */
internal val NetworkError.taxTrouble: CrewDayPriceTrouble?
    get() {
        val reason = crewDayReason.takeIf { crewDayCode == "TAX_NOT_KNOWN" && it != "CHANGED" } ?: return null
        return when (reason) {
            "DATE_NOT_COVERED" -> TOTAL_UNKNOWN.copy(body = "The sales tax for this date isn't known yet. Nothing was charged.")
            // The address as the lookup wrote it isn't in the answer yet, so a corrected one is looked at as well.
            "ADDRESS_INEXACT", "ADDRESS_CORRECTED" ->
                CrewDayPriceTrouble(
                    "Check your address",
                    "We can't tell which sales tax applies at this address. Check the street, unit and ZIP code.",
                    CrewDayPriceTrouble.Way.FixAddress,
                )
            "UNAVAILABLE" ->
                CrewDayPriceTrouble(
                    "We couldn't check your total",
                    "Something didn't answer on our side. Nothing was charged. Try again in a few minutes.",
                    CrewDayPriceTrouble.Way.TryAgain,
                )
            else -> TOTAL_UNKNOWN
        }
    }

/** The same as one text, where a page has one line for it. */
internal val NetworkError.taxWords: String? get() = taxTrouble?.let { "${it.title}. ${it.body}" }

@Composable
internal fun CrewDayTotalUnknown() = CrewDayStateCard("warn", TOTAL_UNKNOWN.title, TOTAL_UNKNOWN.body)
