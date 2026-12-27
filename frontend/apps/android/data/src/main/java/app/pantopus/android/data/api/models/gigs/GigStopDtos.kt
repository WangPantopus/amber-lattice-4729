package app.pantopus.android.data.api.models.gigs

import app.pantopus.android.data.api.models.deals.PrivateReasonsDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class GigStopTerms(
    val gigId: String,
    val ownerId: String,
    val workerId: String?,
    val paymentId: String?,
    val amountCents: Int,
    val currency: String,
    val gigStatus: String,
    val acceptedAt: String?,
    val acceptedBidId: String?,
    val policy: String,
    val policyFeeCents: Int,
)

/** Only these nonsecret original command fields are persisted. */
@JsonClass(generateAdapter = true)
data class GigStopRequest(
    val requestId: String,
    val gigId: String,
    val actorId: String,
    val action: String,
    val terms: GigStopTerms,
    val reason: String?,
    val rollbackMode: String?,
    val financialAction: String,
    val reasonNoteHash: String? = null,
    /** Kept here for a retry, which has to ask the same; the server's own copy of a request never has it. */
    val askAboutFee: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class GigStopCommand(
    val requestId: String,
    val action: String,
    val expectedActorId: String,
    val expectedSessionScope: String,
    val expectedTerms: GigStopTerms,
    val reason: String?,
    val rollbackMode: String?,
    val reasonNoteHash: String? = null,
    /** Somebody looks at the late fee before it is charged. Only sent where the server offered it. */
    val askAboutFee: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class GigStopPreview(
    val actorId: String,
    val sessionScope: String,
    val action: String,
    val terms: GigStopTerms,
    val eligible: Boolean,
    val unavailableReason: String?,
    val financialAction: String,
    val activeRequestId: String?,
    /** What the other person of the task is told, as the server lists it for this action. */
    val reasons: List<GigStopReason>? = null,
    /** What only Pantopus reads. */
    @Json(name = "private_reasons") val privateReasons: PrivateReasonsDto? = null,
    /** Whether one has to be chosen; a server from before asks for one always. */
    @Json(name = "reason_needed") val reasonNeeded: Boolean? = null,
    /** It would count as a late cancellation, with the chosen reason. */
    @Json(name = "late_line") val lateLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class GigStopReason(val key: String, val label: String)

/** What a private reason means for the late fee (docs/product/deal-agent/09-commitment-contract.md, section 11.2). */
@JsonClass(generateAdapter = true)
data class GigStopFeeDto(
    val waived: Boolean = false,
    val line: String = "",
    /** Where the fee stays, and a person can look at it. */
    val ask: GigStopFeeAskDto? = null,
)

@JsonClass(generateAdapter = true)
data class GigStopFeeAskDto(val label: String, val line: String = "")

/** What became of a fee somebody was asked to look at: "open", "waived" or "charged". For whoever asked, alone. */
@JsonClass(generateAdapter = true)
data class GigStopFeeReview(val state: String, val line: String = "")

@JsonClass(generateAdapter = true)
data class GigStopReceipt(
    val requestId: String,
    val gigId: String,
    val paymentId: String?,
    val ownerId: String,
    val workerId: String?,
    val amountCents: Int,
    val currency: String,
    val action: String,
    val gigStatus: String,
    val financialStatus: String,
    /** Fee requests only: the charged fee and the released rest of the hold. */
    val feeStatus: String? = null,
    val feeCents: Int? = null,
    val releasedCents: Int? = null,
    val feeReason: String? = null,
)

@JsonClass(generateAdapter = true)
data class GigStopProgress(
    val actorId: String,
    val sessionScope: String,
    val requestId: String,
    val action: String,
    val status: String,
    val financialStatus: String,
    val canRetry: Boolean,
    val request: GigStopRequest,
    val receipt: GigStopReceipt?,
    val feeReview: GigStopFeeReview? = null,
)

@JsonClass(generateAdapter = true)
data class GigStopConflict(val code: String? = null, val activeRequestId: String? = null)
