@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.models.transaction_reviews.CreateTransactionReviewBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.transaction_reviews.TransactionReviewsRepository
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.listing_offers.ListingOffersViewModel
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewContext
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewDraft
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSheetContent
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSheetTarget
import app.pantopus.android.ui.screens.transaction_reviews.TransactionReviewSubmitResult
import app.pantopus.android.ui.theme.PantopusColors
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * After a sale both people read "How was your trade?", and that notice opens the listing: here either of them says it, once.
 */

@HiltViewModel
class ListingReviewViewModel
    @Inject
    constructor(
        private val offers: ListingOffersRepository,
        private val reviews: TransactionReviewsRepository,
        private val auth: AuthRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val listingId: String = saved.get<String>(ListingDetailViewModel.LISTING_ID_KEY).orEmpty()
        private val _asks = MutableStateFlow<TransactionReviewSheetTarget?>(null)

        /** The sale that is done and that this person hasn't said anything about yet. */
        val asks: StateFlow<TransactionReviewSheetTarget?> = _asks.asStateFlow()

        fun load(title: String?) {
            val me = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return
            viewModelScope.launch {
                val answer = (offers.listOffers(listingId) as? NetworkResult.Success)?.data ?: return@launch
                val done = answer.offers.filter { it.status == "completed" && it.reviewLeft == false }
                _asks.value = done.firstOrNull { me == it.buyerId || me == it.sellerId }?.let { target(it, me, title) }
            }
        }

        private fun target(
            offer: ListingOfferDto,
            me: String,
            title: String?,
        ): TransactionReviewSheetTarget? {
            val (id, person) = if (offer.sellerId == me) offer.buyerId to offer.buyer else offer.sellerId to offer.seller
            return TransactionReviewSheetTarget(
                id = offer.id,
                context = TransactionReviewContext.ListingSale,
                reviewedId = id ?: return null,
                reviewedName = person?.let { ListingOffersViewModel.displayName(it) },
                transactionTitle = title ?: "this sale",
                listingId = listingId,
                offerId = offer.id,
            )
        }

        suspend fun submit(
            target: TransactionReviewSheetTarget,
            draft: TransactionReviewDraft,
        ): TransactionReviewSubmitResult = reviews.send(target, draft)
    }

/** Sends a review from the sheet: a second one for the same sale or trade is said to be there already. */
internal suspend fun TransactionReviewsRepository.send(
    target: TransactionReviewSheetTarget,
    draft: TransactionReviewDraft,
): TransactionReviewSubmitResult {
    val body =
        CreateTransactionReviewBody(
            reviewedId = target.reviewedId,
            context = target.context.wireValue,
            listingId = target.listingId,
            offerId = target.offerId,
            tradeId = target.tradeId,
            gigId = target.gigId,
            rating = draft.rating,
            comment = draft.comment,
            communicationRating = draft.communicationRating,
            accuracyRating = draft.accuracyRating,
            punctualityRating = draft.punctualityRating,
        )
    val error = (create(body) as? NetworkResult.Failure)?.error
    return when {
        error == null -> TransactionReviewSubmitResult.Submitted
        error is NetworkError.ClientError && error.code == ALREADY -> TransactionReviewSubmitResult.Duplicate
        else -> TransactionReviewSubmitResult.Failed(error.message)
    }
}

private const val ALREADY = 409

/** "How was it with Kit N.?", over a listing that is sold. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ListingReviewHere(
    title: String?,
    viewModel: ListingReviewViewModel = hiltViewModel(),
) {
    val asks by viewModel.asks.collectAsStateWithLifecycle()
    var isWriting by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { viewModel.load(title) }
    val target = asks ?: return
    DealCard(
        "How was it with ${target.reviewedName ?: "the other person"}?",
        "Leave a review. Others can read it.",
        Modifier.testTag("listing.review"),
        tone = DealTone.Info,
        onClick = { isWriting = true },
    )
    if (!isWriting) return
    val close = {
        isWriting = false
        viewModel.load(title)
    }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        TransactionReviewSheetContent(target = target, onSubmit = { viewModel.submit(target, it) }, onClose = close)
    }
}
