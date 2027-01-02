package app.pantopus.android.ui.screens.crewday.visit

import app.pantopus.android.data.api.models.crewday.CrewDayPayDto
import app.pantopus.android.data.api.models.crewday.CrewDayTryDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.tried

/** The taps that take money, each with the last part of its address, by which the server says that it takes a number. */
internal enum class CrewDayPayTap(
    val address: String,
) {
    Pay("pay"),
    LooksGood("looks-good"),

    /** A yes to a lower price, or to the work put right. */
    Settle("problem-answer"),
    Extra("extra-answer"),

    /** Another card, for a hold or for a payment that failed. */
    Card("card"),

    /** The yes to the day the crew agreed to, and one of the crew's dates: each can hold the card anew. */
    AskAnswer("ask-answer"),
    NewDate("new-date"),

    /** The yes to another open day of the same crew. */
    Instead("instead"),

    /** The word after the bank's own page has closed. It can take the payment that was approved. Its note is written before that page opens. */
    Check("card-check"),
}

/** The word after the bank's page never reached the server, which has closed its number now: whether it was approved isn't said yet. */
internal fun CrewDayPayNote.neverChecked(answer: NetworkResult<CrewDayVisitResponse>): Boolean =
    kind == CrewDayPayTap.Check.name && ofMine(answer)?.outcome == "void"

internal fun CrewDayVisitDto.numbers(tap: CrewDayPayTap): Boolean = tries.orEmpty().contains(tap.address)

/** What the server says of the very tap in this note; null where it says nothing of it. */
internal fun CrewDayPayNote.ofMine(answer: NetworkResult<CrewDayVisitResponse>): CrewDayTryDto? = answer.tried?.takeIf { it.id == tryId }

/** A tap that takes money, by its name, and what it said yes to. A hold's other card names [HOLD]: it isn't for a payment that failed. */
internal data class CrewDayAsked(
    val tap: String?,
    val to: String? = null,
) {
    /** It may have been the yes to that very offer or extra work. Also where nobody can say any more which tap it was. */
    fun mayBeYesTo(
        what: CrewDayPayTap,
        id: String?,
    ): Boolean {
        val known = CrewDayPayTap.entries.firstOrNull { it.name == tap && it != CrewDayPayTap.Check } ?: return true
        return known == what && (to == null || to == id)
    }
}

internal const val HOLD = "hold"

internal const val CARD_STATUS_TEXT = "We can't confirm this card change. Check the visit before doing anything else."

/** Another card that went out with a number: only what the server says of that very number ends it. Without one the older rules stay. */
internal val CrewDayPayNote.strictCard: Boolean get() = tryId != null && kind == CrewDayPayTap.Card.name

private const val REQUEST_TIMEOUT = 408
private const val RATE_LIMITED = 429

// Only the direct reply to a new, numbered consent can offer a typed replacement. Never a later lookup.
private val CARD_STATUS_CODES = setOf("CARD_STATUS_ONLY", "TRY_ASKED", "WALLET_NOT_HERE")
private val CARD_OUTCOMES = setOf("paid", "held", "done", "declined", "refused", "needs_bank", "void")

private val CrewDayTryDto.completeCardResult: Boolean get() = known && again != null && outcome in CARD_OUTCOMES

/** Nobody can say from this what became of a card: no answer, a broken one, or one from before the server looked at it. */
internal val NetworkError.missingCardReply: Boolean
    get() = gotNoAnswer || code == REQUEST_TIMEOUT || code == RATE_LIMITED

/** Closing a duplicate doesn't settle the original change. No later payment or hold identifies that change. */
internal fun CrewDayPayNote.onlyCardStatus(answer: NetworkResult<CrewDayVisitResponse>): Boolean {
    if (!strictCard) return false
    val error = (answer as? NetworkResult.Failure)?.error
    if (error?.crewDayCode in CARD_STATUS_CODES || error?.missingCardReply == true) return true
    val mine = ofMine(answer)
    return mine?.completeCardResult != true || (mine.outcome == "refused" && mine.again == false)
}

/** Whether [answer] ends the tap in this note: with a number only by what it says of that number, without one by any answer. */
internal fun CrewDayPayNote.isOver(answer: NetworkResult<CrewDayVisitResponse>): Boolean =
    when {
        strictCard -> ofMine(answer)?.completeCardResult == true
        tryId != null -> ofMine(answer)?.known == true
        answer !is NetworkResult.Failure -> true
        // Too busy or too slow to look at it is no answer to a payment either.
        isPlainPay -> !answer.error.missingCardReply
        else -> !answer.error.gotNoAnswer
    }

private val CrewDayPayNote.tap: CrewDayPayTap? get() = CrewDayPayTap.entries.firstOrNull { it.name == kind }

/** A payment of finished work that went out without a number. */
internal val CrewDayPayNote.isPlainPay: Boolean get() = tryId == null && (tap == CrewDayPayTap.Pay || tap == CrewDayPayTap.Card)

/** Without a number, and it may have taken the payment: only the server's word on the visit ends it, never a press. */
internal val CrewDayPayNote.waitsForWord: Boolean get() = tryId == null && tap in PAYS

private val PAYS = setOf(CrewDayPayTap.Pay, CrewDayPayTap.Card, CrewDayPayTap.LooksGood, CrewDayPayTap.Settle, CrewDayPayTap.Extra)

/**
 * Whether this visit, read after the tap in [note] was over on its way, says that nothing of it is left. That a failed payment is asked for again,
 * or that its button is there, never says it: only that no payment is open, or that the bank still waits for the home to approve this very one,
 * or has that yes. Then the same "Pay" finishes it, on a new press: the server looks for the bank's yes before it asks a card.
 * "Pay" is only there for a failed payment, and the server keeps it failed while a card is asked: any other state is the end of that tap too.
 */
internal fun CrewDayVisitDto.endsPlain(note: CrewDayPayNote): Boolean {
    val tap = note.tap
    return when {
        note.tryId != null || tap == null -> false
        noPaymentOpen == true -> true
        status == PAYMENT_FAILED -> note.isPlainPay && (paymentNeedsApproval == true || paymentApproved == true) && pay != null
        else -> tap == CrewDayPayTap.Pay || !offers(tap)
    }
}

private fun CrewDayVisitDto.offers(tap: CrewDayPayTap): Boolean =
    when (tap) {
        CrewDayPayTap.Pay, CrewDayPayTap.Card -> pay != null || waitsForCard
        CrewDayPayTap.LooksGood -> actions.any { it.key == "looks_good" }
        CrewDayPayTap.Settle -> problem?.can?.answer == true
        CrewDayPayTap.Extra -> actions.any { it.key == "approve_extra" }
        CrewDayPayTap.AskAnswer -> asks.any { it.holdsCard }
        CrewDayPayTap.NewDate -> actions.any { it.key == "pick_date" }
        CrewDayPayTap.Instead -> otherDays.isNotEmpty()
        CrewDayPayTap.Check -> offersPaying
    }

internal val NetworkError.gotNoAnswer: Boolean get() = code.let { it == null || it >= SERVER_FAULT }

internal const val SERVER_FAULT = 500

internal const val PAYMENT_FAILED = "payment_failed"

/** Its hold or payment failed. The quiet "Use another card" beside extra work isn't that. */
internal val CrewDayVisitDto.waitsForCard: Boolean get() = actions.any { it.key == "fix_card" && it.style == "primary" }

/** It was paid, also where the money went back since: no tap from before can take any more. */
internal val CrewDayVisitDto.isPaid: Boolean get() = status == "paid" || status == "refunded"

/** Payment for completed work stays due even when new paid visits are closed. A walk-up must already have joined. */
private val CrewDayVisitDto.canReviewCard: Boolean
    get() =
        when (status) {
            "payment_failed" -> walkUp == null || walkUp?.state == "joined"
            "booked", "on_the_way" -> paidRoutes?.open != false && walkUp == null
            else -> false
        }

private val CrewDayVisitDto.offersReplacement: Boolean
    get() =
        canReviewCard && !bankWaiting && numbers(CrewDayPayTap.Card) &&
            actions.singleOrNull { it.key == "fix_card" } != null && (cardTerms?.totalCents ?: 0) > 0 &&
            (day.viewer == null || day.viewer?.role == "household")

/** The same card action must still be offered, on the same terms, after the refusal. */
internal fun CrewDayVisitDto.canReplaceCardFrom(before: CrewDayVisitDto): Boolean =
    before.offersReplacement && offersReplacement && id == before.id && day.id.isNotBlank() && day.id == before.day.id &&
        visit.startsAt == before.visit.startsAt && visit.endsAt == before.visit.endsAt && visit.off == before.visit.off &&
        day.viewer?.role == before.day.viewer?.role && status == before.status && walkUp?.state == before.walkUp?.state &&
        actions.singleOrNull { it.key == "fix_card" } == before.actions.singleOrNull { it.key == "fix_card" } &&
        cardTerms == before.cardTerms &&
        agreement == before.agreement && approvalTerms() == before.approvalTerms()

/** Whether a yes to what stood on [before] may go out once more: nothing was paid, held, moved or agreed anew since. */
internal fun CrewDayVisitDto.standsAs(before: CrewDayVisitDto): Boolean =
    id == before.id && !isPaid && status == before.status && waitsForCard == before.waitsForCard && bankWaiting == before.bankWaiting &&
        visit.startsAt == before.visit.startsAt && visit.endsAt == before.visit.endsAt && cardTerms == before.cardTerms &&
        agreement == before.agreement && pay == before.pay && approvalTerms() == before.approvalTerms()

/**
 * The visit still waits for the very card the bank's page was opened for, by the server's code for it ([about]). Another one may have been
 * given meanwhile, from another phone. Without a code, then or now, nobody can tell: that never counts as the same.
 */
internal fun CrewDayVisitDto.asksFor(about: String?): Boolean = about != null && !isPaid && cardTerms?.shown == about

/** It still asks for the very card and sum the bank said yes to: neither paid nor held, and no other card given since. */
internal fun CrewDayVisitDto.waitsOn(approved: CrewDayApproved): Boolean =
    offersPaying && asksFor(approved.about) && cardTerms?.totalCents == approved.cents

/** Its bank still waits for the home, for the same card and the same sum as on [before], with the same words as beside the button. */
internal fun CrewDayVisitDto.stillAsks(
    before: CrewDayVisitDto,
    shown: CrewDayPayDto,
): Boolean {
    val waits = status == PAYMENT_FAILED && paymentNeedsApproval == true && bankWaiting != true
    return waits && pay == shown && cardTerms?.shown == before.cardTerms?.shown
}

/** The card is held for a visit still ahead. Else the work is done, and it is paid now. */
internal val CrewDayVisitDto.holdsAhead: Boolean get() = status != "payment_failed"

/**
 * What finishing may hold or take now. A hold is what the bank was asked for. A payment after the work can have an extra in it that the
 * bank's own page didn't show, so there it is the server's sum for the payment. Null: nobody can name it, and nothing offers it.
 */
internal fun CrewDayVisitDto.sumToFinish(approved: CrewDayApproved): Int? = if (holdsAhead) approved.cents else pay?.totalCents

/** A word that got no answer may have taken the payment or held the card already: then no other card is offered beside it. */
internal fun CrewDayVisitDto.finishesAlone(approved: CrewDayApproved): Boolean = !approved.answered && sumToFinish(approved) != null

/** Everything an approval of the bank came with: the card's code and sum, the sums agreed and waiting, and extra work. Null: never the same. */
internal fun CrewDayVisitDto.approvalTerms(): List<Any?>? {
    val card = cardTerms?.takeUnless { isPaid } ?: return null
    return listOf(
        card.shown,
        card.totalCents,
        card.text,
        agreement?.cardText,
        agreement?.totalCents,
        pay,
        extra?.let { listOf(it.id, it.totalCents, it.additionalCents) },
    )
}
