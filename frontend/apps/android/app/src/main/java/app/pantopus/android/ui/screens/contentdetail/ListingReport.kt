@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.ui.components.sheetKeyboardRules
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * "Report listing", in the menu of somebody else's listing. It goes to Pantopus and never to the seller.
 */

/** The reasons `reportListingSchema` takes (`backend/routes/listings.js`), in the website's order. */
internal val listingReportReasons =
    listOf(
        "spam" to "Spam or misleading",
        "harassment" to "Harassment or bullying",
        "inappropriate" to "Inappropriate content",
        "scam" to "Scam or fraud",
        "prohibited" to "Prohibited item",
        "counterfeit" to "Counterfeit item",
        "other" to "Something else",
    )

@HiltViewModel
class ListingReportViewModel
    @Inject
    constructor(
        private val listings: ListingsRepository,
    ) : ViewModel() {
        fun send(
            listingId: String,
            reason: String,
            details: String?,
            onFailure: (String) -> Unit,
            onSent: (String) -> Unit,
        ) {
            viewModelScope.launch {
                when (val result = listings.report(listingId, reason, details)) {
                    is NetworkResult.Success ->
                        onSent(
                            result.data.message?.takeIf { result.data.alreadyReported == true } ?: "Reported. We’ll take a look.",
                        )
                    is NetworkResult.Failure -> onFailure(result.error.message)
                }
            }
        }
    }

/** `listingId`: null while nobody asked for it. */
@Composable
internal fun ListingReportSheet(
    listingId: String?,
    onSaid: (String) -> Unit,
    onClose: () -> Unit,
    viewModel: ListingReportViewModel = hiltViewModel(),
) {
    if (listingId != null) {
        ReportSheet(
            title = "Report this listing",
            place = "listingDetail",
            reasons = listingReportReasons,
            onSend = { reason, details, onFailure, onSent -> viewModel.send(listingId, reason, details, onFailure, onSent) },
            onSaid = onSaid,
            onClose = onClose,
        )
    }
}

/** A report sheet that stays, with what was typed, when it doesn't go through. `onSend`: a reason, the words, then what to do on a failure and once it is sent. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList")
internal fun ReportSheet(
    title: String,
    place: String,
    reasons: List<Pair<String, String>>,
    onSend: (String, String?, (String) -> Unit, (String) -> Unit) -> Unit,
    onSaid: (String) -> Unit,
    onClose: () -> Unit,
) {
    var sending by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        ReportReasonsSheetContent(
            title = title,
            place = place,
            reasons = reasons,
            onSubmit = { reason, details ->
                if (!sending) {
                    sending = true
                    error = null
                    onSend(
                        reason,
                        details,
                        {
                            sending = false
                            error = it
                        },
                        {
                            onSaid(it)
                            onClose()
                        },
                    )
                }
            },
            onCancel = onClose,
            errorText = error,
        )
    }
}
