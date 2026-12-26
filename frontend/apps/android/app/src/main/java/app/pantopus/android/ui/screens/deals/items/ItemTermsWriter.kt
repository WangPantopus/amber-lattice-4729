@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.ItemTalkFormDto
import app.pantopus.android.data.api.models.deals.ItemTalkPreviewDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.ItemTalkWent
import app.pantopus.android.data.deals.ItemTalksRepository
import app.pantopus.android.data.deals.TalkWent
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the sheet for an offer for discussion starts from. [key] names it: what was typed goes only back into the same one. */
internal data class ItemWriting(
    val key: String,
    /** "Suggest a change to Alex" */
    val title: String,
    val form: ItemTalkFormDto,
    val buyer: Boolean,
    val talkId: String? = null,
    val offerId: String? = null,
    /** What it answers: "On the table" and "$370 · Collected today". */
    val table: Pair<String, String>? = null,
)

internal data class ItemWriterUi(
    val writing: ItemWriting? = null,
    val draft: ItemTermsDraft = ItemTermsDraft(),
    /** The preview that was read is what is sent: exactly these terms. */
    val seen: Pair<ItemTermsDto, ItemTalkPreviewDto>? = null,
    /** A seller's: what the amount leaves them. */
    val leaves: SumOf? = null,
    val problem: String? = null,
    val working: Boolean = false,
    val held: Boolean = false,
) {
    val isFree: Boolean get() = !working && !held

    override fun toString(): String = "ItemWriterUi"
}

/**
 * The sheet behind "Suggest terms first" and "Suggest a change" about an item: the form of an offer without its end and its note,
 * then a second look at it in the server's words. A refusal keeps the sheet and everything in it; when the page has moved on the
 * sheet closes, and [onStale] says why.
 */
@Suppress("LongParameterList")
internal class ItemTermsWriter(
    private val listingId: () -> String,
    private val talks: ItemTalksRepository,
    private val saved: SavedStateHandle,
    private val scope: CoroutineScope,
    private val send: suspend (ItemWriting, ItemTermsDto) -> ItemTalkWent,
    private val onSent: (ItemWriting, ItemTalkWent) -> Unit,
    private val onStale: (String) -> Unit,
    /** Whether the page behind the sheet is still the one it was opened on, and the words when it isn't. */
    private val outdated: () -> String? = { null },
) {
    private val _ui = MutableStateFlow(ItemWriterUi())
    val ui: StateFlow<ItemWriterUi> = _ui.asStateFlow()

    private val sum = SellerSum(scope, talks::youReceive)

    /** What was typed into a sheet that was put away by hand: there again while this page is open, for the same [ItemWriting.key]. */
    private var away: ArrayList<String>? = null

    /** What was being written when the app was put away, by its [ItemWriting.key]; null when nothing was. */
    val waiting: String? get() = saved.get<ArrayList<String>>(SAVED)?.firstOrNull()

    fun open(writing: ItemWriting) {
        val kept = listOfNotNull(saved.get<ArrayList<String>>(SAVED), away).firstOrNull { it.firstOrNull() == writing.key }
        _ui.value = ItemWriterUi(writing, ItemTermsDraft.fromJson(kept?.getOrNull(1)) ?: ItemTermsDraft.from(writing.form))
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
        _ui.value = ItemWriterUi()
    }

    private fun keep() {
        val now = _ui.value
        val writing = now.writing ?: return
        saved[SAVED] = arrayListOf(writing.key, now.draft.toJson())
        if (writing.buyer) return
        val item = dollarsToCents(now.draft.price)?.takeIf { it > 0 }
        val delivery = writing.form.way(ItemTermsDto.DELIVERY)?.priceCents?.takeIf { now.draft.way == ItemTermsDto.DELIVERY } ?: 0
        sum.of(item?.plus(delivery)) { line -> _ui.update { it.copy(leaves = line) } }
    }

    fun change(draft: ItemTermsDraft) {
        _ui.update { it.copy(draft = draft, problem = null) }
        keep()
    }

    fun edit() {
        _ui.update { it.copy(seen = null, problem = null) }
        hold()
    }

    /** "See what changes" */
    fun look() {
        val now = _ui.value
        val writing = now.writing ?: return
        if (!now.isFree) return
        val wrong = now.draft.problem(writing.form, free = false, anyTime = false)
        if (wrong != null) {
            _ui.update { it.copy(problem = wrong) }
            return
        }
        val terms = now.draft.terms(writing.form, free = false)
        _ui.update { it.copy(working = true, problem = null) }
        scope.launch {
            val answer = talks.preview(listingId(), terms, writing.talkId, writing.offerId)
            val moved = outdated()
            when {
                // A newer page came under the sheet meanwhile: this offer would answer something nobody has read.
                moved != null -> leave(moved)
                answer is NetworkResult.Success -> {
                    _ui.update { it.copy(working = false, seen = terms to answer.data) }
                    hold()
                }
                answer is NetworkResult.Failure ->
                    if (answer.error.code == CONFLICT) {
                        leave(answer.error.message)
                    } else {
                        val words = if (answer.error.isUnheard) DealWords.NOT_CHECKED else answer.error.message
                        _ui.update { it.copy(working = false, problem = words) }
                    }
            }
        }
    }

    /** The one tap that sends something. */
    fun send() {
        val now = _ui.value
        val writing = now.writing ?: return
        val terms = now.seen?.first ?: return
        if (!now.isFree) return
        _ui.update { it.copy(working = true, problem = null) }
        scope.launch {
            // Whoever leaves the page meanwhile has still sent it.
            val went = withContext(NonCancellable) { send(writing, terms) }
            when {
                went.sent || went.other != null -> {
                    away = null
                    forget()
                    onSent(writing, went)
                }
                went.stale -> leave(went.said)
                else ->
                    _ui.update {
                        // What was refused is changed in the form; what may only have got lost is sent again from here.
                        it.copy(
                            working = false,
                            problem = went.said,
                            seen = it.seen.takeUnless { _ -> went.outcome == TalkWent.Outcome.Refused },
                        )
                    }
            }
        }
    }

    private fun hold() {
        _ui.update { it.copy(held = true) }
        scope.launch {
            delay(HOLD)
            _ui.update { it.copy(held = false) }
        }
    }

    private companion object {
        const val SAVED = "itemTalk.writing"
        const val CONFLICT = 409
        const val HOLD = 1_500L
    }
}

/** Why it didn't go, in the server's words or the app's own. */
internal val ItemTalkWent.said: String
    get() = words ?: if (outcome == TalkWent.Outcome.Unconfirmed) DealWords.UNHEARD else DealWords.NOT_SENT

private const val GO = "go"
private const val BACK = "back"

@Composable
internal fun ItemTermsSheet(
    writer: ItemTermsWriter,
    online: Boolean,
) {
    val ui by writer.ui.collectAsStateWithLifecycle()
    val writing = ui.writing ?: return
    val warning = (ui.problem ?: DealWords.OFFLINE.takeIf { !online })?.let { DecisionFact(PantopusIcon.AlertCircle, it) }
    val preview = ui.seen?.second
    if (preview != null) {
        DecisionSheet(
            ui =
                DecisionUi(
                    icon = PantopusIcon.Pencil,
                    tone = CareTone.Sky,
                    title = preview.title,
                    warning = warning,
                    primary = DecisionButton(preview.button, GO, busy = ui.working, enabled = ui.isFree && online),
                    quiet = listOf(DecisionButton("Edit offer", BACK, enabled = !ui.working)),
                ),
            onButton = { if (it.key == GO) writer.send() else writer.edit() },
            onClose = writer::close,
            picture = {
                DealGroup {
                    ItemOfferCard("You, for discussion", preview.offer, leaves = preview.money?.rows?.receives)
                    preview.money?.let { ItemMoney(it) }
                    preview.turnsLine?.let { DealNote(it) }
                    preview.note?.let { DealNote(it) }
                }
            },
        )
        return
    }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Pencil,
                tone = CareTone.Sky,
                title = writing.title,
                subtitle = "This is for discussion. Nothing is sold.",
                warning = warning,
                primary = DecisionButton("See what changes", GO, busy = ui.working, enabled = ui.isFree && online),
                quiet = listOf(DecisionButton("Not now", BACK, enabled = !ui.working)),
            ),
        onButton = { if (it.key == GO) writer.look() else writer.close() },
        onClose = writer::close,
        takesKeyboard = true,
        picture = {
            DealGroup {
                writing.table?.let { (label, value) ->
                    DealRowsCard(Modifier.testTag("itemTalk.table"), listOf { DealRow(label, value) })
                }
                ItemTermsFields(
                    writing.form,
                    ui.draft,
                    writer::change,
                    free = false,
                    asking = null,
                    anyTime = false,
                    buyer = writing.buyer,
                    leaves = ui.leaves,
                )
            }
        },
    )
}
