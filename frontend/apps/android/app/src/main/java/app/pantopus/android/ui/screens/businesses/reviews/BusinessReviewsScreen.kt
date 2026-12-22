@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.reviews

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.RatingDistribution
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.businesses.money.SectionError
import app.pantopus.android.ui.screens.businesses.owner_dashboard.components.ReviewReplyComposer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Business Mode's Customers · Reviews (lead ruling L33c): what people wrote about the business, each with its reply box,
 * as the dashboard's own Reviews section draws them, which stays there too. [canReply]: the person may answer for the
 * business; without it the reviews read as they are.
 */
@Composable
fun BusinessReviewsScreen(
    businessName: String,
    canReply: Boolean,
    viewModel: BusinessReviewsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.read()
        onPauseOrDispose { }
    }
    LaunchedEffect(viewModel) { viewModel.notices.collect { toast.error(it) } }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("businessReviews")) {
        when (val current = state) {
            BusinessReviewsUiState.Loading -> ReviewsLoading()
            BusinessReviewsUiState.Empty ->
                EmptyState(
                    icon = PantopusIcon.Star,
                    headline = "No reviews yet",
                    subcopy = "When a customer reviews this business, you can read it and reply here.",
                    tint = PantopusColors.businessBg,
                    accent = PantopusColors.business,
                    modifier = Modifier.testTag("businessReviews.empty"),
                )
            BusinessReviewsUiState.Error ->
                EmptyState(
                    icon = PantopusIcon.AlertCircle,
                    headline = "Couldn't load the reviews",
                    subcopy = "Check your connection and try again.",
                    ctaTitle = "Try again",
                    onCta = viewModel::retry,
                    tint = PantopusColors.businessBg,
                    accent = PantopusColors.business,
                    modifier = Modifier.testTag("businessReviews.error"),
                )
            is BusinessReviewsUiState.Loaded ->
                ReviewsList(
                    content = current.content,
                    businessName = businessName,
                    onReply = (viewModel::reply).takeIf { canReply },
                    onReadMore = viewModel::readMore,
                )
        }
        ToastHost(controller = toast)
    }
}

@Composable
private fun ReviewsList(
    content: BusinessReviewsContent,
    businessName: String,
    onReply: ((String, String) -> Unit)?,
    onReadMore: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("businessReviews.list"),
        contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3, bottom = Spacing.s10),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        item("rating") { RatingDistribution(average = content.average, count = content.total, distribution = content.shares) }
        content.toReply?.takeIf { onReply != null }?.let { waiting ->
            item("toReply") {
                Text(
                    text = waiting,
                    color = PantopusColors.business,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = Spacing.s1).testTag("businessReviews.toReply"),
                )
            }
        }
        items(content.reviews, key = { it.id }) { review ->
            ReviewReplyComposer(
                review = review,
                businessName = businessName,
                onSubmit = onReply?.let { reply -> { text: String -> reply(review.id, text) } },
            )
        }
        if (content.hasMore) {
            item("more") {
                if (content.moreFailed) {
                    SectionError("Couldn't load the older reviews.", onReadMore)
                } else {
                    // Coming into view asks for the next page, again after each one.
                    LaunchedEffect(content.reviews.size) { onReadMore() }
                    Shimmer(width = 320.dp, height = 104.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

private const val SKELETON_ROWS = 3

@Composable
private fun ReviewsLoading() {
    Column(
        modifier = Modifier.fillMaxSize().padding(horizontal = Spacing.s4, vertical = Spacing.s3).testTag("businessReviews.loading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Shimmer(width = 320.dp, height = 104.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
        repeat(SKELETON_ROWS) { Shimmer(width = 320.dp, height = 124.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
    }
}
