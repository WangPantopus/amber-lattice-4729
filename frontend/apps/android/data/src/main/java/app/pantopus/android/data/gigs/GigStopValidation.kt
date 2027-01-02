@file:Suppress("ComplexCondition", "MagicNumber")

package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.GigStopPreview
import app.pantopus.android.data.api.models.gigs.GigStopProgress
import app.pantopus.android.data.api.models.gigs.GigStopReceipt
import app.pantopus.android.data.api.models.gigs.GigStopRequest
import app.pantopus.android.data.api.models.gigs.GigStopTerms
import java.time.Instant

class GigStopScopeChanged : IllegalStateException("Your session or access changed. Reopen the task before continuing.")

object GigStopValidation {
    val actions = setOf("cancel", "reopen_bidding", "worker_release", "close")

    /** The helper's reason for leaving a job that was bigger than described, before the start (`worker_release` only). */
    const val BIGGER_THAN_DESCRIBED = "bigger_than_described"
    val reasons =
        listOf(
            "changed_plans",
            "found_someone_else",
            "too_expensive",
            "emergency",
            "other",
            "schedule_conflict",
            "unable_to_complete",
            "safety_concern",
            BIGGER_THAN_DESCRIBED,
        )

    /** The private reasons that can change a late fee. */
    val private = setOf("emergency", "safety_concern")
    private val financialStatuses =
        setOf(
            "none",
            "release_pending",
            "released",
            "refund_pending",
            "refunded",
            "fee_pending",
            "fee_charged",
            "fee_review",
            "needs_review",
        )
    private val uuid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")

    fun id(value: String?): Boolean = value != null && uuid.matches(value)

    private fun optionalId(value: String?): Boolean = value == null || id(value)

    fun terms(
        value: GigStopTerms,
        gigId: String,
    ): Boolean =
        id(gigId) && value.gigId == gigId && id(value.ownerId) && optionalId(value.workerId) && optionalId(value.paymentId) &&
            optionalId(value.acceptedBidId) && value.amountCents >= 0 && value.policyFeeCents >= 0 && value.currency == "usd" &&
            value.gigStatus.isNotBlank() && value.policy.isNotBlank() &&
            (value.acceptedAt == null || runCatching { Instant.parse(value.acceptedAt) }.isSuccess)

    fun request(
        value: GigStopRequest,
        gigId: String,
    ): Boolean =
        id(value.requestId) && value.gigId == gigId && id(value.actorId) && value.action in actions && terms(value.terms, gigId) &&
            (value.reason == null || value.reason in reasons) &&
            (value.reasonNoteHash == null || (value.reason == "other" && Regex("^[a-f0-9]{64}$").matches(value.reasonNoteHash))) &&
            (value.rollbackMode == null || (value.action == "reopen_bidding" && value.rollbackMode == "payment_setup_aborted")) &&
            value.financialAction in setOf("none", "release", "refund", "fee") && fee(value)

    /** Only an owner cancel with a policy fee charges it from the hold, and only that fee can be looked at. */
    private fun fee(value: GigStopRequest): Boolean =
        if (value.financialAction == "fee") value.action == "cancel" && value.terms.policyFeeCents > 0 else value.askAboutFee != true

    fun scope(
        actor: String,
        session: String,
        actorId: String,
        opening: String?,
    ) {
        if (actor != actorId || !Regex("^[a-f0-9]{64}$").matches(session) || (opening != null && session != opening)) {
            throw GigStopScopeChanged()
        }
    }

    fun preview(
        value: GigStopPreview,
        gigId: String,
        actorId: String,
        action: String,
        opening: String?,
    ) {
        scope(value.actorId, value.sessionScope, actorId, opening)
        check(
            terms(value.terms, gigId) && value.action == action && optionalId(value.activeRequestId) &&
                value.financialAction in setOf("none", "release", "refund", "review", "fee") &&
                (
                    !value.eligible ||
                        (value.financialAction != "review" && (value.financialAction == "fee") == (value.terms.policyFeeCents > 0))
                ),
        ) {
            "Task action details could not be verified. Check again before continuing."
        }
    }

    fun progress(
        value: GigStopProgress,
        gigId: String,
        actorId: String,
        requestId: String,
        opening: String?,
        expected: GigStopRequest? = null,
    ) {
        scope(value.actorId, value.sessionScope, actorId, opening)
        val saved = value.request
        check(
            request(saved, gigId) && value.requestId == requestId && saved.requestId == requestId && value.action == saved.action &&
                (expected == null || saved == expected.copy(askAboutFee = null)) &&
                value.status in setOf("pending", "needs_review", "completed") && value.financialStatus in financialStatuses &&
                (!value.canRetry || saved.actorId == actorId),
        ) { "The task action is not confirmed. Check its original request." }
        if (value.status != "completed") {
            check(value.receipt == null) { "The task action receipt is inconsistent." }
            return
        }
        completion(value, gigId, requestId, isTheirs = saved.actorId == actorId)
    }

    private fun completion(
        value: GigStopProgress,
        gigId: String,
        requestId: String,
        isTheirs: Boolean,
    ) {
        val saved = value.request
        val financial =
            if (saved.financialAction == "fee") {
                feeCompletion(value.receipt, saved, isTheirs)
            } else {
                mapOf("none" to "none", "release" to "released", "refund" to "refunded")[saved.financialAction]
            }
        // A visit that two people agreed on in private has nobody else to go to: without its helper it is cancelled, never open.
        val reopens = saved.action in setOf("reopen_bidding", "worker_release") && value.receipt?.gigStatus != "cancelled"
        val status = if (reopens) "open" else "cancelled"
        val receipt =
            GigStopReceipt(
                requestId, gigId, saved.terms.paymentId, saved.terms.ownerId, saved.terms.workerId,
                saved.terms.amountCents, "usd", saved.action, status, checkNotNull(financial) { "Completion is not confirmed." },
                feeStatus = value.receipt?.feeStatus.takeIf { saved.financialAction == "fee" },
                feeCents = value.receipt?.feeCents.takeIf { saved.financialAction == "fee" },
                releasedCents = value.receipt?.releasedCents.takeIf { saved.financialAction == "fee" },
                feeReason = value.receipt?.feeReason.takeIf { saved.financialAction == "fee" },
            )
        check(
            !value.canRetry && value.receipt == receipt && value.financialStatus == financial,
        ) { "Completion is not confirmed. Check the original request." }
    }

    /**
     * A fee request completes charged, or released with nothing charged: the hold was gone, or a private reason waived the fee.
     * Or somebody looks at the fee first, and the hold stays: whoever didn't ask for that reads nothing of a fee meanwhile.
     */
    private fun feeCompletion(
        receipt: GigStopReceipt?,
        saved: GigStopRequest,
        isTheirs: Boolean,
    ): String? {
        val fee = saved.terms.policyFeeCents
        return when {
            receipt == null -> null
            receipt.financialStatus == "fee_charged" && receipt.feeStatus == "charged" && receipt.feeCents == fee &&
                receipt.releasedCents == saved.terms.amountCents - fee -> "fee_charged"
            receipt.financialStatus == "released" && receipt.feeStatus == "not_charged" && receipt.feeCents == 0 -> "released"
            else -> feeStillOpen(receipt, fee, isTheirs)
        }
    }
}

/** Before somebody has looked at it: whoever asked reads that it is open, and nobody else reads anything of a fee. */
private fun feeStillOpen(
    receipt: GigStopReceipt,
    fee: Int,
    isTheirs: Boolean,
): String? =
    if (isTheirs) {
        "fee_review".takeIf {
            receipt.financialStatus == it && receipt.feeStatus == "open" && receipt.feeCents == fee && receipt.releasedCents == 0
        }
    } else {
        "none".takeIf { receipt.financialStatus == it && receipt.feeStatus == null }
    }
