package app.pantopus.android.ui.screens.reviews

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.reviews.ReviewEligibilityDto
import app.pantopus.android.data.api.models.reviews.ReviewableDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.reviews.REVIEW_ALREADY_REVIEWED
import app.pantopus.android.data.reviews.REVIEW_CLOSED_CODES
import app.pantopus.android.data.reviews.ReviewPhoto
import app.pantopus.android.data.reviews.ReviewPhotos
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.data.reviews.savedReviewId
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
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
    val photos: List<ReviewPhoto> = emptyList(),
    /** Photos being made ready. */
    val preparing: Int = 0,
    /** The saved review, when only its photos are still to add. */
    val savedId: String? = null,
    /** What is said once that review's photos are in or left out, when it isn't the usual thanks. */
    val savedNotice: String? = null,
    val posting: Boolean = false,
    val error: String? = null,
)

/** The stars and words of a review that was open when Android ended the app; its photos are picked again. */
private data class InterruptedReview(
    val businessId: String,
    val aboutId: String,
    val rating: Int,
    val comment: String,
)

/**
 * Reviewing a business one has paid (Wave C), on its page and in its chat: what the server says this person can review
 * there now, and the sheet that posts one. Any trouble finding out shows nothing at all. An open review's stars and
 * words outlive the app being ended under it (the photo picker is another app's screen).
 */
@HiltViewModel
class BusinessReviewViewModel
    @Inject
    constructor(
        private val reviews: ReviewsRepository,
        private val reviewPhotos: ReviewPhotos,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        private val _eligibility = MutableStateFlow<ReviewEligibilityDto?>(null)
        val eligibility: StateFlow<ReviewEligibilityDto?> = _eligibility.asStateFlow()

        private val _draft = MutableStateFlow<BusinessReviewDraft?>(null)
        val draft: StateFlow<BusinessReviewDraft?> = _draft.asStateFlow()

        /** A review put away unposted, for the next time it's opened. */
        private var putAway: BusinessReviewDraft? = null

        /** The review that was open when the app was ended: back up once the server lists it again. */
        private var interrupted: InterruptedReview? =
            saved.get<String>(KEY_ABOUT)?.let { aboutId ->
                InterruptedReview(saved[KEY_BUSINESS] ?: "", aboutId, saved[KEY_RATING] ?: 0, saved[KEY_COMMENT] ?: "")
            }

        /** Pictures being made ready; put away with the sheet, so none arrives on a later one. */
        private val preparingJobs = mutableListOf<Job>()

        private var checkJob: Job? = null

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private val _posted = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** A review of this business was saved here: its page reads its reviews again. */
        val posted: SharedFlow<String> = _posted.asSharedFlow()

        init {
            viewModelScope.launch { _draft.collect { keep(it) } }
        }

        /**
         * Asks what can be reviewed at the business now. Asking again keeps what is shown until it answers, and keeps it
         * when the ask fails. Only the newest ask is answered, so an older one's answer never lands on another business.
         */
        fun check(businessId: String) {
            if (businessId.isBlank()) return
            if (_eligibility.value?.businessId != businessId) _eligibility.value = null
            checkJob?.cancel()
            checkJob =
                viewModelScope.launch {
                    val result = reviews.eligible(businessId)
                    val answer = (result as? NetworkResult.Success)?.data?.copy(businessId = businessId) ?: return@launch
                    _eligibility.value = answer
                    reopen(answer)
                }
        }

        /** The open review's stars and words, kept for a restart; nothing once it's closed or posted. */
        private fun keep(draft: BusinessReviewDraft?) {
            val aboutId = draft?.takeIf { it.savedId == null }?.about?.aboutId
            if (draft != null && aboutId != null) {
                saved[KEY_BUSINESS] = draft.businessId
                saved[KEY_ABOUT] = aboutId
                saved[KEY_RATING] = draft.rating
                saved[KEY_COMMENT] = draft.comment
            } else if (interrupted == null) {
                KEYS.forEach { saved.remove<Any>(it) }
            }
        }

        /** Puts the review that was open back up, when the server still lists what it was about. */
        private fun reopen(answer: ReviewEligibilityDto) {
            val was = interrupted?.takeIf { it.businessId == answer.businessId } ?: return
            interrupted = null
            val about = answer.eligible.firstOrNull { it.aboutId == was.aboutId }
            if (about != null && _draft.value == null) {
                _draft.value = BusinessReviewDraft(was.businessId, about, rating = was.rating, comment = was.comment)
            } else {
                keep(_draft.value)
            }
        }

        /** Opens the review of one visit from a list of them (My bookings), where no single business was asked about. */
        fun open(
            businessId: String,
            about: ReviewableDto,
            stars: Int = 0,
        ) {
            checkJob?.cancel()
            _eligibility.value = ReviewEligibilityDto(businessId = businessId, eligible = listOf(about))
            open(about, stars)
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
            if (draft.savedId != null) {
                viewModelScope.launch { finish(draft.businessId, draft.savedNotice ?: POSTED) }
                return
            }
            // Pictures still being made ready when it's put away aren't kept, and stop there.
            preparingJobs.forEach { it.cancel() }
            preparingJobs.clear()
            putAway = draft.copy(error = null, preparing = 0)
            _draft.value = null
        }

        fun setRating(value: Int) = _draft.update { it?.copy(rating = value, error = null) }

        fun setComment(value: String) = _draft.update { it?.copy(comment = value.take(MAX_COMMENT), error = null) }

        /** Makes the picked pictures ready, up to the five a review holds. */
        fun addPhotos(uris: List<Uri>) {
            if (uris.isEmpty()) return
            val about = _draft.value?.about ?: return
            val room = _draft.value?.let { ReviewPhotos.MAX - it.photos.size - it.preparing } ?: 0
            val picked = uris.take(room.coerceAtLeast(0))
            // The phone's picker always offers five: the ones there was no room for are said, not dropped quietly.
            val leftOut = (uris.size - picked.size).takeIf { it > 0 }?.let(::noRoomFor)
            _draft.update { it?.copy(preparing = it.preparing + picked.size, error = leftOut) }
            if (picked.isEmpty()) return
            preparingJobs.removeAll { !it.isActive }
            preparingJobs +=
                viewModelScope.launch {
                    for (uri in picked) {
                        val photo = reviewPhotos.prepare(uri)
                        _draft.update { draft ->
                            draft?.takeIf { it.about.post == about.post }?.copy(
                                photos = (draft.photos + listOfNotNull(photo)).take(ReviewPhotos.MAX),
                                preparing = (draft.preparing - 1).coerceAtLeast(0),
                                error = if (photo == null) UNREADABLE else draft.error,
                            ) ?: draft
                        }
                    }
                }
        }

        private fun noRoomFor(count: Int): String =
            "A review can have ${ReviewPhotos.MAX} photos, so " + if (count == 1) "1 wasn't added." else "$count weren't added."

        fun removePhoto(id: String) = _draft.update { draft -> draft?.copy(photos = draft.photos.filterNot { it.id == id }, error = null) }

        fun post() {
            val draft = _draft.value ?: return
            if (draft.savedId != null) {
                if (!draft.posting) viewModelScope.launch { sendPhotos(draft, draft.savedId, draft.savedNotice ?: POSTED) }
                return
            }
            val post = draft.about.post ?: return
            if (draft.posting || draft.preparing > 0 || draft.rating !in 1..MAX_STARS) return
            _draft.value = draft.copy(posting = true, error = null)
            viewModelScope.launch {
                when (val result = reviews.reviewBusiness(post, draft.rating, draft.comment.trim().ifEmpty { null })) {
                    is NetworkResult.Success -> {
                        val savedId = result.data.review?.id
                        if (savedId == null || draft.photos.isEmpty()) finish(draft.businessId, POSTED) else sendPhotos(draft, savedId)
                    }
                    is NetworkResult.Failure -> refused(draft, result.error)
                }
            }
        }

        private suspend fun refused(
            draft: BusinessReviewDraft,
            error: NetworkError,
        ) {
            val said = error.moneyMessage("Couldn't post your review. Try again.")
            val code = error.serverCode
            // Saved by a post whose answer was lost, then sent again with other words: the photos still go on it.
            val savedId = error.savedReviewId()?.takeIf { code == REVIEW_ALREADY_REVIEWED && draft.photos.isNotEmpty() }
            when {
                savedId != null -> sendPhotos(draft, savedId, notice = said)
                // It is in already, or can't be any more: the sheet has nothing left to do.
                code in REVIEW_CLOSED_CODES -> finish(draft.businessId, said)
                else -> _draft.update { it?.copy(posting = false, error = said) }
            }
        }

        /** The review is in; a photo that doesn't go leaves it posted, with the photos to send again or leave. */
        private suspend fun sendPhotos(
            draft: BusinessReviewDraft,
            reviewId: String,
            notice: String = POSTED,
        ) {
            if (draft.photos.isEmpty()) {
                finish(draft.businessId, notice)
                return
            }
            _draft.value = draft.copy(posting = true, savedId = reviewId, savedNotice = notice.takeIf { it != POSTED }, error = null)
            when (val result = reviewPhotos.add(reviewId, draft.photos)) {
                is NetworkResult.Success -> finish(draft.businessId, notice)
                is NetworkResult.Failure -> {
                    // Only a refusal has words for a person ("A review can have up to 5 photos").
                    val said = (result.error as? NetworkError.ClientError)?.moneyMessage(TRY_AGAIN) ?: TRY_AGAIN
                    _draft.update { it?.copy(posting = false, error = "Your review is posted, but its photos weren't added. $said") }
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
            const val TRY_AGAIN = "Try again, or leave them out."
            const val POSTED = "Thanks! Your review is posted."
            const val UNREADABLE = "This picture couldn't be read. Try another."
            const val KEY_BUSINESS = "businessReview.business"
            const val KEY_ABOUT = "businessReview.about"
            const val KEY_RATING = "businessReview.rating"
            const val KEY_COMMENT = "businessReview.comment"
            val KEYS = listOf(KEY_BUSINESS, KEY_ABOUT, KEY_RATING, KEY_COMMENT)
        }
    }
