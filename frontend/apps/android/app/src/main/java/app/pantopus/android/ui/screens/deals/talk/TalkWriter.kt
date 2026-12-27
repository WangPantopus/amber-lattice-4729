@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.talk

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.deals.TalkAskDto
import app.pantopus.android.data.api.models.deals.TalkFormDto
import app.pantopus.android.data.api.models.deals.TalkPreviewResponse
import app.pantopus.android.data.api.models.deals.TalkQuestionDto
import app.pantopus.android.data.api.models.deals.TalkTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.TalkStep
import app.pantopus.android.data.deals.TalkWent
import app.pantopus.android.data.deals.TalksRepository
import app.pantopus.android.ui.screens.deals.DealWords
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What one of the sheets starts from. [key] names it, so that what was typed goes only back into the same one. */
internal sealed interface Writing {
    val key: String

    /** An offer: the first one of a helper, one on a bid, or the next one in a discussion. */
    data class Offer(
        override val key: String,
        /** "Suggest a change to Alex" */
        val title: String,
        val form: TalkFormDto,
        val poster: Boolean,
        val talkId: String? = null,
        val bidId: String? = null,
        /** What it answers: "$85 · 10–11 AM". */
        val table: String? = null,
        /** "On the table", or "Alex’s bid" before there is a discussion. */
        val tableIs: String = "On the table",
    ) : Writing

    /** What an offer or a bid leaves open: made of taps. */
    data class Ask(
        override val key: String,
        val name: String,
        /** "Sam’s $70 offer doesn’t say these yet." */
        val line: String,
        val items: List<TalkAskDto>,
        val bidId: String? = null,
    ) : Writing

    data class Answer(
        override val key: String,
        val question: TalkQuestionDto,
        /** "$70", of the offer it is about. */
        val price: String,
        val window: TaskWindow,
    ) : Writing
}

internal data class WriterUi(
    val writing: Writing? = null,
    val draft: OfferDraft = OfferDraft(),
    /** What isn't asked any more. */
    val left: Set<String> = emptySet(),
    val seen: Seen? = null,
    /** The listed extras, in place of the form. */
    val inExtras: Boolean = false,
    /** Why it can't go, over the buttons. */
    val problem: String? = null,
    val payouts: Boolean = false,
    val working: Boolean = false,
) {
    override fun toString(): String = "WriterUi"
}

/** The preview that was read is what is sent: exactly these terms. */
internal data class Seen(
    val terms: TalkTermsDto,
    val preview: TalkPreviewResponse,
) {
    override fun toString(): String = "Seen"
}

/**
 * The sheets behind "Suggest a change", "Suggest terms first", "Look at it", "Ask what's missing" and "Answer" (21, 22): one at
 * a time, over the page that holds this. An offer is read back by the server before it can be sent. A refusal keeps the sheet
 * and everything in it; when the page has moved on, the sheet closes and [onStale] says why.
 */
internal class TalkWriter(
    private val gigId: () -> String,
    private val talks: TalksRepository,
    private val saved: SavedStateHandle,
    private val scope: CoroutineScope,
    private val send: suspend (Writing, TalkStep) -> TalkWent,
    private val onSent: (Writing, TalkWent) -> Unit,
    private val onStale: (String) -> Unit,
    /** Whether the page behind the sheet is still the one it was opened on, and the words when it isn't. */
    private val outdated: () -> String? = { null },
) {
    private val _ui = MutableStateFlow(WriterUi())
    val ui: StateFlow<WriterUi> = _ui.asStateFlow()

    /** What was typed into a sheet that was put away by hand: it is there again while this page is open, for the same [Writing.key]. */
    private var away: ArrayList<String>? = null

    /** What was being written when the app was put away, by its [Writing.key]; null when nothing was. */
    val waiting: String? get() = saved.get<ArrayList<String>>(SAVED)?.firstOrNull()

    fun open(writing: Writing) {
        val kept = listOfNotNull(saved.get<ArrayList<String>>(SAVED), away).firstOrNull { it.firstOrNull() == writing.key }
        val draft =
            OfferDraft.fromJson(kept?.getOrNull(1))
                ?: when (writing) {
                    is Writing.Offer -> OfferDraft.from(writing.form)
                    is Writing.Answer, is Writing.Ask -> OfferDraft()
                }
        _ui.value = WriterUi(writing, draft, left = kept?.getOrNull(2)?.split(",")?.filter { it.isNotEmpty() }?.toSet().orEmpty())
        keep()
    }

    fun close() {
        if (_ui.value.working) return
        away = saved[SAVED]
        forget()
    }

    /** The page has moved on: the sheet goes, and nothing of it is sent. */
    private fun leave(words: String) {
        forget()
        onStale(words)
    }

    private fun forget() {
        saved.remove<ArrayList<String>>(SAVED)
        _ui.value = WriterUi()
    }

    private fun keep() {
        val now = _ui.value
        now.writing?.let { saved[SAVED] = arrayListOf(it.key, now.draft.toJson(), now.left.joinToString(",")) }
    }

    fun change(draft: OfferDraft) {
        _ui.update { it.copy(draft = draft, problem = null, payouts = false) }
        keep()
    }

    fun toggle(ask: String) {
        _ui.update { it.copy(left = if (ask in it.left) it.left - ask else it.left + ask, problem = null) }
        keep()
    }

    fun extras(open: Boolean) = _ui.update { it.copy(inExtras = open) }

    fun edit() = _ui.update { it.copy(seen = null, problem = null, payouts = false) }

    /** "See what changes" */
    fun look() {
        val now = _ui.value
        val writing = now.writing as? Writing.Offer ?: return
        if (now.working) return
        now.draft.problem(writing.form)?.let { wrong ->
            _ui.update { it.copy(problem = wrong) }
            return
        }
        val terms = now.draft.terms(writing.form)
        _ui.update { it.copy(working = true, problem = null) }
        scope.launch {
            val result = talks.preview(gigId(), terms, writing.talkId, writing.bidId)
            val moved = outdated()
            when {
                // A newer page came under the sheet meanwhile: this offer would answer something nobody has read.
                moved != null -> leave(moved)
                result is NetworkResult.Success -> _ui.update { it.copy(working = false, seen = Seen(terms, result.data)) }
                result is NetworkResult.Failure ->
                    if (result.error.code == CONFLICT) {
                        leave(result.error.message)
                    } else {
                        _ui.update { it.copy(working = false, problem = result.error.checked) }
                    }
            }
        }
    }

    private val NetworkError.checked: String get() = if (code == null) DealWords.NOT_CHECKED else message

    /** The one tap that sends something. */
    fun send() {
        val now = _ui.value
        val writing = now.writing ?: return
        if (now.working) return
        val step = stepOf(now, writing) ?: return
        _ui.update { it.copy(working = true, problem = null, payouts = false) }
        scope.launch { came(writing, send(writing, step)) }
    }

    /** What goes out, or null while something is missing: the sheet says what. */
    private fun stepOf(
        now: WriterUi,
        writing: Writing,
    ): TalkStep? =
        when (writing) {
            is Writing.Offer -> now.seen?.let { TalkStep.Offer(it.terms) }
            is Writing.Ask -> writing.items.map { it.id }.filterNot { it in now.left }.takeIf { it.isNotEmpty() }?.let { TalkStep.Ask(it) }
            is Writing.Answer -> {
                val wrong = now.draft.problem(writing.question, writing.window)
                if (wrong != null) _ui.update { it.copy(problem = wrong) }
                TalkStep.Answer(now.draft.reply(writing.question, writing.window)).takeIf { wrong == null }
            }
        }

    private fun came(
        writing: Writing,
        went: TalkWent,
    ) {
        when {
            went.sent || went.other != null -> {
                away = null
                forget()
                onSent(writing, went)
            }
            went.stale -> leave(went.said)
            else ->
                _ui.update {
                    it.copy(
                        working = false,
                        problem = went.said,
                        payouts = went.code in PAYOUTS_FIRST,
                        // What was refused is changed in the form; what may only have got lost is sent again from here.
                        seen = it.seen.takeUnless { went.outcome == TalkWent.Outcome.Refused },
                    )
                }
        }
    }

    private companion object {
        const val SAVED = "talk.writing"
        const val CONFLICT = 409
    }
}

internal val PAYOUTS_FIRST = setOf("payout_onboarding_required", "payout_required")

/** Why it didn't go, in the server's words or the app's own (contract section 11). */
internal val TalkWent.said: String
    get() =
        words ?: when (outcome) {
            TalkWent.Outcome.Unconfirmed -> DealWords.UNHEARD
            else -> DealWords.NOT_SENT
        }
