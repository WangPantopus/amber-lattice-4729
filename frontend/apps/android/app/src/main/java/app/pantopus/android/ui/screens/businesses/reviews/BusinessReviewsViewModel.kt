@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.reviews

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessOwnerReviewsResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.withFirstPage
import app.pantopus.android.ui.screens.businesses.owner_dashboard.BUSINESS_OWNER_BUSINESS_ID_KEY
import app.pantopus.android.ui.screens.businesses.owner_dashboard.BusinessOwnerViewModel
import app.pantopus.android.ui.screens.businesses.owner_dashboard.OwnerReviewItem
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What people wrote about the business, newest first, as far as it has been read. */
data class BusinessReviewsContent(
    val reviews: List<OwnerReviewItem>,
    val average: Double,
    /** How many there are in all, not only the ones read so far. */
    val total: Int,
    /** Each star's share, from 5 down to 1; null when it isn't known, which draws no bars. */
    val shares: List<Float>?,
    /** There are older ones to read. */
    val hasMore: Boolean,
    /** The older ones couldn't be read. */
    val moreFailed: Boolean = false,
) {
    /** "2 to reply"; "14+ to reply" while older ones aren't read yet; null when each has its answer. */
    val toReply: String?
        get() {
            val waiting = reviews.count { it.reply == null }
            return if (waiting == 0) null else "$waiting${if (hasMore) "+" else ""} to reply"
        }
}

/** The states of Customers · Reviews. */
sealed interface BusinessReviewsUiState {
    data object Loading : BusinessReviewsUiState

    data object Empty : BusinessReviewsUiState

    data class Loaded(val content: BusinessReviewsContent) : BusinessReviewsUiState

    data object Error : BusinessReviewsUiState
}

/** Business Mode's Customers · Reviews: the reads and the reply the dashboard's own Reviews section uses. */
@HiltViewModel
class BusinessReviewsViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_OWNER_BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<BusinessReviewsUiState>(BusinessReviewsUiState.Loading)
        val state: StateFlow<BusinessReviewsUiState> = _state.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** Why a reply wasn't posted. */
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private var reading: Job? = null
        private var readingMore: Job? = null
        private var pages = 1

        /** On every arrival: what is shown stays while the newest are read again. */
        fun read() {
            if (reading?.isActive == true) return
            reading =
                viewModelScope.launch {
                    when (val result = businesses.reviews(businessId, page = 1, limit = PAGE)) {
                        is NetworkResult.Success -> show(result.data)
                        is NetworkResult.Failure ->
                            if (_state.value is BusinessReviewsUiState.Loading) _state.value = BusinessReviewsUiState.Error
                    }
                }
        }

        fun retry() {
            _state.value = BusinessReviewsUiState.Loading
            read()
        }

        /** The next, older page, as the list's end comes into view or its Try again is tapped. */
        fun readMore() {
            val before = (_state.value as? BusinessReviewsUiState.Loaded)?.content ?: return
            if (!before.hasMore || readingMore?.isActive == true) return
            update { it.copy(moreFailed = false) }
            readingMore =
                viewModelScope.launch {
                    when (val result = businesses.reviews(businessId, page = pages + 1, limit = PAGE)) {
                        is NetworkResult.Success -> {
                            pages++
                            val older = result.data.reviews.map(BusinessOwnerViewModel::ownerReview)
                            update {
                                it.copy(reviews = (it.reviews + older).distinctBy(OwnerReviewItem::id), hasMore = older.size == PAGE)
                            }
                        }
                        is NetworkResult.Failure -> update { it.copy(moreFailed = true) }
                    }
                }
        }

        /** The reply shows at once; a refused one goes away again and says why (the box keeps the words). */
        fun reply(
            reviewId: String,
            text: String,
        ) {
            val words = text.trim()
            if (words.isEmpty()) return
            answer(reviewId, words)
            viewModelScope.launch {
                when (val result = businesses.respondToReview(businessId, reviewId, words)) {
                    // Again: a read that was already on its way answers without it.
                    is NetworkResult.Success -> answer(reviewId, words)
                    is NetworkResult.Failure -> {
                        answer(reviewId, null)
                        _notices.emit("Your reply wasn't posted. ${result.error.message.ifBlank { "Please try again." }}")
                    }
                }
            }
        }

        private fun answer(
            reviewId: String,
            reply: String?,
        ) = update { content ->
            content.copy(reviews = content.reviews.map { if (it.id == reviewId) it.copy(reply = reply) else it })
        }

        private fun update(change: (BusinessReviewsContent) -> BusinessReviewsContent) {
            val loaded = _state.value as? BusinessReviewsUiState.Loaded ?: return
            _state.value = BusinessReviewsUiState.Loaded(change(loaded.content))
        }

        private fun show(answer: BusinessOwnerReviewsResponse) {
            val newest = answer.reviews.map(BusinessOwnerViewModel::ownerReview)
            if (newest.isEmpty()) {
                _state.value = BusinessReviewsUiState.Empty
                return
            }
            // Older pages stay as they were read, and the next one starts where they end.
            val before = (_state.value as? BusinessReviewsUiState.Loaded)?.content
            val all = before?.reviews.orEmpty().withFirstPage(newest, PAGE, OwnerReviewItem::id)
            pages = maxOf(1, all.size / PAGE)
            val stars = STARS_DOWN.map { answer.distribution?.get(it.toString()) ?: 0 }
            _state.value =
                BusinessReviewsUiState.Loaded(
                    BusinessReviewsContent(
                        reviews = all,
                        average = answer.averageRating ?: 0.0,
                        total = answer.total ?: newest.size,
                        shares = stars.sum().takeIf { it > 0 }?.let { sum -> stars.map { it.toFloat() / sum } },
                        hasMore = before?.hasMore?.takeIf { all.size > newest.size } ?: (newest.size == PAGE),
                    ),
                )
        }

        private companion object {
            /** The most the server gives at a time (`backend/routes/businesses.js`, GET /:businessId/reviews). */
            const val PAGE = 50
            val STARS_DOWN = listOf(5, 4, 3, 2, 1)
        }
    }
