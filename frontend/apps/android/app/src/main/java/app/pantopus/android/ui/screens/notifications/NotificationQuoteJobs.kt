@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.notifications

import app.pantopus.android.data.api.models.notifications.NotificationDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.refusalCode
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.shared.list_of_rows.CompactButtonVariant
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooter
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooterAction
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * A customer's notice about a job whose visit was unscheduled (Wave C follow-up 1, the founder's "surface 'Cancel job & get
 * refund' directly on the … notification"): the button's words and its confirmation come with the notice, so nothing is
 * read first. The button sends `POST /api/quotes/{quoteId}/cancel`.
 */
data class NoticeCancelJob(
    val notificationId: String,
    val quoteId: String,
    /** "Cancel job & get refund". */
    val words: String,
    /** "You get $96.00 back." */
    val gives: String?,
)

private fun NotificationDto.meta(key: String): String? = ((metadata as? Map<*, *>)?.get(key) as? String)?.takeIf { it.isNotBlank() }

/** The notice's Cancel job, while the server says it's there (`metadata.action: "cancel_job"`). */
internal fun NotificationDto.cancelJob(): NoticeCancelJob? {
    if (meta("action") != CANCEL_JOB) return null
    val quoteId = meta("quote_id") ?: return null
    val words = meta("cancel_job_text") ?: return null
    return NoticeCancelJob(notificationId = id, quoteId = quoteId, words = words, gives = meta("cancel_text"))
}

/** Support's mail link on a notice about a refund that couldn't be made by itself, whatever words the body uses. */
internal fun NotificationDto.supportUrl(): String? = meta("support_url")

/**
 * The buttons a notice carries in its card: the customer's Cancel job, or support for a refund that couldn't be made. A
 * notice whose Cancel job was answered ([answered]) has none.
 */
internal fun NotificationDto.footer(
    answered: Set<String>,
    onCancelJob: (NoticeCancelJob) -> Unit,
    onSupport: (String) -> Unit,
): RowFooter? {
    val job = cancelJob()?.takeIf { id !in answered }
    if (job != null) {
        return RowFooter(listOf(RowFooterAction(title = job.words, testTag = "notifications.row.$id.cancelJob") { onCancelJob(job) }))
    }
    val support = supportUrl() ?: return null
    val action =
        RowFooterAction(
            title = SUPPORT_WORDS,
            variant = CompactButtonVariant.Ghost,
            testTag = "notifications.row.$id.support",
        ) { onSupport(support) }
    return RowFooter(listOf(action))
}

/**
 * The notices' quote-job buttons for the notifications list: Cancel job's question ([ask]) and what it sends, and
 * support's mail link ([openSupport]). [onChanged] redraws the list once a button has gone.
 */
class NotificationQuoteJobs(
    private val quotes: BusinessQuotesRepository?,
    private val scope: CoroutineScope,
    private val onChanged: () -> Unit,
    private val onToast: (ToastMessage) -> Unit,
) {
    private val _ask = MutableStateFlow<NoticeCancelJob?>(null)

    /** Cancel job asks first, with what comes back. Null = no dialog. */
    val ask: StateFlow<NoticeCancelJob?> = _ask.asStateFlow()

    private val _openSupport = MutableSharedFlow<String>(extraBufferCapacity = 1)

    /** "Contact Pantopus support" on a notice: the mail link to open. */
    val openSupport: SharedFlow<String> = _openSupport.asSharedFlow()

    /** Notices whose Cancel job was answered: the button goes. */
    private val answered = mutableSetOf<String>()

    fun footer(dto: NotificationDto): RowFooter? = dto.footer(answered, onCancelJob = { _ask.value = it }) { _openSupport.tryEmit(it) }

    fun dismiss() {
        _ask.value = null
    }

    /** Sends the job's cancel. A refusal (a new visit was booked, the job is over) is said, and the button goes. */
    fun confirm() {
        val job = _ask.value ?: return
        _ask.value = null
        val repository = quotes ?: return
        scope.launch {
            when (val result = repository.cancelJob(job.quoteId)) {
                is NetworkResult.Success -> {
                    answered += job.notificationId
                    onChanged()
                    onToast(ToastMessage("Job cancelled.", ToastKind.Success))
                }
                is NetworkResult.Failure -> {
                    // One that says to try again (a payment going through, a refund on its way) keeps the button.
                    if (result.error.refusalCode() in CLOSED_CODES) {
                        answered += job.notificationId
                        onChanged()
                    }
                    onToast(ToastMessage(result.error.moneyMessage("That didn't go through. Try again."), ToastKind.Error))
                }
            }
        }
    }
}

private const val CANCEL_JOB = "cancel_job"

/** A new visit was booked, or the job is over: nothing is left to cancel from the notice. */
private val CLOSED_CODES = setOf("VISIT_BOOKED", "NOT_CANCELLABLE", "QUOTE_CLOSED", "QUOTE_CHANGED", "QUOTE_EXPIRED")
private const val SUPPORT_WORDS = "Contact Pantopus support"
