@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.pay

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.GuestClaimDto
import app.pantopus.android.data.api.models.businesses.GuestClaimPreviewDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.receipts.GuestClaimRepository
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.MoneyCard
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import javax.inject.Inject

/** Where saving a receipt to the account has got to. */
sealed interface ClaimReceiptPhase {
    data object Loading : ClaimReceiptPhase

    data class Ready(val preview: GuestClaimPreviewDto) : ClaimReceiptPhase

    data class Saved(val answer: GuestClaimDto) : ClaimReceiptPhase

    /** It can't be saved, and why; [canRetry] when asking again could help. */
    data class Refused(val message: String, val canRetry: Boolean) : ClaimReceiptPhase
}

data class ClaimReceiptUi(
    val phase: ClaimReceiptPhase = ClaimReceiptPhase.Loading,
    val saving: Boolean = false,
    /** Whose account it goes to: more than one person signs in on a shared phone. */
    val account: String = "your account",
)

/**
 * "Save to Pantopus" from a receipt someone paid without an account (`/claim-receipt?t=…`). Signed out, the link waits
 * through sign-in or sign-up; then this shows what it is and whose account it goes to, and saves it on one tap. Saving
 * can't be undone, so it is never done on its own.
 */
@HiltViewModel
class ClaimReceiptViewModel
    @Inject
    constructor(
        private val repo: GuestClaimRepository,
        auth: AuthRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val token: String = savedStateHandle.get<String>(PayRoutes.ARG_TOKEN).orEmpty()

        private val _ui =
            MutableStateFlow(
                ClaimReceiptUi(
                    account =
                        (auth.state.value as? AuthRepository.State.SignedIn)?.user?.email?.takeIf { it.isNotBlank() } ?: "your account",
                ),
            )
        val ui: StateFlow<ClaimReceiptUi> = _ui.asStateFlow()

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(phase = ClaimReceiptPhase.Loading) }
            viewModelScope.launch {
                when (val result = repo.preview(token)) {
                    is NetworkResult.Success ->
                        // Theirs already, or someone else's: only asking says which, and it can't be saved twice.
                        if (result.data.status == CLAIMED) save() else _ui.update { it.copy(phase = ClaimReceiptPhase.Ready(result.data)) }
                    is NetworkResult.Failure -> refuse(result.error)
                }
            }
        }

        fun save() {
            if (_ui.value.saving) return
            _ui.update { it.copy(saving = true) }
            viewModelScope.launch {
                when (val result = repo.claim(token)) {
                    is NetworkResult.Success -> _ui.update { it.copy(saving = false, phase = ClaimReceiptPhase.Saved(result.data)) }
                    is NetworkResult.Failure -> refuse(result.error)
                }
            }
        }

        private fun refuse(error: NetworkError) {
            val code = if (error == NetworkError.NotFound) "CLAIM_INVALID" else error.publicCode
            val words = REFUSALS[code]
            _ui.update {
                it.copy(
                    saving = false,
                    phase =
                        ClaimReceiptPhase.Refused(
                            message = words ?: "Couldn't save this. Check your connection and try again.",
                            canRetry = words == null || code in PASSING,
                        ),
                )
            }
        }

        private companion object {
            const val CLAIMED = "claimed"

            /** Refusals that may be over in a moment. */
            val PASSING = setOf("PAYMENT_NOT_COMPLETE", "REFUND_IN_PROGRESS")
            val REFUSALS =
                mapOf(
                    "CLAIM_INVALID" to "This link isn't one of ours, or part of it is missing.",
                    "CLAIM_EXPIRED" to "This link has run out. Open the newer one in your receipt email.",
                    "ALREADY_CLAIMED" to "Someone else has already saved this receipt to their account.",
                    "PAYMENT_NOT_COMPLETE" to "This payment hasn't gone through yet. Try again in a moment.",
                    "ALREADY_IN_PLAN" to "You already have your own place in this plan.",
                    "REFUND_IN_PROGRESS" to "A refund is going through. Try again in a minute.",
                    "OWN_BUSINESS" to "This was paid to a business you work for, so it can't go to your account.",
                )
        }
    }

/** The code in a public route's refusal, `{ error: <CODE>, message }`. */
private val NetworkError.publicCode: String?
    get() {
        val body =
            when (this) {
                is NetworkError.ClientError -> body
                is NetworkError.Server -> body
                is NetworkError.Forbidden -> body
                else -> null
            } ?: return null
        val json = runCatching { JSONObject(body) }.getOrNull() ?: return null
        return json.optString("code").ifBlank { json.optString("error") }.takeIf { it.isNotBlank() }
    }

@Composable
fun ClaimReceiptScreen(
    onBack: () -> Unit,
    onOpenLink: (String) -> Unit,
    viewModel: ClaimReceiptViewModel = hiltViewModel(),
    review: BusinessReviewViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("claimReceipt")) {
        ContentDetailTopBar(title = "Your receipt", onBack = onBack)
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            when (val phase = ui.phase) {
                ClaimReceiptPhase.Loading -> {
                    Shimmer(width = 328.dp, height = 150.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                    Shimmer(width = 328.dp, height = 50.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                }
                is ClaimReceiptPhase.Ready -> {
                    Paper(phase.preview)
                    Words("It goes to ${ui.account}, with your other receipts. You can review the business too.")
                    PrimaryButton(
                        title = "Save to Pantopus",
                        onClick = viewModel::save,
                        isLoading = ui.saving,
                        modifier = Modifier.fillMaxWidth().testTag("claimReceipt.save"),
                    )
                }
                is ClaimReceiptPhase.Saved -> Saved(phase.answer, review, onOpenLink)
                is ClaimReceiptPhase.Refused -> {
                    PantopusIconImage(
                        icon = PantopusIcon.AlertCircle,
                        contentDescription = null,
                        size = 44.dp,
                        tint = PantopusColors.warning,
                    )
                    Words(phase.message, modifier = Modifier.testTag("claimReceipt.refused"))
                    if (phase.canRetry) PrimaryButton(title = "Try again", onClick = viewModel::load, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
    BusinessReviewSheetHost(review)
}

/** What was paid, and to whom. */
@Composable
private fun Paper(preview: GuestClaimPreviewDto) {
    MoneyCard {
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(icon = PantopusIcon.ReceiptText, contentDescription = null, size = 32.dp, tint = PantopusColors.primary600)
            preview.amountText?.let { Text(it, color = PantopusColors.appText, fontSize = 26.sp, fontWeight = FontWeight.ExtraBold) }
            preview.business?.name?.let { Text(it, color = PantopusColors.appText, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
            val rest = listOfNotNull(preview.title, preview.paidText).filter { it.isNotBlank() }.joinToString(" · ")
            if (rest.isNotBlank()) Words(rest)
        }
    }
}

@Composable
private fun Saved(
    answer: GuestClaimDto,
    review: BusinessReviewViewModel,
    onOpenLink: (String) -> Unit,
) {
    PantopusIconImage(icon = PantopusIcon.CheckCircle, contentDescription = null, size = 48.dp, tint = PantopusColors.success)
    Text(
        answer.text ?: "Saved to Pantopus.",
        color = PantopusColors.appText,
        fontSize = 20.sp,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.testTag("claimReceipt.saved"),
    )
    Words("It's in Orders, bookings & rewards, in the side menu, under Receipts.")
    ReviewAsk(review, answer.business?.id, answer.business?.name, answer.review)
    answer.link?.let { link ->
        PrimaryButton(title = "Open it", onClick = { onOpenLink(link) }, modifier = Modifier.fillMaxWidth().testTag("claimReceipt.open"))
    }
}

@Composable
private fun Words(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text, color = PantopusColors.appTextSecondary, fontSize = 14.sp, textAlign = TextAlign.Center, modifier = modifier)
}
