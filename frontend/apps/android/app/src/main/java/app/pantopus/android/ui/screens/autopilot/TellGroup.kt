package app.pantopus.android.ui.screens.autopilot

import android.os.SystemClock
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.plans.PlanTellActionDto
import app.pantopus.android.data.plans.PlanTellDto
import app.pantopus.android.data.plans.PlanTellRepository
import app.pantopus.android.data.plans.SentTell
import app.pantopus.android.data.plans.TellResult
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/*
 * "Tell your walking group?" (`plan_messages`; docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4): the
 * exact words, who finds them in the plan's chat, who doesn't, and what happens if the host does nothing. Nothing goes out
 * before the tap.
 */

/** Which plan's group, and about what. */
object TellKeys {
    const val PLAN = "tellPlanId"

    /** `weather` or `table`. */
    const val ABOUT = "tellAbout"

    /** The table that fell through. */
    const val REQUEST = "tellRequestId"
}

data class TellUi(
    val page: PlanTellDto? = null,
    /** It couldn't be read. With [overWords] there is no one to tell any more, in the server's words. */
    val failed: Boolean = false,
    val overWords: String? = null,
    val isOver: Boolean = false,
    /** The host's own words, once they have changed them. */
    val words: String? = null,
    val editing: Boolean = false,
    val sending: Boolean = false,
    /** Not known whether it arrived: the same words with the same id again. */
    val unsure: SentTell? = null,
    val problem: String? = null,
    /** "Sent to 6 people", and who. */
    val sent: Pair<String, String>? = null,
) {
    val text: String get() = unsure?.text ?: words ?: page?.text.orEmpty()

    /** With no forecast to speak of there are no words to start from: they are the host's from the first letter. */
    val writes: Boolean get() = unsure == null && (editing || page?.text?.isEmpty() == true)
}

@HiltViewModel
class TellGroupViewModel
    @Inject
    constructor(
        private val repo: PlanTellRepository,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        private val planId = saved.get<String>(TellKeys.PLAN).orEmpty()
        private val about = if (saved.get<String>(TellKeys.ABOUT) == TABLE) TABLE else "weather"
        private val requestId = saved.get<String>(TellKeys.REQUEST)?.takeIf { it.isNotBlank() }
        private val name = "$planId:$about:${requestId.orEmpty()}"

        val online: StateFlow<Boolean> = network.isOnline
        val isTable: Boolean get() = about == TABLE

        private val _ui = MutableStateFlow(TellUi())
        val ui: StateFlow<TellUi> = _ui.asStateFlow()

        init {
            repo.draft(name)?.let { kept ->
                _ui.update {
                    it.copy(
                        words = kept.words,
                        editing = kept.words != null,
                        unsure = kept.unsure,
                        problem = MAYBE_SENT.takeIf { kept.unsure != null },
                    )
                }
            }
            read()
        }

        fun read() {
            _ui.update { it.copy(failed = false) }
            viewModelScope.launch {
                when (val result = repo.read(planId, about, requestId)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.withPage(result.data) }
                        keep()
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            val over = result.error.code in OVER
                            it.copy(failed = true, isOver = over, overWords = result.error.message.takeIf { over })
                        }
                }
            }
        }

        /** The one that may have been sent has arrived: they were told, and the next message has a number of its own. */
        private fun TellUi.withPage(page: PlanTellDto): TellUi {
            val arrived = unsure != null && page.told != null && page.send?.clientMessageId != unsure.id
            return if (arrived) copy(page = page, unsure = null, words = null, editing = false, problem = null) else copy(page = page)
        }

        /** The buttons may still be moving under the finger that asked to edit. */
        private var editedAt = -REST_MS

        fun edit() {
            editedAt = SystemClock.uptimeMillis()
            _ui.update { it.copy(words = it.text, editing = true, problem = null) }
            keep()
        }

        fun type(words: String) {
            _ui.update { it.copy(words = words.take(MOST_LETTERS), problem = null) }
            keep()
        }

        private fun keep() = _ui.value.let { repo.keep(name, PlanTellRepository.Draft(it.words, it.unsure)) }

        fun send() {
            val ui = _ui.value
            val page = ui.page ?: return
            val action = page.send ?: return
            // The buttons may still be moving after "Edit the message": a tap then was meant for it.
            val settled = SystemClock.uptimeMillis() - editedAt >= REST_MS
            val ready = online.value && ui.text.isNotBlank() && settled
            if (ui.sending || !ready) return
            val message = ui.unsure ?: SentTell(ui.text.trim(), action.roomId.orEmpty(), action.clientMessageId.orEmpty())
            _ui.update { it.copy(sending = true, problem = null) }
            // From here on it may have arrived, also for a sheet that is closed and opened again meanwhile.
            repo.keep(name, PlanTellRepository.Draft(ui.words, message))
            viewModelScope.launch {
                withContext(NonCancellable) {
                    val result = repo.send(message)
                    _ui.update {
                        when (result) {
                            TellResult.Sent -> it.copy(sending = false, unsure = null, words = null, sent = sentWords(page))
                            // A no to the second try says nothing about the first: its words stay as they went out.
                            is TellResult.Refused ->
                                it.copy(sending = false, unsure = ui.unsure, problem = result.words?.ifBlank { null } ?: NOT_SENT)
                            TellResult.Unsure -> it.copy(sending = false, unsure = message, editing = false, problem = MAYBE_SENT)
                        }
                    }
                    keep()
                }
            }
        }

        private fun sentWords(page: PlanTellDto): Pair<String, String> {
            val people = page.goesTo?.count ?: 0
            val who = listOfNotNull(page.goesTo?.names, page.notReached?.line).joinToString(" ") { it.trimEnd('.') + "." }
            return "Sent to $people ${if (people == 1) "person" else "people"}" to who
        }

        companion object {
            const val MOST_LETTERS = 2_000
            const val NOT_SENT = "That didn't send. Try again."
            const val MAYBE_SENT = "We don't know yet if that was sent. Try again: it can't arrive twice."
            private const val TABLE = "table"
            private const val REST_MS = 500L

            /** Canceled or over, not theirs, or gone. */
            private val OVER = setOf(403, 404, 409)
        }
    }

private const val CLOSE = "close"
private const val AGAIN = "try_again"
private const val EDIT = "edit"
private const val CHANGE = "plan_change"
private const val SEND = "plan_tell"

@Composable
fun TellGroupSheet(
    onClose: () -> Unit,
    onChangePlan: (PlanTellActionDto) -> Unit,
    viewModel: TellGroupViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val field: (@Composable () -> Unit)? =
        if (ui.writes && ui.sent == null) {
            {
                MessageField(
                    "Your message",
                    ui.words.orEmpty(),
                    viewModel::type,
                    enabled = !ui.sending,
                    most = TellGroupViewModel.MOST_LETTERS,
                    tag = "tell.words",
                    takesKeyboard = ui.editing,
                )
            }
        } else {
            null
        }
    val waiting: @Composable () -> Unit = {
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Shimmer(width = 320.dp, height = 96.dp, cornerRadius = 16.dp, modifier = Modifier.fillMaxWidth())
            Shimmer(width = 220.dp, height = 18.dp)
        }
    }
    DecisionSheet(
        tellUi(ui, online, viewModel.isTable),
        onButton = { button ->
            when (button.key) {
                CLOSE -> onClose()
                AGAIN -> viewModel.read()
                EDIT -> viewModel.edit()
                CHANGE -> ui.page?.change?.let(onChangePlan)
                SEND -> viewModel.send()
            }
        },
        onClose = onClose,
        picture = field ?: waiting.takeIf { ui.page == null && !ui.failed },
        takesKeyboard = field != null,
    )
}

private fun tellUi(
    ui: TellUi,
    online: Boolean,
    isTable: Boolean,
): DecisionUi {
    val sent = ui.sent
    val page = ui.page
    val tone = if (isTable) CareTone.Amber else CareTone.Sky
    return when {
        sent != null ->
            DecisionUi(
                PantopusIcon.Check,
                CareTone.Home,
                sent.first,
                sent.second.ifEmpty { null },
                outlined = DecisionButton("Close", CLOSE),
            )
        page != null -> pageUi(ui, page, online, tone)
        ui.isOver ->
            DecisionUi(PantopusIcon.Users, tone, "There is no one to tell now", ui.overWords, outlined = DecisionButton("Close", CLOSE))
        ui.failed ->
            DecisionUi(
                PantopusIcon.Users,
                tone,
                "Couldn't load the message",
                "It may be your connection, or it may be us. No one has been told.",
                outlined = DecisionButton("Try again", AGAIN),
                quiet = listOf(DecisionButton("Not now", CLOSE)),
            )
        else -> DecisionUi(PantopusIcon.Users, tone, "Tell the group", quiet = listOf(DecisionButton("Close", CLOSE)))
    }
}

private fun warningOf(
    ui: TellUi,
    online: Boolean,
): DecisionFact? =
    if (online) {
        ui.problem?.let { DecisionFact(PantopusIcon.AlertCircle, it) }
    } else {
        DecisionFact(PantopusIcon.WifiOff, "You're offline. Nothing is sent until you press the button again.")
    }

private fun sendButton(
    ui: TellUi,
    label: String,
    online: Boolean,
) = DecisionButton(if (ui.sending) "Sending…" else label, SEND, busy = ui.sending, enabled = online && ui.text.isNotBlank())

private fun pageUi(
    ui: TellUi,
    page: PlanTellDto,
    online: Boolean,
    tone: CareTone,
): DecisionUi {
    val send = page.send
    val change = page.change
    // Nobody is in yet: there is nothing to send, and the server says so.
    val reach = page.goesTo?.let { DecisionFact(if (send == null) PantopusIcon.Users else PantopusIcon.MessageCircle, it.line, it.names) }
    // Not once they have written something: leaving would look like losing their words.
    val mayChange = !ui.writes || ui.words.isNullOrBlank()
    // While the words are written every button keeps its place: what sends is never where "Edit the message" just was.
    val others =
        listOfNotNull(
            DecisionButton("Edit the message", EDIT, enabled = !ui.sending && !ui.writes)
                .takeIf { send != null && ui.unsure == null && page.text.isNotEmpty() },
            change?.let { DecisionButton(it.label, CHANGE, enabled = !ui.sending && mayChange) },
        )
    return DecisionUi(
        PantopusIcon.Users,
        tone,
        page.title,
        page.line,
        message = ui.text.takeIf { send != null && !ui.writes },
        facts =
            listOfNotNull(
                reach,
                page.notReached?.let { DecisionFact(PantopusIcon.UserX, it.line) },
                page.betterTime?.let { DecisionFact(PantopusIcon.Sun, it.line) },
            ),
        alreadyDone = page.told?.line?.takeIf { it.isNotBlank() },
        warning = if (send == null) null else warningOf(ui, online),
        primary = send?.let { sendButton(ui, it.label, online) },
        quiet = others.ifEmpty { listOf(DecisionButton("Close", CLOSE, enabled = !ui.sending)) },
        // Once it may have arrived, "no one is told" may not be true any more.
        ifNothing = page.nothingLine.takeIf { send != null && ui.unsure == null && !ui.sending },
    )
}
