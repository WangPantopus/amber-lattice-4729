@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.ItemTalkDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.TalkControlDto
import app.pantopus.android.data.api.models.deals.TalkDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.ItemTalkStep
import app.pantopus.android.data.deals.ItemTalkWent
import app.pantopus.android.data.deals.ItemTalksRepository
import app.pantopus.android.data.deals.TalkTap
import app.pantopus.android.data.deals.TalkWent
import app.pantopus.android.data.listing_offers.ListingOffersRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.talk.TalkViewModel
import app.pantopus.android.ui.screens.gigs.gigInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import javax.inject.Inject

data class ItemTalkUi(
    val talk: ItemTalkDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** It has ended for good, or it is between other people. */
    val gone: Boolean = false,
    /** At the top, over the newest page: why a step didn't go, or that there is a newer offer. */
    val notice: String? = null,
    /** The control that is working. */
    val busy: String? = null,
    /** Right after a step no button answers: "Send $385 offer" stands where "I like these terms" was. */
    val held: Boolean = false,
    /** Counts one's own steps that went through: the page goes back to its top. */
    val steps: Int = 0,
    /** This person's instructions have a page to go to. */
    val dealsOn: Boolean = false,
) {
    val isFree: Boolean get() = busy == null && !held

    override fun toString(): String = "ItemTalkUi"
}

/**
 * One discussion about an item, for one of its two people (docs/product/deal-agent/07-items-contract.md, section 9). It is read
 * when it opens, when the app comes back, once a minute while it is looked at, after every step and once the time to answer has
 * passed. A step is about the page that was on the screen; when that has moved on, the newest one is drawn and nothing is sent.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class ItemTalkViewModel
    @Inject
    constructor(
        private val talks: ItemTalksRepository,
        private val offers: ListingOffersRepository,
        private val switches: DealSwitches,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        val listingId: String = checkNotNull(saved[LISTING_KEY])
        private val talkId: String = checkNotNull(saved[TALK_KEY])
        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(ItemTalkUi())
        val ui: StateFlow<ItemTalkUi> = _ui.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        private val tap = TalkTap()
        private var following: Job? = null
        private var holding: Job? = null

        /** The revision the sheet was opened on: a newer page closes it. */
        private var openedOn = 0

        internal val writer =
            ItemTermsWriter(
                { listingId },
                talks,
                saved,
                viewModelScope,
                send = { _, terms ->
                    val moved = outdatedSheet()
                    if (moved == null) {
                        go(ItemTalkStep.Offer, terms)
                    } else {
                        ItemTalkWent(TalkWent.Outcome.NotSent, words = moved, stale = true)
                    }
                },
                onSent = { _, went -> say("Sent to ${went.talk?.with?.firstName ?: "them"}.") },
                onStale = ::notice,
                outdated = ::outdatedSheet,
            )

        init {
            viewModelScope.launch { switches.itemDealsOn.collect { on -> _ui.update { it.copy(dealsOn = on) } } }
        }

        fun follow() {
            following?.cancel()
            following =
                viewModelScope.launch {
                    while (isActive) {
                        if (_ui.value.busy == null && !writer.ui.value.working) read()
                        delay(untilNext())
                    }
                }
        }

        fun unfollow() {
            following?.cancel()
        }

        /** A minute, or less when the time to answer passes before that. */
        private fun untilNext(): Long {
            val left = gigInstant(_ui.value.talk?.answerBy)?.let { it.toEpochMilli() - Instant.now().toEpochMilli() + A_MOMENT }
            return if (left != null && left in 1..A_MINUTE) left else A_MINUTE
        }

        fun retry() {
            _ui.update { it.copy(loading = true, failed = false) }
            viewModelScope.launch { read() }
        }

        private suspend fun read(): ItemTalkDto? =
            when (val answer = talks.page(listingId, talkId)) {
                is NetworkResult.Success -> answer.data.also(::draw)
                is NetworkResult.Failure -> {
                    val gone = answer.error is NetworkError.Forbidden || answer.error == NetworkError.NotFound
                    _ui.update { it.copy(loading = false, failed = !gone && it.talk == null, gone = gone && it.talk == null) }
                    null
                }
            }

        private fun draw(talk: ItemTalkDto) {
            val before = _ui.value.talk?.revision
            _ui.update { it.copy(talk = talk, loading = false, failed = false, gone = false) }
            if (before != null && before != talk.revision) hold()
            val waiting = writer.waiting
            when {
                // While the sheet is being read back or sent, it notices by itself when that comes back.
                writer.ui.value.writing != null ->
                    if (!writer.ui.value.working) {
                        outdatedSheet()?.let { words ->
                            writer.close()
                            notice(words)
                        }
                    }
                // The app was put away with the sheet open: it opens again, on the same page only.
                waiting != null -> if (waiting == keyFor(talk)) edit(talk) else writer.close()
            }
        }

        /** An offer from a sheet is about the page the sheet was opened on: why it can't go any more, or null while that is still the page. */
        private fun outdatedSheet(): String? {
            val now = _ui.value.talk ?: return null
            return when {
                now.revision == openedOn -> null
                now.isLive -> "There’s a newer answer. Look at it first."
                else -> "Nothing was sent: this has ended."
            }
        }

        /** No button answers for a moment, so a second press on a yes never sends an offer. */
        private fun hold() {
            holding?.cancel()
            _ui.update { it.copy(held = true) }
            holding =
                viewModelScope.launch {
                    delay(HOLD)
                    _ui.update { it.copy(held = false) }
                }
        }

        // ---- the buttons ----

        /** A control was tapped, and its question (if it has one) was answered with yes. */
        fun press(control: TalkControlDto) {
            val talk = _ui.value.talk ?: return
            if (!control.enabled || !_ui.value.isFree || !online.value) return
            _ui.update { it.copy(notice = null) }
            when (control.kind) {
                TalkViewModel.AGREE -> step(control.kind, ItemTalkStep.Agree)
                TalkViewModel.PASS -> step(control.kind, ItemTalkStep.Pass)
                TalkViewModel.TAKE_OVER ->
                    outside(
                        control.kind,
                        "It’s yours now. Pantopus sends nothing more here.",
                        { it.agent?.on != true },
                    ) { talks.takeOver(talk) }
                TalkViewModel.EDIT -> edit(talk)
                SEND_OFFER -> talk.send?.let { send -> outside(control.kind, "Offer sent.", { it.isSettled }) { talks.sendOffer(send) } }
                ACCEPT ->
                    control.offerId?.let { offerId ->
                        val said = "Accepted. Everyone else is told."
                        outside(control.kind, said, { it.state == COMMITTED }) { offers.accept(listingId, offerId, control.termsKey) }
                    }
            }
        }

        /** Settled, and nothing left to send: the offer is there. */
        private val ItemTalkDto.isSettled: Boolean get() = state == TalkDto.AGREED && send == null

        private fun keyFor(talk: ItemTalkDto) = "${TalkViewModel.EDIT}:${talk.id}:${talk.revision}"

        private fun edit(talk: ItemTalkDto) {
            val form = talk.form ?: return
            openedOn = talk.revision
            writer.open(
                ItemWriting(
                    keyFor(talk),
                    "Suggest a change to ${talk.with.firstName}",
                    form,
                    buyer = !talk.isSeller,
                    talkId = talk.id,
                    table = talk.table?.offer?.let { "On the table" to it.priceLine },
                ),
            )
        }

        private suspend fun go(
            what: ItemTalkStep,
            terms: ItemTermsDto? = null,
        ): ItemTalkWent {
            val talk = _ui.value.talk ?: return ItemTalkWent(TalkWent.Outcome.NotSent)
            val went = withContext(NonCancellable) { talks.step(tap, talk, what, terms) }
            if (went.sent) _ui.update { it.copy(steps = it.steps + 1) }
            went.talk?.let { newest ->
                // One's own step makes the page newer, too: that closes nothing.
                openedOn = newest.revision
                draw(newest)
            }
            return went
        }

        /** A step without a sheet: what came of it is said at the top. */
        private fun step(
            kind: String,
            what: ItemTalkStep,
        ) = working(kind) {
            val went = go(what)
            if (!went.sent) notice(went.said)
        }

        /** Something that isn't a step of the discussion: what the page says afterwards decides whether it went. */
        private fun outside(
            kind: String,
            said: String,
            went: (ItemTalkDto) -> Boolean,
            send: suspend () -> NetworkResult<*>,
        ) = working(kind) {
            val error = (send() as? NetworkResult.Failure)?.error
            val now = read()
            val refused = error?.code in REFUSED
            when {
                error == null || (!refused && now != null && went(now)) -> {
                    _ui.update { it.copy(steps = it.steps + 1) }
                    say(said)
                }
                refused -> notice(error?.message.orEmpty())
                else -> notice(if (now != null) DealWords.NOT_SENT else DealWords.UNHEARD)
            }
        }

        private fun working(
            kind: String,
            block: suspend () -> Unit,
        ) {
            _ui.update { it.copy(busy = kind) }
            viewModelScope.launch {
                try {
                    withContext(NonCancellable) { block() }
                } finally {
                    _ui.update { it.copy(busy = null) }
                }
            }
        }

        private fun notice(words: String) = _ui.update { it.copy(notice = words) }

        private fun say(words: String) {
            _toast.value = ToastMessage(words, ToastKind.Success)
        }

        fun toastShown() {
            _toast.value = null
        }

        companion object {
            const val LISTING_KEY = "listingId"
            const val TALK_KEY = "talkId"
            const val SEND_OFFER = "talk_send_offer"
            const val ACCEPT = "talk_accept"

            /** A button this build doesn't know is left out. */
            val KNOWN =
                setOf(TalkViewModel.AGREE, TalkViewModel.PASS, TalkViewModel.EDIT, TalkViewModel.TAKE_OVER, SEND_OFFER, ACCEPT)
            private const val COMMITTED = "committed"
            private const val HOLD = 1_500L
            private const val A_MOMENT = 1_000L
            private const val A_MINUTE = 60_000L
            private val REFUSED = 400..499
        }
    }
