@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.reviews.BusinessReviewSheetHost
import app.pantopus.android.ui.screens.reviews.BusinessReviewViewModel
import app.pantopus.android.ui.screens.reviews.HowWasIt
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

/** "How was it?" under one card (Wave C): the card's invoice or quote id, and what a star does. */
@Immutable
data class ChatReviewPrompt(
    val cardId: String,
    val onRate: (Int) -> Unit,
)

internal fun ChatReviewPrompt?.footerFor(cardId: String): (@Composable () -> Unit)? {
    val prompt = this?.takeIf { it.cardId == cardId } ?: return null
    return { HowWasIt(onRate = prompt.onRate, modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s3)) }
}

/** A business this chat's viewer has paid, and the newest card that says so. */
private data class PaidBusiness(
    val businessId: String,
    val cardId: String,
)

/**
 * Asks the server once per newly paid card what this person can review at that business, and answers which card shows
 * the stars. A chat with no paid business card asks nothing. Draws the review sheet when a star is tapped.
 */
@Composable
internal fun rememberChatReviewPrompt(
    rows: List<ChatTimelineRow>,
    snackbar: SnackbarHostState,
): ChatReviewPrompt? {
    val viewModel: BusinessReviewViewModel = hiltViewModel(key = "chatReview")
    val eligibility by viewModel.eligibility.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val paid = remember(rows) { rows.newestPaidBusiness() }
    LaunchedEffect(paid) { paid?.let { viewModel.check(it.businessId) } }
    LaunchedEffect(viewModel) { viewModel.notices.collect { scope.launch { snackbar.showSnackbar(it) } } }
    BusinessReviewSheetHost(viewModel)
    return remember(rows, eligibility, viewModel) {
        val reviewable = eligibility?.eligible.orEmpty().mapNotNull { about -> about.aboutId?.let { it to about } }.toMap()
        val cardId = rows.asReversed().firstNotNullOfOrNull { row -> row.cardId()?.takeIf { it in reviewable } }
        val about = reviewable[cardId]
        if (cardId == null || about == null) null else ChatReviewPrompt(cardId) { stars -> viewModel.open(about, stars) }
    }
}

/** The card's id, where it may ask: a quote only once its own card says the job can be reviewed. */
private fun ChatTimelineRow.cardId(): String? =
    when (this) {
        is ChatTimelineRow.MoneyCard -> model.card.invoiceId
        is ChatTimelineRow.QuoteCard -> card.id.takeIf { card.actions?.review == true }
        else -> null
    }

private fun List<ChatTimelineRow>.newestPaidBusiness(): PaidBusiness? =
    asReversed().firstNotNullOfOrNull { row ->
        when (row) {
            is ChatTimelineRow.MoneyCard ->
                row.model.card
                    .takeIf { it.state == "paid" && it.viewerRole == "payer" && it.from?.isBusiness == true }
                    ?.let { card -> card.from?.id?.let { PaidBusiness(it, card.invoiceId) } }
            is ChatTimelineRow.QuoteCard ->
                row.card
                    .takeIf { it.actions?.review == true && !it.viewerIsBusiness }
                    ?.let { card -> card.business?.id?.let { PaidBusiness(it, card.id) } }
            else -> null
        }
    }
