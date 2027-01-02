package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.gigs.VisitCardDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitSumsDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.bid.cleanDollars

/*
 * The money of a private visit with a price, as rows: the server's sums for both of the two, and the card for who pays.
 */

/** A price in dollars, as it is typed. */
@Composable
internal fun VisitPriceField(
    label: String,
    text: String,
    onText: (String) -> Unit,
    tag: String,
    enabled: Boolean = true,
) = PantopusTextField(
    label = label,
    value = text,
    onValueChange = { onText(cleanDollars(it)) },
    modifier = Modifier.fillMaxWidth(),
    placeholder = "0",
    keyboardType = KeyboardType.Decimal,
    fieldTestTag = tag,
    enabled = enabled,
    cursorAtEnd = true,
    namesTheField = true,
)

/** What one pays, what Pantopus keeps of it and what the other gets, as the server worked it out. */
private fun sumRows(
    sums: VisitSumsDto,
    other: String,
    isHelpers: Boolean,
): List<@Composable () -> Unit> =
    listOf(
        { DealRow(if (isHelpers) "$other pays" else "You pay", VisitWords.price(sums.total), Modifier.testTag("visit.total")) },
        {
            DealRow(
                if (sums.isRepeat) "Repeat fee" else "Pantopus fee",
                VisitWords.price(sums.fee),
                Modifier.testTag("visit.fee"),
                from = "Out of the price.",
            )
        },
        {
            DealRow(
                if (isHelpers) "You get" else "$other gets",
                VisitWords.price(sums.helperGets),
                Modifier.testTag("visit.helperGets"),
            )
        },
    )

/** The money of a request while it waits: the sums for both, the card and when it is held for who pays. */
@Composable
internal fun VisitMoneyRows(
    request: VisitRequestDto,
    card: VisitCardDto?,
    /** Null: the card can't be another one now. */
    onCard: (() -> Unit)?,
) {
    val sums = request.sums?.takeIf { request.isWaiting } ?: return
    val rows =
        buildList<@Composable () -> Unit> {
            addAll(sumRows(sums, request.otherName, request.isHelpers))
            if (!request.isHelpers) {
                if (request.state != "holding") add { DealRow("Held now", "$0", Modifier.testTag("visit.heldNow")) }
                add { DealRow("Card", card?.name ?: "None", Modifier.testTag("visit.card"), onClick = onCard) }
            }
        }
    DealRowsCard(rows = rows)
    request.heldWords(card)?.let { DealNote(it, Modifier.testTag("visit.held")) }
}

/** What follows for the money from the next yes. */
private fun VisitRequestDto.heldWords(card: VisitCardDto?): String? {
    val terms = agreedTime.terms
    // Nothing is said to be held on a card that has expired, ends before the visit, or is gone.
    val canPay = card != null && !card.expired && VisitMoneyWords.lasts(card, terms)
    return when {
        isHelpers -> VisitMoneyWords.SET_OFF_LATER.takeIf { !isAgreed }
        state == "asked" && canPay -> VisitMoneyWords.held(terms, card, "when $otherName says yes")
        state == "suggested" && canPay -> VisitMoneyWords.held(terms, card, "when you say yes")
        state == "unpaid" && !needsAnotherCard -> VisitMoneyWords.held(terms, card, VisitMoneyWords.NOW)
        else -> null
    }
}

/** What the form says of the money before anything is filled in. */
@Composable
internal fun BookAgainMoneyFirst(
    ui: BookAgainUi,
    onCard: () -> Unit,
) {
    val line = ui.page?.paid?.line ?: return
    if (!ui.canHavePrice) {
        DealCard(line, "You can ask for a visit that is free.", Modifier.testTag("bookAgain.free"), tone = DealTone.Info)
        return
    }
    DealCard(line, null, Modifier.testTag("bookAgain.money"), tone = DealTone.Info)
    if (ui.needsCard) {
        DealCard(
            "Add a card",
            ui.expiredCard?.let { "${it.name} has expired" },
            Modifier.testTag("bookAgain.addCard"),
            onClick = onCard,
        )
    }
}

/** The price, what comes of it, the card, and when that is asked for the money. */
@Composable
internal fun BookAgainPrice(
    ui: BookAgainUi,
    onPrice: (String) -> Unit,
    onCard: () -> Unit,
) {
    VisitPriceField("Price ($)", ui.price, onPrice, "bookAgain.price", enabled = !ui.sending)
    val amount = ui.amount ?: return
    if (amount == 0.0) {
        DealNote("This visit is free.", Modifier.testTag("bookAgain.isFree"))
        return
    }
    val rows =
        buildList<@Composable () -> Unit> {
            ui.sums?.let { addAll(sumRows(it, ui.name, isHelpers = false)) }
            add {
                DealRow(
                    "Card",
                    ui.card?.name ?: "Choose a card",
                    Modifier.testTag("bookAgain.card"),
                    onClick = onCard.takeIf { !ui.sending },
                )
            }
        }
    DealRowsCard(rows = rows)
    ui.terms?.let {
        DealNote(VisitMoneyWords.held(it, ui.card, "when ${ui.name} says yes"), Modifier.testTag("bookAgain.held"))
    }
}
