@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.QuoteJobDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.supportUrl
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.SupportLinkedText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The job a quote's visit belongs to, on the customer's booking page (Wave C follow-up 1). */
data class ManageQuoteJob(
    val quoteId: String,
    val visitText: String?,
    /** "Cancel job & get refund"; null when there's no such button. */
    val cancelWords: String?,
    /** "You get $96.00 back.", for the button's question. */
    val gives: String?,
)

/** The page's job from `quote_job`, as the server words it; null on any other booking. */
internal fun QuoteJobDto.toManageQuoteJob(): ManageQuoteJob? {
    val id = quoteId?.takeIf { it.isNotBlank() } ?: return null
    return ManageQuoteJob(
        quoteId = id,
        visitText = visitText?.takeIf { it.isNotBlank() },
        cancelWords = cancelJobText?.takeIf { cancelJob == true && it.isNotBlank() },
        gives = cancelText?.takeIf { it.isNotBlank() },
    )
}

/** The customer's Cancel job on a dropped quote visit: asking first, going through, or what the server said. */
data class JobCancelUi(
    val asking: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    /** What the refusal's "Pantopus support" opens, where it names it (a disputed or paid-out deposit). */
    val errorSupportUrl: String? = null,
)

/**
 * The customer's "Cancel job & get refund" on a booking page: asks, sends `POST /api/quotes/{id}/cancel` and then has the
 * page read again ([onDone]), which drops the button once the job is over. A refusal is said in the server's words.
 */
class QuoteJobCancel(
    private val quotes: BusinessQuotesRepository?,
    private val scope: CoroutineScope,
    private val onDone: () -> Unit,
) {
    private val _ui = MutableStateFlow(JobCancelUi())
    val ui: StateFlow<JobCancelUi> = _ui.asStateFlow()

    fun ask() {
        _ui.update { it.copy(asking = true, error = null) }
    }

    fun dismiss() {
        _ui.update { it.copy(asking = false) }
    }

    fun cancel(job: ManageQuoteJob) {
        val repository = quotes ?: return
        if (_ui.value.busy) return
        _ui.value = JobCancelUi(busy = true)
        scope.launch {
            val refused = (repository.cancelJob(job.quoteId) as? NetworkResult.Failure)?.error
            _ui.value =
                JobCancelUi(error = refused?.moneyMessage("That didn't go through. Try again."), errorSupportUrl = refused?.supportUrl())
            onDone()
        }
    }
}

/**
 * A quote's visit that was dropped: what the job's card says of it, and, while it's there, the founder's "Cancel job & get
 * refund", asking first with what comes back.
 */
@Composable
internal fun QuoteJobBlock(
    job: ManageQuoteJob,
    cancel: QuoteJobCancel,
) {
    val ui by cancel.ui.collectAsStateWithLifecycle()
    job.visitText?.let {
        Text(
            text = it,
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
            modifier = Modifier.testTag("manageBooking.quoteJob"),
        )
    }
    job.cancelWords?.let { words ->
        PrimaryButton(title = words, onClick = cancel::ask, isLoading = ui.busy, modifier = Modifier.testTag("manageBooking.cancelJob"))
    }
    ui.error?.let {
        SupportLinkedText(text = it, supportUrl = ui.errorSupportUrl, style = PantopusTextStyle.small, color = PantopusColors.error)
    }
    if (ui.asking) {
        AlertDialog(
            onDismissRequest = cancel::dismiss,
            title = { Text("Cancel this job?") },
            text = job.gives?.let { gives -> { Text(gives) } },
            confirmButton = {
                TextButton(onClick = { cancel.cancel(job) }, modifier = Modifier.testTag("manageBooking.cancelJobConfirm")) {
                    Text(job.cancelWords ?: "Cancel the job")
                }
            },
            dismissButton = { TextButton(onClick = cancel::dismiss) { Text("Keep it") } },
        )
    }
}
