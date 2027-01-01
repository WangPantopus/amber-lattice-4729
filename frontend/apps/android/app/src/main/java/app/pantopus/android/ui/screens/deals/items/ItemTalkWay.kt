@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.ItemTalkDto
import app.pantopus.android.data.api.models.deals.ItemTalkFormDto
import app.pantopus.android.data.api.models.deals.ItemTalkListDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemTalksRepository
import app.pantopus.android.data.deals.TalkTap
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The first step of a discussion about an item, from a page outside it: "Suggest terms first" on a listing, "Suggest a change" on
 * a waiting offer. Once it is there, [onOpen] goes to it. When the answer got lost, [find] looks for the one it may have begun.
 */
@Suppress("LongParameterList")
internal class ItemTalkBeginner(
    private val listingId: String,
    private val talks: ItemTalksRepository,
    saved: SavedStateHandle,
    scope: CoroutineScope,
    /** The id of the discussion there is now, about an offer or the buyer's own. */
    private val find: suspend (offerId: String?) -> NetworkResult<String?>,
    onOpen: (talkId: String) -> Unit,
    onStale: (words: String) -> Unit,
) {
    private val tap = TalkTap()
    val writer =
        ItemTermsWriter(
            { listingId },
            talks,
            saved,
            scope,
            send = { writing, terms -> talks.begin(tap, listingId, writing.offerId, terms) { lookUp(writing.offerId) } },
            onSent = { _, went -> (went.talk?.id ?: went.other)?.let(onOpen) },
            onStale = onStale,
        )

    private suspend fun lookUp(offerId: String?): NetworkResult<ItemTalkDto?> =
        when (val found = find(offerId)) {
            is NetworkResult.Failure -> found
            is NetworkResult.Success -> found.data?.let { talks.page(listingId, it) } ?: NetworkResult.Success(null)
        }

    /** A buyer's own terms, before there is an offer. */
    fun terms(form: ItemTalkFormDto) = writer.open(ItemWriting(TERMS, "Suggest terms", form, buyer = true))

    /** A seller's on an offer that waits. */
    fun offer(
        offerId: String,
        name: String,
        form: ItemTalkFormDto,
        title: String,
    ) = writer.open(
        ItemWriting(OFFER + offerId, "Suggest a change to $name", form, buyer = false, offerId = offerId, table = "$name’s offer" to title),
    )

    companion object {
        const val TERMS = "terms"
        const val OFFER = "offer:"
    }
}

/** A buyer's own discussion on a listing, or that one can begin. */
@HiltViewModel
class ItemTalkWayViewModel
    @Inject
    constructor(
        private val talks: ItemTalksRepository,
        private val switches: DealSwitches,
        saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val listingId: String = checkNotNull(saved[LISTING_KEY])
        val online: StateFlow<Boolean> = network.isOnline
        private val _list = MutableStateFlow<ItemTalkListDto?>(null)
        val list: StateFlow<ItemTalkListDto?> = _list.asStateFlow()
        private val _opens = MutableStateFlow<String?>(null)

        /** The discussion that was just begun: its page opens. */
        val opens: StateFlow<String?> = _opens.asStateFlow()
        private val _stale = MutableStateFlow<String?>(null)

        /** Why the sheet closed without sending anything. */
        val stale: StateFlow<String?> = _stale.asStateFlow()

        internal val beginner =
            ItemTalkBeginner(
                listingId,
                talks,
                saved,
                viewModelScope,
                find = {
                    when (val now = talks.list(listingId)) {
                        is NetworkResult.Success -> NetworkResult.Success(now.data.talks.firstOrNull()?.id)
                        is NetworkResult.Failure -> now
                    }
                },
                onOpen = { _opens.value = it },
                onStale = { words ->
                    _stale.value = words
                    load()
                },
            )

        /** With the switch off nothing is asked for, and a discussion that is there opens from its notice. */
        fun load() {
            if (!switches.itemTalksOn.value) return
            viewModelScope.launch {
                (talks.list(listingId) as? NetworkResult.Success)?.let { answer ->
                    _list.value = answer.data
                    // The app was put away with the sheet open.
                    val form = answer.data.start?.form
                    if (beginner.writer.waiting == ItemTalkBeginner.TERMS && form != null) beginner.terms(form)
                }
            }
        }

        fun suggest() {
            _list.value?.start?.let { beginner.terms(it.form) }
        }

        fun opened() {
            _opens.value = null
        }

        fun staleShown() {
            _stale.value = null
        }

        companion object {
            const val LISTING_KEY = "listingId"
        }
    }

/** Reading, the sheet and the way into the discussion it began; what it says is drawn by the listing's page itself. */
@Composable
internal fun ItemTalkWayHost(
    viewModel: ItemTalkWayViewModel,
    onTalk: (talkId: String) -> Unit,
    onSay: (String) -> Unit,
) {
    val opens by viewModel.opens.collectAsStateWithLifecycle()
    val stale by viewModel.stale.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.load() }
    LaunchedEffect(opens) {
        opens?.let {
            viewModel.opened()
            onTalk(it)
        }
    }
    LaunchedEffect(stale) {
        stale?.let {
            viewModel.staleShown()
            onSay(it)
        }
    }
    ItemTermsSheet(viewModel.beginner.writer, online)
}
