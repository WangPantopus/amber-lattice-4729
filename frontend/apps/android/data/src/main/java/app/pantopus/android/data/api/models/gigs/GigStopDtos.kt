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
)

@JsonClass(generateAdapter = true)
data class GigStopReason(val key: String, val label: String)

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
)

@JsonClass(generateAdapter = true)
data class GigStopConflict(val code: String? = null, val activeRequestId: String? = null)
