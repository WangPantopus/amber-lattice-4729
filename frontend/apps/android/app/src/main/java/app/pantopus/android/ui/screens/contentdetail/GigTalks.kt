@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.TalkItemDto
import app.pantopus.android.data.api.models.deals.TalkListResponse
import app.pantopus.android.data.api.models.deals.TalkStartDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.TalksRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.talk.TalkBeginner
import app.pantopus.android.ui.screens.deals.talk.TalkLink
import app.pantopus.android.ui.screens.deals.talk.TalkWriterSheets
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A helper's own discussion on a task, or that one can begin (docs/product/deal-agent/05-negotiation-contract.md, section 6). */
data class MyTalkUi(
    val talks: TalkListResponse? = null,
    /** The discussion that was just begun: its page opens. */
    val open: String? = null,
    val said: String? = null,
) {
    val item: TalkItemDto? get() = talks?.talks?.firstOrNull()

    val start: TalkStartDto? get() = talks?.start?.takeIf { item == null }
}

@HiltViewModel
class MyTalkViewModel
    @Inject
    constructor(
        private val talks: TalksRepository,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val gigId: String = saved.get<String>(GIG_KEY).orEmpty()
        private var reading: Job? = null

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(MyTalkUi())
        val ui: StateFlow<MyTalkUi> = _ui.asStateFlow()

        internal val beginner =
            TalkBeginner(
                { gigId },
                talks,
                saved,
                viewModelScope,
                find = { mine() },
                onOpen = { id -> _ui.update { it.copy(open = id) } },
                onStale = { words ->
                    _ui.update { it.copy(said = words) }
                    load()
                },
            )

        private suspend fun mine(): NetworkResult<String?> =
            when (val result = talks.list(gigId)) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.talks.firstOrNull()?.id)
                is NetworkResult.Failure -> result
            }

        /** Without an answer the page stays as it was: nothing of this is there yet, or what was read last. */
        fun load() {
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val list = (talks.list(gigId) as? NetworkResult.Success)?.data ?: return@launch
                    _ui.update { it.copy(talks = list) }
                    // The app was put away while terms were being written.
                    if (beginner.writer.waiting == TalkBeginner.TERMS && beginner.writer.ui.value.writing == null) suggest()
                }
        }

        fun suggest() {
            _ui.value.start?.let { beginner.terms(it.label, it.form) }
        }

        fun opened() = _ui.update { it.copy(open = null) }

        fun shown() = _ui.update { it.copy(said = null) }

        private companion object {
            const val GIG_KEY = "gigId"
        }
    }

/** On a task somebody else posted, while `gig_scope` is on: what there is to discuss, read again whenever the page is. */
@Composable
@Suppress("FunctionNaming")
internal fun MyTalkOf(
    viewModel: MyTalkViewModel,
    state: ContentDetailUiState,
    /** It takes bids, and somebody else posted it. */
    canDiscuss: Boolean,
    deals: GigDealRoutes,
    showToast: (words: String, isError: Boolean) -> Unit,
): MyTalkUi? {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val content = (state as? ContentDetailUiState.Loaded)?.content
    if (!canDiscuss || content == null) return null
    LaunchedEffect(content) { viewModel.load() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(ui.open) {
        ui.open?.let {
            viewModel.opened()
            deals.onTalk(it)
        }
    }
    LaunchedEffect(ui.said) {
        ui.said?.let {
            showToast(it, true)
            viewModel.shown()
        }
    }
    TalkWriterSheets(viewModel.beginner.writer, online, onPayouts = deals.onPayouts)
    return ui
}

/** First on the page: "$85 on the table · Waiting for Maya. Open until Fri at 4 PM." */
@Composable
internal fun MyTalkNotice(
    item: TalkItemDto,
    deals: GigDealRoutes,
) = TalkLink(
    live = item.isLive,
    strong = item.line.takeIf { item.isLive },
    line = item.statusLine.orEmpty(),
    onOpen = { deals.onTalk(item.id) },
    modifier = Modifier.padding(horizontal = Spacing.s5).padding(bottom = Spacing.s3).testTag("gigDetail.talk"),
)

/** "Suggest terms first" under "Send a bid", with a line about what it is. */
internal fun ContentDetailUiState.withTerms(start: TalkStartDto?): ContentDetailUiState {
    val content = (this as? ContentDetailUiState.Loaded)?.content ?: return this
    if (start == null || content.dock.quiet != null || !content.dock.primary.enabled) return this
    return ContentDetailUiState.Loaded(
        content.copy(dock = content.dock.copy(quiet = ContentDetailDockButton(start.label), note = start.line)),
    )
}
