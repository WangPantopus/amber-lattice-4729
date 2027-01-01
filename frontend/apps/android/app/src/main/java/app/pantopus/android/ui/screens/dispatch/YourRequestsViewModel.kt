package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.guidance.GuidanceRepository
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.screens.place.components.PlaceIconTile
import app.pantopus.android.ui.screens.place.components.PlaceTileTone
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The person's open "What do you need?" requests, for Orders & receipts (Track A 2A, spec §4 step 6): only while the
 * server has dispatch on for them, and only when there are some. Nothing is drawn otherwise: no empty block (D2-INV-4).
 */
@HiltViewModel
class YourRequestsViewModel
    @Inject
    constructor(
        private val dispatch: DispatchRepository,
        private val guidance: GuidanceRepository,
        private val goods: app.pantopus.android.data.dispatch.GoodsRepository,
    ) : ViewModel() {
        private val _requests = MutableStateFlow<List<DispatchDto>>(emptyList())
        val requests: StateFlow<List<DispatchDto>> = _requests.asStateFlow()

        private val _finished = MutableStateFlow<List<DispatchDto>>(emptyList())

        /** The finished ones, newest first, for the Past list: done, called off, or ended without anybody. */
        val finished: StateFlow<List<DispatchDto>> = _finished.asStateFlow()

        private val _helping = MutableStateFlow<List<HelpingRow>>(emptyList())

        /** 2B: favors and paid help the person was asked for, and the ones they are doing. */
        val helping: StateFlow<List<HelpingRow>> = _helping.asStateFlow()

        private val _items = MutableStateFlow<List<HelpingRow>>(emptyList())

        /** 2C: the person's own items, what they're looking for, and the items they offered on. */
        val items: StateFlow<List<HelpingRow>> = _items.asStateFlow()

        private var job: Job? = null

        /** Every arrival: what is shown stays until the answer is in; a failure keeps it, a 404 empties it. */
        fun refresh() {
            if (guidance.state.value?.dispatch != true) {
                _requests.value = emptyList()
                return
            }
            job?.cancel()
            job =
                viewModelScope.launch {
                    when (val result = dispatch.mine(STATUS_ACTIVE)) {
                        is NetworkResult.Success ->
                            _requests.value = result.data.dispatches.orEmpty().filter { it.id.isNotBlank() }
                        is NetworkResult.Failure -> if (result.error.code == HTTP_NOT_FOUND) _requests.value = emptyList()
                    }
                    readHelping()
                    readItems()
                }
        }

        /** Read while the Past list is looked at. What is shown stays until the answer is in, and after a failure. */
        fun refreshFinished(looking: Boolean) {
            if (!looking) return
            if (guidance.state.value?.dispatch != true) {
                _finished.value = emptyList()
                return
            }
            viewModelScope.launch {
                when (val result = dispatch.mine(STATUS_CLOSED)) {
                    is NetworkResult.Success -> _finished.value = result.data.dispatches.orEmpty().filter { it.id.isNotBlank() }
                    is NetworkResult.Failure -> if (result.error.code == HTTP_NOT_FOUND) _finished.value = emptyList()
                }
            }
        }

        /** 2C: own items, watches and offers, each with the server's line. */
        private suspend fun readItems() {
            val sides =
                listOf(
                    app.pantopus.android.data.dispatch.GoodsRepository.SIDE_OFFER,
                    app.pantopus.android.data.dispatch.GoodsRepository.SIDE_WANT,
                    app.pantopus.android.data.dispatch.GoodsRepository.SIDE_OFFERS,
                )
            _items.value =
                sides.flatMap { side ->
                    val page = (goods.mine(side) as? NetworkResult.Success)?.data
                    (page?.dispatches ?: page?.items).orEmpty().filter { it.id.isNotBlank() }.map { item ->
                        val title = item.scope?.itemSpecs?.title ?: item.scope?.itemWant?.query ?: "Item"
                        HelpingRow(item.id, title, listOfNotNull(item.statusText, item.priceText).joinToString(" · "), asked = false)
                    }
                }
        }

        /** The person's own invites (no business) and jobs: only favors and paid help carry a pool. */
        private suspend fun readHelping() {
            val asked =
                (dispatch.invites(businessId = null) as? NetworkResult.Success)?.data?.invites.orEmpty()
                    .filter { it.pool != null && !it.dispatchId.isNullOrBlank() }
                    .map {
                        HelpingRow(it.dispatchId.orEmpty(), it.categoryLabel ?: "Request", it.offerText ?: "A free favor", asked = true)
                    }
            val doing =
                (dispatch.jobs(businessId = null, status = STATUS_ACTIVE) as? NetworkResult.Success)?.data?.dispatches.orEmpty()
                    .filter { it.id.isNotBlank() && it.customer != null }
                    .map {
                        HelpingRow(
                            it.id,
                            it.scope?.categoryLabel ?: "Job",
                            listOfNotNull(it.customer?.name, windowText(it.scheduledWindow)).joinToString(" · "),
                            asked = false,
                        )
                    }
            _helping.value = doing + asked
        }

        private companion object {
            const val STATUS_ACTIVE = "active"
            const val STATUS_CLOSED = "closed"
            const val HTTP_NOT_FOUND = 404
        }
    }

/** 2B: one thing the person was asked to help with, or is doing. */
data class HelpingRow(
    val dispatchId: String,
    val title: String,
    val line: String,
    val asked: Boolean,
)

/** "Helping": favors and paid help the person was asked for (privately) and the ones they took. Nothing when none. */
@Composable
fun HelpingBlock(
    rows: List<HelpingRow>,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    title: String = "Helping",
) {
    if (rows.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth().testTag("helping"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            title,
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.padding(start = 2.dp).semantics { heading() },
        )
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp)) {
            rows.forEachIndexed { index, row ->
                if (index > 0) TodayHairline()
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 56.dp)
                            .clickable(role = Role.Button, onClickLabel = "Open") { onOpen(row.dispatchId) }
                            .semantics(mergeDescendants = true) {}
                            .padding(vertical = 12.dp)
                            .testTag("helping.row"),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PlaceIconTile(icon = if (row.asked) PantopusIcon.Hand else PantopusIcon.CheckCircle, tone = PlaceTileTone.SKY)
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(row.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                        Text(
                            if (row.asked) "Can you help? · ${row.line}" else row.line,
                            fontSize = 12.5.sp,
                            color = PantopusColors.appTextSecondary,
                        )
                    }
                    PantopusIconImage(PantopusIcon.ChevronRight, null, size = 16.dp, tint = PantopusColors.appTextMuted)
                }
            }
        }
    }
}

/** "Your requests": each open (or, under Past, finished) request with the server's line for it, opening its page. Nothing when there are none. */
@Composable
fun YourRequestsBlock(
    requests: List<DispatchDto>,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    finished: Boolean = false,
) {
    if (requests.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth().testTag("yourRequests"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            if (finished) "Finished requests" else "Your requests",
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.padding(start = 2.dp).semantics { heading() },
        )
        Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp)) {
            requests.forEachIndexed { index, request ->
                if (index > 0) TodayHairline()
                RequestRow(request, onOpen, finished = finished)
            }
        }
    }
}

@Composable
private fun RequestRow(
    request: DispatchDto,
    onOpen: (String) -> Unit,
    finished: Boolean,
) {
    // What was asked for tells the finished ones apart; an open one goes by its kind.
    val title =
        request.scope?.summary?.takeIf {
            finished && it.isNotBlank()
        } ?: request.scope?.categoryLabel?.takeIf { it.isNotBlank() } ?: "Request"
    val quotes = request.quotes.orEmpty().count { !it.totalText.isNullOrBlank() }
    val line =
        when {
            request.fulfiller?.name != null ->
                listOfNotNull(request.fulfiller?.name, windowText(request.scheduledWindow)).joinToString(" · ")
            finished -> listOfNotNull(request.areaLabel, windowText(request.scheduledWindow)).joinToString(" · ")
            quotes > 0 -> request.quotes.orEmpty().mapNotNull { it.totalText }.joinToString(" · ")
            else -> request.areaLabel
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 64.dp)
                .clickable(role = Role.Button, onClickLabel = "Open") { onOpen(request.id) }
                .semantics(mergeDescendants = true) {}
                .padding(vertical = 12.dp)
                .testTag("yourRequests.row"),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlaceIconTile(icon = PantopusIcon.Wrench, tone = PlaceTileTone.SKY)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                title,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            line?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 12.5.sp, color = PantopusColors.appTextSecondary) }
            request.statusText?.takeIf { it.isNotBlank() }?.let { StatusChip(it, statusVariant(request.status)) }
        }
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}
