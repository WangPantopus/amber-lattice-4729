@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.invoices

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessFinanceRepository
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.withFirstPage
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.money.invoiceParty
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

/** Nav arg key for the business id consumed via [SavedStateHandle]. */
const val BUSINESS_INVOICES_ID_KEY = "businessId"

/** Status filter chips, mirroring RN's `FILTER_OPTIONS`. */
enum class BusinessInvoiceFilter(
    val label: String,
    /** Value sent as `?status=`; null for "All". */
    val queryValue: String?,
) {
    All("All", null),
    Sent("Sent", "sent"),
    Viewed("Viewed", "viewed"),
    Paid("Paid", "paid"),
    Overdue("Overdue", "overdue"),
    Refunded("Refunded", "refunded"),

    /** `voided` leaves out the ones refunded in full, which `void` also answers. */
    Void("Void", "voided"),
}

/** One projected invoice row. */
data class BusinessInvoiceRow(
    val id: String,
    val recipientName: String,
    val createdLabel: String,
    val dueLabel: String?,
    val totalLabel: String,
    /** Null once anything was refunded: the fee changed, and the payment says what it is now. */
    val feeLabel: String?,
    /** The backend's status, lower-cased (`sent`, `paid`, `void`, …), or `refunded` / `partly_refunded`. */
    val status: String,
    val memo: String?,
    val lineItems: List<LineItem>,
    /** RN only offers Void on `sent / viewed / overdue`. */
    val canVoid: Boolean,
    /** `invoice` · `pay_link` · `counter_qr` (Wave A). */
    val kind: String = "invoice",
    /** An open pay-link's URL, to copy or share. */
    val payLinkUrl: String? = null,
    /** The captured payment behind a paid row, which opens its detail and refund sheet. */
    val paymentId: String? = null,
    /** The server's sales tax and tip, shown when there are any. */
    val taxLabel: String? = null,
    val tipLabel: String? = null,
    /** What was refunded, shown when anything was. */
    val refundedLabel: String? = null,
) {
    data class LineItem(
        val id: Int,
        val title: String,
        val amountLabel: String,
    )

    val statusLabel: String get() = status.replace('_', ' ').uppercase(Locale.US)
}

/** Render state for the Invoices screen. */
sealed interface BusinessInvoicesUiState {
    data object Loading : BusinessInvoicesUiState

    data class Loaded(val rows: List<BusinessInvoiceRow>, val pageError: String? = null) : BusinessInvoicesUiState

    data object Empty : BusinessInvoicesUiState

    data class Error(val message: String) : BusinessInvoicesUiState
}

/** Post-action banner. */
sealed interface BusinessInvoicesAction {
    data object Idle : BusinessInvoicesAction

    data object Working : BusinessInvoicesAction

    data class Succeeded(val message: String) : BusinessInvoicesAction

    data class Failed(val message: String) : BusinessInvoicesAction
}

/**
 * A10.7 owner surface — "Invoices". Paged list of what this business has
 * billed, plus create and void. The server owns every money field; the
 * client submits unit price × quantity and formats what comes back.
 * Mirrors RN `InvoicesTab.tsx` and iOS `BusinessInvoicesViewModel`.
 */
@HiltViewModel
class BusinessInvoicesViewModel
    @Inject
    constructor(
        private val repository: BusinessFinanceRepository,
        private val money: BusinessMoneyRepository,
        networkMonitor: NetworkMonitor,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_INVOICES_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<BusinessInvoicesUiState>(BusinessInvoicesUiState.Loading)
        val state: StateFlow<BusinessInvoicesUiState> = _state.asStateFlow()

        private val _action = MutableStateFlow<BusinessInvoicesAction>(BusinessInvoicesAction.Idle)
        val action: StateFlow<BusinessInvoicesAction> = _action.asStateFlow()

        private val _filter = MutableStateFlow(BusinessInvoiceFilter.All)
        val filter: StateFlow<BusinessInvoiceFilter> = _filter.asStateFlow()

        private val _hasMore = MutableStateFlow(false)
        val hasMore: StateFlow<Boolean> = _hasMore.asStateFlow()

        val isOnline: StateFlow<Boolean> = networkMonitor.isOnline

        /**
         * A paid row opens its payment only while `GET /money` says the payment reads are on (the statement or the
         * refunds switch), as the Money hub does; until it answers, rows stay as they were.
         */
        private val _paymentsOn = MutableStateFlow(false)
        val paymentsOn: StateFlow<Boolean> = _paymentsOn.asStateFlow()

        private var page = 1
        private var rows = mutableListOf<BusinessInvoiceRow>()
        private var listLoad: Job? = null
        private var listGeneration = 0L

        /** On every arrival and after a change: the list on screen stays while its first page is read again. */
        fun load() {
            viewModelScope.launch {
                (money.hub(businessId) as? NetworkResult.Success)?.let { _paymentsOn.value = it.data.showsPayments }
            }
            listLoad?.cancel()
            val generation = ++listGeneration
            if (rows.isEmpty()) {
                page = 0
                _hasMore.value = false
                if (_state.value !is BusinessInvoicesUiState.Empty) _state.value = BusinessInvoicesUiState.Loading
            }
            val status = _filter.value.queryValue
            listLoad = viewModelScope.launch { fetchPage(1, status, generation) }
        }

        fun refresh() {
            load()
        }

        fun setFilter(next: BusinessInvoiceFilter) {
            if (_filter.value == next) return
            _filter.value = next
            rows = mutableListOf()
            _state.value = BusinessInvoicesUiState.Loading
            load()
        }

        /** Called from the list's last row. */
        fun loadMoreIfNeeded() {
            if (!_hasMore.value || listLoad?.isActive == true) return
            val generation = listGeneration
            val status = _filter.value.queryValue
            val nextPage = page + 1
            listLoad = viewModelScope.launch { fetchPage(nextPage, status, generation) }
        }

        private suspend fun fetchPage(
            requestedPage: Int,
            status: String?,
            generation: Long,
        ) {
            val result =
                repository.invoices(
                    businessId = businessId,
                    page = requestedPage,
                    pageSize = PAGE_SIZE,
                    status = status,
                )
            // A filter change or refresh owns a new list, even if the old server reply arrives later.
            if (generation != listGeneration) return
            when (result) {
                is NetworkResult.Success -> {
                    val mapped = result.data.invoices.map(::rowFrom)
                    if (requestedPage == 1) {
                        // Read again: the pages after it stay as they were read, and the next one starts where they end.
                        rows = rows.withFirstPage(mapped, PAGE_SIZE) { it.id }.toMutableList()
                        page = maxOf(1, rows.size / PAGE_SIZE)
                    } else {
                        rows = (rows + mapped).distinctBy { it.id }.toMutableList()
                        page = requestedPage
                    }
                    val total = result.data.pagination?.total ?: rows.size
                    _hasMore.value = rows.size < total && mapped.isNotEmpty()
                    _state.value =
                        if (rows.isEmpty()) {
                            BusinessInvoicesUiState.Empty
                        } else {
                            BusinessInvoicesUiState.Loaded(rows.toList())
                        }
                }
                is NetworkResult.Failure -> {
                    // A failed *subsequent* page must not wipe what's on screen.
                    if (rows.isEmpty()) {
                        _state.value = BusinessInvoicesUiState.Error(result.error.message)
                    } else if (requestedPage > 1) {
                        _state.value = BusinessInvoicesUiState.Loaded(rows.toList(), "Couldn't load more invoices.")
                    }
                }
            }
        }

        // ─── Void ─────────────────────────────────────────────────────

        /**
         * `PATCH …/invoices/{id} { status: void }`. The confirm dialog lives
         * in the screen (RN: "Void Invoice · Are you sure? This cannot be
         * undone.").
         */
        fun voidInvoice(invoiceId: String) {
            viewModelScope.launch {
                _action.value = BusinessInvoicesAction.Working
                when (val result = repository.voidInvoice(businessId, invoiceId)) {
                    is NetworkResult.Success -> {
                        _action.value = BusinessInvoicesAction.Succeeded("Invoice voided.")
                        refresh()
                    }
                    is NetworkResult.Failure ->
                        _action.value = BusinessInvoicesAction.Failed(result.error.message)
                }
            }
        }

        /** A confirmation from the send or payment sheet (an invoice sent, a link copied, a refund). */
        fun showSucceeded(message: String) {
            _action.value = BusinessInvoicesAction.Succeeded(message)
        }

        fun clearAction() {
            _action.value = BusinessInvoicesAction.Idle
        }

        companion object {
            private const val PAGE_SIZE = 20
            private const val ISO_DATE_LENGTH = 10

            private val VOIDABLE_STATUSES = setOf("sent", "viewed", "overdue")

            /** `125050` → `"$1,250.50"`. Formatting only; the amount is the server's. */
            fun money(cents: Int): String = MoneyText.money(cents)

            /** Pure projection — the unit-test surface. */
            fun rowFrom(dto: BusinessInvoiceDto): BusinessInvoiceRow {
                val status = dto.status.lowercase(Locale.US)
                val items =
                    dto.lineItems.mapIndexed { index, item ->
                        val quantity = maxOf(1, item.quantity)
                        BusinessInvoiceRow.LineItem(
                            id = index,
                            title = if (quantity > 1) "${item.description} ×$quantity" else item.description,
                            amountLabel = money(item.amountCents * quantity),
                        )
                    }
                return BusinessInvoiceRow(
                    id = dto.id,
                    recipientName = invoiceParty(dto),
                    createdLabel = shortDate(dto.createdAt) ?: "—",
                    dueLabel = shortDate(dto.dueDate, preservingDay = true)?.let { "Due $it" },
                    totalLabel = money(dto.totalCents),
                    feeLabel = if (dto.refund == null) money(dto.feeCents) else null,
                    status = dto.shownStatus,
                    memo = dto.memo?.trim()?.takeIf { it.isNotEmpty() },
                    lineItems = items,
                    canVoid = status in VOIDABLE_STATUSES,
                    kind = dto.kind ?: "invoice",
                    payLinkUrl = dto.payLinkUrl,
                    paymentId = dto.paymentId?.takeIf { status == "paid" || dto.refund != null },
                    taxLabel = dto.taxCents.takeIf { it > 0 }?.let(::money),
                    tipLabel = dto.tipCents.takeIf { it > 0 }?.let(::money),
                    refundedLabel = dto.refundedBackCents.takeIf { it > 0 }?.let { "−${money(it)}" },
                )
            }

            private val DISPLAY_FORMATTER: DateTimeFormatter =
                DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)

            /**
             * ISO-8601 instant or a bare `YYYY-MM-DD` → a short display date.
             * Due dates store a calendar day at midnight UTC, as in the recipient invoice view.
             */
            fun shortDate(
                raw: String?,
                preservingDay: Boolean = false,
            ): String? {
                if (raw.isNullOrBlank()) return null
                val fromInstant =
                    runCatching {
                        Instant.parse(raw).atZone(if (preservingDay) ZoneOffset.UTC else ZoneId.systemDefault()).toLocalDate()
                    }.getOrNull()
                val date =
                    fromInstant
                        ?: runCatching { LocalDate.parse(raw.take(ISO_DATE_LENGTH)) }.getOrNull()
                return date?.format(DISPLAY_FORMATTER)
            }
        }
    }
