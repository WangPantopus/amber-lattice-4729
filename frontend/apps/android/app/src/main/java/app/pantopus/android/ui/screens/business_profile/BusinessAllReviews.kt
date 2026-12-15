@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Every review of a business, as far as they have been read. */
data class BusinessAllReviewsUi(
    val reviews: List<BusinessReviewCard> = emptyList(),
    val loading: Boolean = false,
    val hasMore: Boolean = true,
    /** The next page couldn't be read; what came before it stays. */
    val failed: Boolean = false,
)

/** "See all" on a business's reviews: its own paged read, newest first. */
@HiltViewModel
class BusinessAllReviewsViewModel
    @Inject
    constructor(
        private val repo: ReviewsRepository,
        private val viewer: AuthRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(BusinessAllReviewsUi())
        val ui: StateFlow<BusinessAllReviewsUi> = _ui.asStateFlow()

        private var businessId: String = ""
        private var nextPage = 1
        private var job: Job? = null

        fun open(businessId: String) {
            this.businessId = businessId
            job?.cancel()
            nextPage = 1
            _ui.value = BusinessAllReviewsUi()
            more()
        }

        /** Reads the next page; one at a time. */
        fun more() {
            if (job?.isActive == true || !_ui.value.hasMore) return
            _ui.update { it.copy(loading = true, failed = false) }
            job =
                viewModelScope.launch {
                    when (val result = repo.page(businessId, nextPage, PAGE)) {
                        is NetworkResult.Success -> {
                            nextPage += 1
                            val me = (viewer.state.value as? AuthRepository.State.SignedIn)?.user?.id
                            // The viewer's own has nothing to report: the server would refuse it.
                            val read =
                                result.data.reviews.map { row ->
                                    val card = BusinessProfileMapper.buildReview(row)
                                    if (row.reviewerId == me) card.copy(reportId = null) else card
                                }
                            // A review posted meanwhile moves the pages by one: none is listed twice.
                            _ui.update {
                                val all = (it.reviews + read).distinctBy(BusinessReviewCard::id)
                                it.copy(reviews = all, loading = false, hasMore = result.data.hasMore)
                            }
                        }
                        is NetworkResult.Failure -> _ui.update { it.copy(loading = false, failed = true) }
                    }
                }
        }

        private companion object {
            const val PAGE = 20
        }
    }

/** Every review, in a sheet over the page; more are read as the list nears its end. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BusinessAllReviewsSheet(
    businessId: String,
    businessName: String,
    total: Int,
    onReport: (reviewId: String) -> Unit,
    onDismiss: () -> Unit,
    viewModel: BusinessAllReviewsViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(businessId) { viewModel.open(businessId) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Text(
            text = "Reviews · $total",
            style = PantopusTextStyle.h3,
            color = PantopusColors.appText,
            modifier = Modifier.padding(horizontal = Spacing.s4).semantics { heading() },
        )
        LazyColumn(
            modifier = Modifier.fillMaxWidth().testTag("businessProfile.allReviews"),
            contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = Spacing.s8),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            items(ui.reviews, key = { it.id }) { review ->
                ReviewCard(card = review, businessName = businessName, onReport = review.reportId?.let { id -> { onReport(id) } })
            }
            // No key: one would hold the list at its end while the first reviews come in above it.
            item {
                when {
                    ui.failed -> GhostButton(title = "Couldn't load more. Try again", onClick = viewModel::more)
                    ui.hasMore || ui.loading -> {
                        LaunchedEffect(ui.reviews.size) { viewModel.more() }
                        if (ui.reviews.isEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                                repeat(LOADING_CARDS) {
                                    Shimmer(width = 328.dp, height = 110.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                                }
                            }
                        } else {
                            Box(modifier = Modifier.fillMaxWidth().padding(Spacing.s4), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(color = PantopusColors.business)
                            }
                        }
                    }
                }
            }
        }
    }
}

private const val LOADING_CARDS = 4
