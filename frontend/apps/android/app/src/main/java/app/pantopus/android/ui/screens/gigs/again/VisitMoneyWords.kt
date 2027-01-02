package app.pantopus.android.ui.screens.gigs.again

import app.pantopus.android.data.api.models.gigs.VisitCardDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitTermsDto
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.payments.PaymentMethod
import java.time.Duration
import java.time.Instant

/**
 * What a private visit with a price says: when the poster's card is held and charged, and, below, where a request stands once
 * both said yes and the money decides. Every sum is the server's. The card is the poster's alone. The website and the iPhone say
 * the same.
 */
internal object VisitMoneyWords {
    const val TAKES_SECONDS = "This can take a few seconds."
    const val CHOOSE_CARD = "Choose the card to hold the money on."
    const val ENDS_FIRST = "That card expires before the visit is over and paid. Choose another card, or an earlier day."
    const val ENTER_PRICE = "Enter a price of $0.50 or more, or 0 for a free visit."
    const val BANK_WANTS_YOU =
        "Some banks want you to confirm a payment yourself. That can’t be done for a visit, so such a card won’t work here."

    /** For the helper, before anybody is booked. */
    const val SET_OFF_LATER = "The money is held before the visit. Don’t set off until you see that it’s held."

    /** Both said yes already: this press asks for it. */
    const val NOW = "now"

    /** The words every task has. */
    private const val CHARGED =
        "It’s charged when you confirm the work. If you don’t answer or report a problem within three days after it’s marked " +
            "done, it counts as confirmed."
    private const val CALLED_OFF =
        "If you call the visit off before it starts, the hold is released; a late cancellation can cost a fee, which you see first."

    /** The least a card can be asked for, and the most, in dollars. */
    private const val LOWEST = 0.5
    private const val HIGHEST = 999_999.99
    private val ABOUT_CARD = setOf("CARD_REQUIRED", "CARD_EXPIRED", "CARD_ENDS_FIRST", "CARD_CHANGED", "CARD_NEEDS_YOU")

    /** An answer that didn't go because of the card: another one is chosen next. */
    fun isAboutCard(code: String?): Boolean = code in ABOUT_CARD

    /** Dollars as they were typed: 0 for a free visit, null for what is no price. */
    fun amount(typed: String): Double? = typed.toBigDecimalOrNull()?.toDouble()?.takeIf { it == 0.0 || it in LOWEST..HIGHEST }

    /** "Visa ending in 4242", as the server names it. */
    fun name(card: PaymentMethod): String = card.label.replace(" •• ", " ending in ").replace("Amex ", "American Express ")

    /** When the money is held and when it is charged, said before every press that leads there. [once]: "when Sam says yes", [NOW]. */
    fun held(
        terms: VisitTermsDto,
        card: VisitCardDto?,
        once: String,
    ): String {
        val money = "${VisitWords.price(terms.price)} is held on ${card?.name ?: "your card"}"
        val first =
            when (isHeldAtOnce(terms, card)) {
                true -> "$money $once."
                false -> "Nothing is held $once. $money the day before the visit."
                null -> "$money $once. For a visit further ahead it is held the day before."
            }
        return "$first $CHARGED $CALLED_OFF"
    }

    /** Once both said yes: "Hold $65 and book Sam". */
    fun book(
        name: String,
        terms: VisitTermsDto,
        card: VisitCardDto?,
    ): String = if (isHeldAtOnce(terms, card) == false) "Book $name" else "Hold ${VisitWords.price(terms.price)} and book $name"

    /** Whether the card is still good once the visit is over and paid. */
    fun lasts(
        card: VisitCardDto,
        terms: VisitTermsDto,
    ): Boolean {
        val last = gigInstant(card.goodUntil)
        val ends = terms.ends
        return last == null || ends == null || ends < last
    }

    /** Null: not known of this card. */
    private fun isHeldAtOnce(
        terms: VisitTermsDto,
        card: VisitCardDto?,
    ): Boolean? {
        val last = gigInstant(card?.heldAtOnceUntil)
        val ends = terms.ends
        return if (last == null || ends == null) null else ends <= last
    }

    private val VisitTermsDto.ends: Instant?
        get() = gigInstant(start)?.plus(Duration.ofMinutes((minutes ?: 0).toLong()))
}

/** The same card can't do it, or it is gone. */
internal val VisitRequestDto.needsAnotherCard: Boolean
    get() {
        val now = card
        return unpaid?.anotherCard == true || now == null || now.expired || !VisitMoneyWords.lasts(now, agreedTime.terms)
    }

/** Both said yes: one time and one price are left. */
internal val VisitRequestDto.isAgreed: Boolean get() = state in setOf("holding", "unpaid", "not_paid")

/** Null at every other step. */
internal fun VisitRequestDto.moneyStanding(): VisitStanding? =
    when (state) {
        "holding" -> VisitStanding("Not booked yet", if (isHelpers) waitsForMoney("held yet") else asksBank(), DealTone.Info)
        "unpaid" -> VisitStanding("Not booked yet", if (isHelpers) waitsForMoney("held") else whyUnpaid(), DealTone.Warn)
        "not_paid" -> {
            val then = if (isHelpers) "${agreedTime.whenWords} is free again." else "You can ask again."
            VisitStanding("Nobody is booked", "The money wasn’t held in time. $then")
        }
        else -> null
    }

/** The same in a list, where nothing follows it. */
internal fun VisitRequestDto.listTitle(): String =
    when (state) {
        "holding" -> "Not booked yet: ${if (isHelpers) "the money isn’t held" else "we’re asking your bank"}"
        "unpaid" -> "Not booked yet: the money isn’t held${if (isHelpers) "" else ". You have until $until"}"
        "not_paid" -> "Nobody is booked: the money wasn’t held in time"
        else -> standing().title
    }

/** The helper's suggestion alone goes, and what was asked stays; else the request ends. */
internal val VisitRequestDto.takesBackChange: Boolean get() = isHelpers && state == "suggested"

internal val VisitRequestDto.takeBackTitle: String
    get() =
        when {
            takesBackChange -> "Take back your suggestion?"
            isHelpers -> "Take back your yes?"
            else -> "Take back this request?"
        }

internal val VisitRequestDto.takeBackLine: String
    get() =
        when {
            takesBackChange -> "While there is time you can still say yes or no to what was asked."
            state == "unpaid" -> "This request ends, and nobody is booked. $otherName is told."
            else -> "Nothing is booked, and $otherName is told."
        }

private fun VisitRequestDto.asksBank(): String =
    "You both said yes. We’re asking your bank to hold ${agreedTime.price}. This can take a few minutes."

private fun waitsForMoney(held: String): String =
    "You both said yes, but the money isn’t $held. Please don’t set off. We’ll tell you when it is."

/** The server's own sentence, and how long there is to do something about it. */
private fun VisitRequestDto.whyUnpaid(): String {
    val why = unpaid?.line ?: "The money isn’t held."
    return if ("pay" in can) "$why You have until $until." else why
}
