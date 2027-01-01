@file:Suppress("TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.quotes

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillPreviewDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteBillRequest
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.UUID
import javax.inject.Inject

/** The final bill's sheet as it draws. */
data class QuoteBillUi(
    val card: BusinessQuoteCardDto? = null,
    /** The server's bill, already filled in; null until read. */
    val preview: BusinessQuoteBillPreviewDto? = null,
    /** A newer one is on its way. */
    val refreshing: Boolean = false,
    val loadError: String? = null,
    val extraLines: List<QuoteLineDraft> = emptyList(),
    /** Sales tax as typed; null or empty leaves the quote's own. */
    val tax: String? = null,
    /** The tip choice; null leaves the server's (on when the business takes tips). */
    val tipsOn: Boolean? = null,
    val dueDate: LocalDate? = null,
    val sending: Boolean = false,
    val error: String? = null,
)

/**
 * "Send the final bill" on an accepted quote (Wave C): the server fills the bill in, and the business may add lines,
 * sales tax, tips or a due date before it goes out as an ordinary invoice in the same chat.
 */
@HiltViewModel
class QuoteBillViewModel
    @Inject
    constructor(
        private val quotes: BusinessQuotesRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(QuoteBillUi())
        val ui: StateFlow<QuoteBillUi> = _ui.asStateFlow()

        private var businessId = ""
        private var nextKey = 0L
        private var previewJob: Job? = null
        private var pendingRequest: Pair<BusinessQuoteBillRequest, String>? = null

        fun open(
            businessId: String,
            card: BusinessQuoteCardDto,
        ) {
            val same = this.businessId == businessId && _ui.value.card?.id == card.id
            this.businessId = businessId
            if (same) {
                _ui.update { it.copy(card = card, error = null) }
            } else {
                pendingRequest = null
                _ui.value = QuoteBillUi(card = card)
            }
            preview(wait = false)
        }

        fun retry() {
            _ui.update { it.copy(loadError = null) }
            preview(wait = false)
        }

        fun addLine() = edit { it.copy(extraLines = it.extraLines + QuoteLineDraft(key = nextKey++)) }

        fun removeLine(key: Long) = edit { ui -> ui.copy(extraLines = ui.extraLines.filterNot { it.key == key }) }

        fun setDescription(
            key: Long,
            value: String,
        ) = editLine(key) { it.copy(description = value.take(MAX_DESCRIPTION)) }

        fun setAmount(
            key: Long,
            value: String,
        ) = editLine(key) { it.copy(amount = value) }

        private fun editLine(
            key: Long,
            change: (QuoteLineDraft) -> QuoteLineDraft,
        ) = edit { ui -> ui.copy(extraLines = ui.extraLines.map { if (it.key == key) change(it) else it }) }

        /** Null puts the quote's own sales tax back. */
        fun setTax(value: String?) = edit { it.copy(tax = value) }

        fun setTipsOn(on: Boolean) = edit { it.copy(tipsOn = on) }

        fun setDueDate(date: LocalDate?) = edit { it.copy(dueDate = date) }

        private fun edit(change: (QuoteBillUi) -> QuoteBillUi) {
            val before = _ui.value
            _ui.update { change(it).copy(error = null) }
            val after = _ui.value
            if (before.extraLines != after.extraLines || before.tax != after.tax) preview(wait = true)
        }

        private fun preview(wait: Boolean) {
            previewJob?.cancel()
            val ui = _ui.value
            val card = ui.card ?: return
            _ui.update { it.copy(refreshing = true) }
            previewJob =
                viewModelScope.launch {
                    if (wait) delay(PREVIEW_WAIT_MILLIS)
                    val body =
                        BusinessQuoteBillRequest(
                            extraLines = ui.extraLines.priceable().ifEmpty { null },
                            taxCents = ui.tax?.let { MoneyText.centsFromDollars(it.trim()) },
                        )
                    val result = quotes.billPreview(businessId, card.id, body)
                    _ui.update { now ->
                        when (result) {
                            is NetworkResult.Success -> now.copy(preview = result.data, refreshing = false, loadError = null)
                            is NetworkResult.Failure ->
                                now.copy(refreshing = false, loadError = result.error.moneyMessage("Couldn't load the final bill."))
                        }
                    }
                }
        }

        fun send(onSent: () -> Unit) {
            val ui = _ui.value
            val card = ui.card ?: return
            if (ui.sending || ui.preview?.payoutsReady == false) return
            val request = checkedRequest(ui) ?: return
            val requestId = requestIdFor(request)
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                when (val result = quotes.bill(businessId, card.id, request.copy(clientRequestId = requestId))) {
                    is NetworkResult.Success -> {
                        pendingRequest = null
                        _ui.value = QuoteBillUi()
                        onSent()
                    }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(sending = false, error = result.error.moneyMessage("Couldn't send the bill. Try again.")) }
                }
            }
        }

        private fun checkedRequest(ui: QuoteBillUi): BusinessQuoteBillRequest? {
            val lines = ui.extraLines.checked()
            val tax = ui.tax?.trim()
            val taxCents = tax?.let(MoneyText::centsFromDollars)
            val problem =
                when {
                    lines is CheckedLines.Fix -> lines.message
                    !tax.isNullOrEmpty() && taxCents == null -> "Enter the sales tax in dollars, like 4.30."
                    else -> null
                }
            if (problem != null) {
                _ui.update { it.copy(error = problem) }
                return null
            }
            return BusinessQuoteBillRequest(
                extraLines = (lines as? CheckedLines.Ready)?.items?.ifEmpty { null },
                taxCents = taxCents,
                tipsOn = ui.tipsOn,
                dueDate = ui.dueDate?.toString(),
            )
        }

        private fun requestIdFor(request: BusinessQuoteBillRequest): String {
            val pending = pendingRequest
            if (pending != null && pending.first == request) return pending.second
            return UUID.randomUUID().toString().also { pendingRequest = request to it }
        }

        private companion object {
            const val PREVIEW_WAIT_MILLIS = 300L
            const val MAX_DESCRIPTION = 255
        }
    }
