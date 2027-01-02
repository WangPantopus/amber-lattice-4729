package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.gigs.BookAgainPageDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.data.api.models.gigs.VisitRequestListDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.gigs.VisitRequestRepository
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/*
 * The ways into a private request: "Book Sam again" on a finished task, the requests a poster sent at the head of My Tasks, and
 * the ones a helper was asked at the head of My bids. Each is there only when the server says so.
 */

/** A page to open: the form for a finished task, or the request it became. */
sealed interface VisitPage {
    data class Ask(val gigId: String) : VisitPage

    data class Request(val id: String) : VisitPage
}

@HiltViewModel
class VisitEntryViewModel
    @Inject
    constructor(
        private val visits: VisitRequestRepository,
    ) : ViewModel() {
        private val _page = MutableStateFlow<BookAgainPageDto?>(null)
        val page: StateFlow<BookAgainPageDto?> = _page.asStateFlow()

        private val _list = MutableStateFlow(VisitRequestListDto())
        val list: StateFlow<VisitRequestListDto> = _list.asStateFlow()

        fun loadPage(gigId: String) {
            viewModelScope.launch {
                when (val result = visits.page(gigId)) {
                    is NetworkResult.Success -> _page.value = result.data
                    // Switched off, or no longer theirs to ask. After a lost signal what stood here stays.
                    is NetworkResult.Failure -> if (result.error == NetworkError.NotFound) _page.value = null
                }
            }
        }

        /** An older server has no such list, and a lost signal says nothing new: what stood here stays. */
        fun loadList() {
            viewModelScope.launch { (visits.list() as? NetworkResult.Success)?.let { _list.value = it.data } }
        }
    }

/** On the page of a finished task, for who posted it. Nothing until the server said that it can be asked, or that it was. */
@Composable
internal fun BookAgainEntry(
    gigId: String,
    onOpen: (VisitPage) -> Unit,
    modifier: Modifier = Modifier,
    viewModel: VisitEntryViewModel = hiltViewModel(),
) {
    if (!LaunchFeatures.openGigs) return
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.loadPage(gigId) }
    val page by viewModel.page.collectAsStateWithLifecycle()
    val read = page ?: return
    val name = read.helper?.name ?: "your helper"
    val asked = read.requestId
    DealCard(
        if (asked == null) "Book $name again" else "You asked $name again",
        if (asked == null) "Only $name sees it. Nothing is booked until they say yes." else "See where it stands",
        modifier.testTag("bookAgain.open"),
        onClick = { onOpen(asked?.let(VisitPage::Request) ?: VisitPage.Ask(gigId)) },
    )
}

enum class VisitSide { Sent, Received }

/** The requests of one side: those that wait, and those that ended lately. */
@Composable
internal fun VisitRequestCards(
    side: VisitSide,
    onOpen: (VisitPage) -> Unit,
    viewModel: VisitEntryViewModel = hiltViewModel(),
) {
    if (!LaunchFeatures.openGigs) return
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.loadList() }
    val list by viewModel.list.collectAsStateWithLifecycle()
    var showsEnded by rememberSaveable { mutableStateOf(false) }
    // A step this version doesn't know may still run: it is never put with the ended ones.
    val (waiting, ended) = (if (side == VisitSide.Sent) list.sent else list.received).partition { it.isWaiting || !it.isKnown }
    if (waiting.isEmpty() && ended.isEmpty()) return
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(top = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        DealLabel(if (side == VisitSide.Sent) "You asked privately" else "Asked you")
        waiting.forEach { RequestCard(it, onOpen) }
        if (ended.isNotEmpty()) {
            DealChoice(
                "${ended.size} that ended lately",
                null,
                showsEnded,
                { showsEnded = !showsEnded },
                Modifier.testTag("visitRequests.ended"),
                kind = ChoiceKind.Toggle,
            )
            if (showsEnded) ended.forEach { RequestCard(it, onOpen) }
        }
    }
}

@Composable
private fun RequestCard(
    request: VisitRequestDto,
    onOpen: (VisitPage) -> Unit,
) {
    // A helper reads who asks first, a poster where it stands.
    val asks = request.isHelpers && request.state == "asked"
    val time = request.changedTime ?: request.askedTime
    DealCard(
        if (asks) "${request.otherName} asks you again" else request.standing().title,
        "${request.title} · ${time.whenWords}",
        Modifier.testTag("visitRequests.${request.id}"),
        tone = if ("yes" in request.can) DealTone.Info else DealTone.Plain,
        onClick = { onOpen(VisitPage.Request(request.id)) },
    )
}
