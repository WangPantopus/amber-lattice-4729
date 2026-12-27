@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.support_trains.detail

import androidx.compose.runtime.Composable
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.GigReportReason
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.support_trains.SupportTrainsRepository
import app.pantopus.android.ui.screens.contentdetail.ReportSheet
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * "Report", in the menu of somebody else's Support Train. It goes to Pantopus and never to its organizer.
 */

@HiltViewModel
class SupportTrainReportViewModel
    @Inject
    constructor(
        private val trains: SupportTrainsRepository,
    ) : ViewModel() {
        fun send(
            trainId: String,
            reason: String,
            details: String?,
            onFailure: (String) -> Unit,
            onSent: (String) -> Unit,
        ) {
            viewModelScope.launch {
                when (val result = trains.report(trainId, reason, details)) {
                    is NetworkResult.Success ->
                        onSent(result.data.message?.takeIf { result.data.alreadyReported == true } ?: "Reported. We’ll take a look.")
                    is NetworkResult.Failure -> onFailure(result.error.message)
                }
            }
        }
    }

@Composable
internal fun SupportTrainReportSheet(
    trainId: String,
    onSaid: (String) -> Unit,
    onClose: () -> Unit,
    viewModel: SupportTrainReportViewModel = hiltViewModel(),
) {
    ReportSheet(
        title = "Report this Support Train",
        place = "supportTrainDetail",
        // The reasons a report about a person takes; the server's own list (`backend/routes/supportTrains.js`).
        reasons = GigReportReason.entries.map { it.wireValue to it.label },
        onSend = { reason, details, onFailure, onSent -> viewModel.send(trainId, reason, details, onFailure, onSent) },
        onSaid = onSaid,
        onClose = onClose,
    )
}
