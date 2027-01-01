package app.pantopus.android.ui.screens.homes.residencyreview

import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import app.pantopus.android.data.homes.HomeResidencyCurrentReview
import app.pantopus.android.data.homes.HomeResidencyDecision
import app.pantopus.android.data.homes.HomeResidencyReviewRole
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** The first name to speak of somebody by; null when the server gave none. */
internal fun firstName(claimant: String?): String? = claimant?.trim()?.substringBefore(' ')?.takeIf { it.isNotEmpty() }

/** Who asks, what they say, and what they see of this home now, in the website's words; the dates wait under "Details". */
@Composable
internal fun HomeResidencyReviewCurrent(
    review: HomeResidencyCurrentReview,
    claimant: String?,
    recovering: Boolean,
) {
    val address = (review.claim["claimed_address"] as? String)?.takeIf(String::isNotBlank)
    Text(livesHere(review.claim["claimed_role"]) + (address?.let { ", at $it." } ?: "."))
    if (review.status != "pending") Text(claimStatus(review.status), Modifier.testTag("homeResidencyReview.claimStatus"))
    (review.claim["review_note"] as? String)?.takeIf(String::isNotEmpty)?.let { Text("Note: $it") }
    Text(seesNow(review, firstName(claimant)), Modifier.testTag("homeResidencyReview.access"), fontWeight = FontWeight.Medium)
    HomeResidencyReviewDetails(review)
    if (recovering) {
        Text("Above is how the request looks now. Your saved answer is below.", style = MaterialTheme.typography.bodySmall)
    }
    HorizontalDivider()
}

@Composable
private fun HomeResidencyReviewDetails(review: HomeResidencyCurrentReview) {
    val occupancy = review.occupancy ?: return
    val dates = MEMBERSHIP_DATES.filterKeys { occupancy[it] != null }
    val age = occupancy["age_band"]
    if (dates.isEmpty() && age == null) return
    var open by remember(review.claimId) { mutableStateOf(false) }
    TextButton(onClick = { open = !open }, modifier = Modifier.testTag("homeResidencyReview.details")) {
        Text(if (open) "Hide details" else "Details")
    }
    if (!open) return
    Text("Verification: ${verificationLabel(review)}", style = MaterialTheme.typography.bodySmall)
    age?.let { Text("Age group: ${words(it)}", style = MaterialTheme.typography.bodySmall) }
    dates.forEach { (key, title) -> Text("$title: ${residencyReviewDate(occupancy[key])}", style = MaterialTheme.typography.bodySmall) }
}

@Composable
internal fun HomeResidencyReviewRecovery(
    state: HomeResidencyReviewUiState,
    viewModel: HomeResidencyReviewViewModel,
) {
    val pending = state.pending ?: return
    val body = viewModel.codec.objectFrom(pending.requestJson)
    val receipt = state.receiptJson?.let(viewModel.codec::objectFrom)
    val them = firstName(state.claimant) ?: "them"
    val letsIn = pending.action == HomeResidencyDecision.Approve
    Text(
        when {
            receipt == null -> "Check your last answer"
            letsIn -> "You let $them in"
            else -> "You said no to $them"
        },
        style = MaterialTheme.typography.titleMedium,
    )
    if (receipt == null) Text("You chose: ${if (letsIn) "Let $them in" else "Say no"}")
    HomeResidencyReviewRole.entries.firstOrNull { it.wire == body["proposed_role"] }?.let { Text("Role: ${it.title}") }
    (body["reason"] as? String)?.takeIf(String::isNotEmpty)?.let { Text("Reason: $it") }
    if (receipt != null) {
        Text("Saved ${residencyReviewDate(receipt["created_at"])}")
    } else {
        Text(
            "We couldn’t confirm your answer went through. Try again; it won’t be applied twice.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
    if (viewModel.recoveringAnotherClaim) Text("Finish this before you answer another request.")
    if (state.canRetry) {
        TextButton(onClick = viewModel::retry, modifier = Modifier.testTag("homeResidencyReview.retry")) {
            Text(if (receipt != null) "Save again" else "Try again")
        }
    }
    if (state.canAcknowledge) {
        TextButton(onClick = viewModel::acknowledge, modifier = Modifier.testTag("homeResidencyReview.acknowledge")) {
            Text(if (pending.receiptJson != null) "Done" else "Start over")
        }
    }
}

private fun words(value: Any?): String = (value as? String ?: "Not given").replace('_', ' ')

private fun claimStatus(value: Any?): String =
    when (value) {
        "pending" -> "Waiting for your decision"
        "verified" -> "Approved"
        "rejected" -> "Rejected"
        else -> words(value)
    }

private fun livesHere(value: Any?): String =
    when (value) {
        "renter", "tenant" -> "Says they rent here"
        "household", "member" -> "Says they live here with you"
        else -> "Didn’t say how they live here"
    }

/** What they can see of this home now. A request that waits, or was turned down, keeps a row that opens nothing. */
private fun seesNow(
    review: HomeResidencyCurrentReview,
    name: String?,
): String {
    val occupancy = review.occupancy
    val who = name ?: "They"
    val verb = if (name == null) "are" else "is"
    val role = roleLabel(occupancy?.get("role_base") ?: occupancy?.get("role")).lowercase()
    return when {
        review.isMember -> "$who $verb already in this household, as $role."
        review.onProbation ->
            "Nobody answered in 7 days, so ${name ?: "they"} $verb on probation: household records stay private until you decide."
        review.provedByMail ->
            "$who proved this address by mail and $verb waiting for the review time to pass. Household records stay private until then."
        else -> "$who can’t see anything in this home yet."
    }
}

/** In the household already: a request beside that changes nothing they have. */
internal val HomeResidencyCurrentReview.isMember: Boolean
    get() = occupancy?.get("is_active") == true && occupancy?.get("verification_status") == "verified"

private fun roleLabel(value: Any?): String = HomeResidencyReviewRole.entries.firstOrNull { it.wire == value }?.title ?: words(value)

private fun verificationLabel(review: HomeResidencyCurrentReview): String {
    if (review.onProbation) return "On probation (nobody answered their request in 7 days)"
    val value = review.occupancy?.get("verification_status")
    return when (value) {
        "verified" -> "Verified"
        "pending_approval" -> "Waiting for approval"
        "pending_postcard" -> "Waiting for a postcard"
        "provisional_bootstrap", "provisional" -> "Provisional"
        "moved_out" -> "Left this home"
        "inactive" -> "Removed"
        "suspended_challenged" -> "Suspended after a household no"
        else -> words(value)
    }
}

private fun residencyReviewDate(value: Any?): String =
    if (value == null) {
        "Not set"
    } else {
        runCatching {
            Instant.parse(
                value as String,
            ).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT))
        }.getOrDefault("Unavailable")
    }

private val MEMBERSHIP_DATES =
    linkedMapOf(
        "start_at" to "Membership starts",
        "end_at" to "Membership ends",
        "access_start_at" to "Access starts",
        "access_end_at" to "Access ends",
        "verification_expires_at" to "Verification expires",
    )
