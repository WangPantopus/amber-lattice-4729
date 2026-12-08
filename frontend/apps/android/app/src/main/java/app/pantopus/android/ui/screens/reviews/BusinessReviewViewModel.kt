package app.pantopus.android.ui.screens.reviews

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.reviews.ReviewEligibilityDto
import app.pantopus.android.data.api.models.reviews.ReviewableDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.reviews.ReviewsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The review being written. */
data class BusinessReviewDraft(
    val businessId: String,
    val about: ReviewableDto,
    val rating: Int = 0,
    val comment: String = "",
    val posting: Boolean = false,
    val error: String? = null,
)

/**
 * Reviewing a business one has paid (Wave C), on its page and in its chat: what the server says this person can review
 * there now, and the sheet that posts one. Any trouble finding out shows nothing at all.
 */
@HiltViewModel
class BusinessReviewViewModel
    @Inject
    constructor(
        private val reviews: ReviewsRepository,
    ) : ViewModel() {
        private val _eligibility = MutableStateFlow<ReviewEligibilityDto?>(null)
        val eligibility: StateFlow<ReviewEligibilityDto?> = _eligibility.asStateFlow()

        private val _draft = MutableStateFlow<BusinessReviewDraft?>(null)
        val draft: StateFlow<BusinessReviewDraft?> = _draft.asStateFlow()

        /** A review put away unposted, for the next time it's opened. */
        private var putAway: BusinessReviewDraft? = null

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private val _posted = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** A review of this business was saved here: its page reads its reviews again. */
        val posted: SharedFlow<String> = _posted.asSharedFlow()

        /** Asks what can be reviewed at the business now. Asking again keeps what is shown until it answers. */
        fun check(businessId: String) {
            if (businessId.isBlank()) return
            if (_eligibility.value?.businessId != businessId) _eligibility.value = null
            viewModelScope.launch {
                val result = reviews.eligible(businessId)
                _eligibility.value = (result as? NetworkResult.Success)?.data?.copy(businessId = businessId)
            }
        }

        fun open(
            about: ReviewableDto,
            stars: Int = 0,
        ) {
            val businessId = _eligibility.value?.businessId ?: return
            val kept = (_draft.value ?: putAway)?.takeIf { it.about.post == about.post }
            val draft = kept ?: BusinessReviewDraft(businessId, about)
            _draft.value = if (stars > 0) draft.copy(rating = stars) else draft
        }

        fun close() {
            val draft = _draft.value ?: return
            if (draft.posting) return
            putAway = draft.copy(error = null)
            _draft.value = null
        }

        fun setRating(value: Int) = _draft.update { it?.copy(rating = value, error = null) }

        fun setComment(value: String) = _draft.update { it?.copy(comment = value.take(MAX_COMMENT), error = null) }

        fun post() {
            val draft = _draft.value ?: return
            val post = draft.about.post ?: return
            if (draft.posting || draft.rating !in 1..MAX_STARS) return
            _draft.value = draft.copy(posting = true, error = null)
            viewModelScope.launch {
                when (val result = reviews.reviewBusiness(post, draft.rating, draft.comment.trim().ifEmpty { null })) {
                    is NetworkResult.Success -> finish(draft.businessId, "Thanks! Your review is posted.")
                    is NetworkResult.Failure -> {
                        val said = result.error.moneyMessage("Couldn't post your review. Try again.")
                        // It is in already, or can't be any more: the sheet has nothing left to do.
                        if (result.error.serverCode in CLOSED_CODES) {
                            finish(draft.businessId, said)
                        } else {
                            _draft.update { it?.copy(posting = false, error = said) }
                        }
                    }
                }
            }
        }

        private suspend fun finish(
            businessId: String,
            notice: String,
        ) {
            _draft.value = null
            putAway = null
            _eligibility.update { it?.copy(eligible = emptyList()) }
            _notices.emit(notice)
            _posted.emit(businessId)
            check(businessId)
        }

        private companion object {
            const val MAX_STARS = 5
            const val MAX_COMMENT = 2000
            val CLOSED_CODES =
                setOf(
                    "ALREADY_REVIEWED",
                    "REVIEWED_RECENTLY",
                    "OWN_BUSINESS",
                    "REVIEW_NOT_ALLOWED",
                    "REVIEW_NOT_FOUND",
                    "NOT_PAID",
                    "NOT_COMPLETED",
                    "REFUNDED",
                    "DISPUTED",
                    "REVIEW_CLOSED",
                )
        }
    }
