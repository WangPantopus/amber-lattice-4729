@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.hold

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.HoldReceiptDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.HoldsRepository
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.items.TickRow
import app.pantopus.android.ui.screens.settings.rules.CarePage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class HoldReceiptUi(
    val receipt: HoldReceiptDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val gone: Boolean = false,
) {
    override fun toString(): String = "HoldReceiptUi"
}

/** What a buyer allowed, in the words they read, and what became of it (13-spending-rules.md, section 11). Theirs alone. */
@HiltViewModel
class HoldReceiptViewModel
    @Inject
    constructor(
        private val holds: HoldsRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val offerId: String = checkNotNull(saved[OFFER_KEY])
        private val _ui = MutableStateFlow(HoldReceiptUi())
        val ui: StateFlow<HoldReceiptUi> = _ui.asStateFlow()

        fun load() {
            _ui.update { it.copy(loading = true) }
            viewModelScope.launch {
                val answer = holds.receipt(offerId)
                _ui.update { now ->
                    when (answer) {
                        is NetworkResult.Success -> HoldReceiptUi(answer.data, loading = false)
                        is NetworkResult.Failure -> {
                            val gone = answer.error == NetworkError.NotFound
                            now.copy(loading = false, gone = gone, failed = !gone && now.receipt == null)
                        }
                    }
                }
            }
        }

        companion object {
            const val OFFER_KEY = "offerId"
        }
    }

/** "See permission and receipt" */
@Composable
fun HoldReceiptScreen(onBack: () -> Unit) = HoldReceiptPage(onBack, hiltViewModel())

@Composable
private fun HoldReceiptPage(
    onBack: () -> Unit,
    viewModel: HoldReceiptViewModel,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    CarePage(title = "Permission and receipt", onBack = onBack, modifier = Modifier.testTag("receipt.page")) {
        val receipt = ui.receipt
        when {
            ui.gone -> DealCard("This isn’t here any more.", null, Modifier.testTag("receipt.gone"), onClick = onBack, live = true)
            receipt != null -> Receipt(receipt)
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 5)
        }
    }
}

@Composable
private fun Receipt(receipt: HoldReceiptDto) {
    DealHeading("${receipt.title} · ${receipt.price}")
    DealBadge(receipt.badge)
    receipt.why?.let { DealNote(it, Modifier.testTag("receipt.why")) }
    val sums =
        listOfNotNull(
            receipt.parts?.let { LabeledValueDto(receipt.headings?.price ?: "Price and delivery", it) },
            receipt.month?.let { LabeledValueDto(it.line, it.text) },
        )
    if (sums.isNotEmpty()) DealRows(sums, Modifier.testTag("receipt.sums"))
    val allowed = receipt.allowed
    DealGroup(Modifier.testTag("receipt.allowed")) {
        DealLabel("What you allowed")
        AllowedWords(allowed.text)
        val how =
            listOfNotNull(
                allowed.given?.let { LabeledValueDto("Allowed", it) },
                allowed.verified?.let { LabeledValueDto("How I knew it was you", it) },
                allowed.card?.let { LabeledValueDto("Card", it) },
            )
        if (how.isNotEmpty()) DealRows(how)
    }
    if (receipt.confirmed.isNotEmpty()) {
        DealGroup(Modifier.testTag("receipt.confirmed")) {
            DealLabel(receipt.headings?.confirmed ?: "What it had to have")
            receipt.confirmed.forEach { TickRow(it.label) }
        }
    }
    if (receipt.happened.isNotEmpty()) {
        DealGroup(Modifier.testTag("receipt.happened")) {
            DealLabel("What happened")
            DealRowsCard(rows = receipt.happened.map { one -> { DealRow(one.text, one.time) } })
        }
    }
    DealNote("Only you can see this page.")
}
