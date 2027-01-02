package app.pantopus.android.ui.screens.gigs.again

import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.ui.screens.deals.DealTone

/*
 * The steps of a private visit with a price, once both said yes and the money decides. This version can't pay for one: it says
 * where such a request stands, and lets go of it. The website and the iPhone say the same.
 */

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

/** The server's own sentence, and that this version can't do it. */
private fun VisitRequestDto.whyUnpaid(): String {
    val why = unpaid?.line ?: "The money isn’t held."
    return if ("pay" in can) "$why Open the latest version of Pantopus to do this. You have until $until." else why
}
