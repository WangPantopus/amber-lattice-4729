@file:Suppress("LongMethod", "MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.profile.AskAnswer
import app.pantopus.android.data.profile.AskBox
import app.pantopus.android.data.profile.ProfileAskRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.firstTapClosesKeyboard
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

// Ask the record (CONTRACT P5.3, board 16, rule 4.9): Pantopus AI answers only from the Seen and Signed lines this
// viewer may see (Said ones only when asked for), and shows every line it used. The answer's words and lines are the
// server's; this screen only asks and draws. Questions are not kept here or on the server: closing it forgets them.

sealed interface AskBoxState {
    data object Loading : AskBoxState

    data object Failed : AskBoxState

    /** Who may not ask gets one sentence, the server's, with no reason in it. */
    data class Cannot(
        val message: String,
    ) : AskBoxState

    data class Ready(
        val box: AskBox,
    ) : AskBoxState
}

sealed interface AskTurnState {
    data object Asking : AskTurnState

    data class Answered(
        val answer: AskAnswer,
    ) : AskTurnState

    /** The server's words; [retry] only when Pantopus AI was unavailable (or the answer never came). */
    data class Error(
        val message: String,
        val retry: Boolean,
    ) : AskTurnState
}

data class AskTurn(
    val id: Int,
    val question: String,
    val includeSaid: Boolean,
    val state: AskTurnState,
)

data class AskRecordState(
    val box: AskBoxState = AskBoxState.Loading,
    val turns: List<AskTurn> = emptyList(),
    /** Questions left today, and of how many. */
    val left: Pair<Int, Int>? = null,
) {
    val asking: Boolean get() = turns.any { it.state == AskTurnState.Asking }
    val outOfQuestions: Boolean get() = left?.let { it.first <= 0 } == true
}

@HiltViewModel
class ProfileAskViewModel
    @Inject
    constructor(
        private val asks: ProfileAskRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(AskRecordState())
        val state: StateFlow<AskRecordState> = _state.asStateFlow()
        private var userId: String? = null
        private var nextId = 1

        fun open(personId: String) {
            if (userId == personId && _state.value.box !is AskBoxState.Failed) return
            userId = personId
            _state.value = AskRecordState()
            viewModelScope.launch {
                when (val result = asks.box(personId)) {
                    is NetworkResult.Success ->
                        _state.update {
                            it.copy(
                                box = AskBoxState.Ready(result.data),
                                left = result.data.leftToday?.let { left -> left to (result.data.of ?: left) },
                            )
                        }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(
                                box =
                                    when (val error = result.error) {
                                        NetworkError.NotFound -> AskBoxState.Cannot(CANNOT)
                                        is NetworkError.Forbidden -> AskBoxState.Cannot(error.reason ?: CANNOT)
                                        is NetworkError.ClientError -> AskBoxState.Cannot(error.message)
                                        else -> AskBoxState.Failed
                                    },
                            )
                        }
                }
            }
        }

        fun retryBox() {
            userId?.let {
                userId = null
                open(it)
            }
        }

        /** Asks [question]; [includeSaid] asks the same again with the person's own words, marked Said. */
        fun send(
            question: String,
            includeSaid: Boolean = false,
            replacing: Int? = null,
        ) {
            val words = question.replace(Regex("\\s+"), " ").trim()
            val person = userId ?: return
            val s = _state.value
            if (words.isEmpty() || s.asking || s.box !is AskBoxState.Ready) return
            val id = nextId++
            _state.update { st ->
                st.copy(turns = st.turns.filterNot { it.id == replacing } + AskTurn(id, words, includeSaid, AskTurnState.Asking))
            }
            viewModelScope.launch {
                val result = asks.ask(person, words, includeSaid)
                _state.update { st ->
                    val next =
                        when (result) {
                            is NetworkResult.Success -> AskTurnState.Answered(result.data)
                            is NetworkResult.Failure -> refusal(result.error)
                        }
                    val answered = (result as? NetworkResult.Success)?.data
                    st.copy(
                        turns = st.turns.map { if (it.id == id) it.copy(state = next) else it },
                        left = answered?.leftToday?.let { left -> left to (answered.of ?: st.left?.second ?: left) } ?: st.left,
                    )
                }
            }
        }

        /**
         * A question that wasn't answered, as the web shows it: the server's words; Try again only when Pantopus AI is
         * unavailable (503) or the server didn't answer at all.
         */
        private fun refusal(error: NetworkError): AskTurnState.Error =
            when (error) {
                NetworkError.NotFound -> AskTurnState.Error(CANNOT, retry = false)
                is NetworkError.Forbidden -> AskTurnState.Error(error.reason ?: CANNOT, retry = false)
                is NetworkError.ClientError -> AskTurnState.Error(error.message, retry = false)
                is NetworkError.Server -> AskTurnState.Error(UNAVAILABLE, retry = error.code == UNAVAILABLE_STATUS)
                else -> AskTurnState.Error(UNAVAILABLE, retry = true)
            }

        private companion object {
            // The server's own words for these refusals (ask.js), which the web shows: a 404 and a 503 reach the app
            // without their bodies.
            const val CANNOT = "You can't ask about this record."
            const val UNAVAILABLE = "Pantopus AI can't answer right now. Try again later."
            const val UNAVAILABLE_STATUS = 503
        }
    }

/** Ask the record, over the page (board 16): the intro, the questions and answers, suggestions, and the box. */
@Composable
internal fun ProfileAskRecordScreen(
    session: String,
    userId: String,
    firstName: String,
    onClose: () -> Unit,
) {
    val vm: ProfileAskViewModel = hiltViewModel(key = "ask-$session")
    LaunchedEffect(session) { vm.open(userId) }
    val s by vm.state.collectAsStateWithLifecycle()
    var text by rememberSaveable(session) { mutableStateOf("") }
    BackHandler(onBack = onClose)
    val scroll = rememberScrollState()
    LaunchedEffect(s.turns.size, s.turns.lastOrNull()?.state) { scroll.animateScrollTo(scroll.maxValue) }
    val ready = (s.box as? AskBoxState.Ready)?.box
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.ask")) {
        EditorTopBar(title = "Ask the record", onClose = onClose, onSaveDraft = null, draftEnabled = false)
        Column(
            // With the keyboard up, the first tap here only puts it away: a question asked by mistake counts for the day.
            Modifier.weight(1f).firstTapClosesKeyboard().verticalScroll(scroll).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            when (val box = s.box) {
                AskBoxState.Loading -> {
                    Shimmer(height = 48.dp, cornerRadius = 12.dp, modifier = Modifier.fillMaxWidth())
                    Shimmer(width = 220.dp, height = 44.dp, cornerRadius = 22.dp)
                }
                AskBoxState.Failed ->
                    Column(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("Couldn't open this. Check your connection and try again.", style = SourcesType.body)
                        GhostButton(title = "Try again", onClick = vm::retryBox, modifier = Modifier.padding(top = 12.dp))
                    }
                is AskBoxState.Cannot -> Text(box.message, style = SourcesType.body.copy(color = PantopusColors.appTextSecondary))
                is AskBoxState.Ready -> {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        SourcesTile(PantopusIcon.Sparkles, PantopusColors.magicBg, PantopusColors.magic)
                        box.box.intro?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.appTextSecondary)) }
                    }
                    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        s.turns.forEach { turn ->
                            Turn(turn, firstName, outOfQuestions = s.outOfQuestions || s.asking, vm)
                        }
                    }
                    if (!s.outOfQuestions) Suggestions(box.box, s, onAsk = { vm.send(it) })
                }
            }
        }
        if (ready != null) {
            AskComposer(
                box = ready,
                firstName = firstName,
                text = text,
                onText = { text = it },
                state = s,
                onSend = {
                    vm.send(text)
                    text = ""
                },
            )
        }
    }
}

@Composable
private fun Turn(
    turn: AskTurn,
    firstName: String,
    outOfQuestions: Boolean,
    vm: ProfileAskViewModel,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // The question, as a bubble on the right.
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            Column(
                Modifier
                    .widthIn(max = 300.dp)
                    .clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomStart = 20.dp, bottomEnd = 6.dp))
                    .background(PantopusColors.primary600)
                    .padding(horizontal = 16.dp, vertical = 10.dp)
                    .testTag("profileSources.ask.question"),
            ) {
                Text(turn.question, style = SourcesType.body.copy(color = PantopusColors.appTextInverse, fontWeight = FontWeight.SemiBold))
                if (turn.includeSaid) Text("With Said lines", style = SourcesType.caption.copy(color = PantopusColors.appTextInverse))
            }
        }
        when (val state = turn.state) {
            AskTurnState.Asking -> Text("Reading $firstName's record…", style = SourcesType.secondary)
            is AskTurnState.Answered ->
                Answer(
                    answer = state.answer,
                    firstName = firstName,
                    onAskSaid = { vm.send(turn.question, includeSaid = true) }.takeIf { !turn.includeSaid },
                    busy = outOfQuestions,
                )
            is AskTurnState.Error ->
                Column(
                    Modifier.sourcesCard().padding(16.dp).testTag("profileSources.ask.error"),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(state.message, style = SourcesType.secondary.copy(color = PantopusColors.appText))
                    if (state.retry) {
                        Text(
                            "Try again",
                            style = SourcesType.link,
                            modifier =
                                Modifier
                                    .heightIn(min = 48.dp)
                                    .clickable(role = Role.Button) { vm.send(turn.question, turn.includeSaid, replacing = turn.id) }
                                    .padding(vertical = 14.dp),
                        )
                    }
                }
        }
    }
}

/** One answer: "From Maria's record", each section with the lines it used, the note and the day. */
@Composable
private fun Answer(
    answer: AskAnswer,
    firstName: String,
    onAskSaid: (() -> Unit)?,
    busy: Boolean,
) {
    Column(
        Modifier.sourcesCard().padding(16.dp).testTag("profileSources.ask.answer"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            Modifier.clip(RoundedCornerShape(50)).background(PantopusColors.magicBg).padding(horizontal = 10.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            PantopusIconImage(icon = PantopusIcon.Sparkles, contentDescription = null, size = 14.dp, tint = PantopusColors.magic)
            Text(
                "From $firstName's record",
                style = SourcesType.caption.copy(color = PantopusColors.magic, fontWeight = FontWeight.SemiBold),
            )
        }
        answer.sections.forEachIndexed { i, section ->
            if (i > 0) SourcesDivider()
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(section.text, style = SourcesType.title)
                section.lines.forEach { line -> InkLineRow(line = line, onOpen = null) }
            }
        }
        val answered = profileDayText(answer.answeredOn)?.let { "Answered $it." }
        listOfNotNull(answer.note, answered).joinToString(" ").takeIf { it.isNotEmpty() }?.let { Text(it, style = SourcesType.caption) }
        if (answer.note != null && onAskSaid != null) {
            Text(
                "Ask again with Said lines",
                style = SourcesType.link,
                modifier =
                    Modifier
                        .heightIn(min = 48.dp)
                        .clickable(enabled = !busy, role = Role.Button, onClick = onAskSaid)
                        .padding(vertical = 14.dp)
                        .testTag("profileSources.ask.withSaid"),
            )
        }
    }
}

/** Up to three of the server's suggested questions not asked yet. */
@Composable
private fun Suggestions(
    box: AskBox,
    s: AskRecordState,
    onAsk: (String) -> Unit,
) {
    val asked = s.turns.map { it.question.lowercase() }.toSet()
    val suggestions = box.suggestions.filter { it.lowercase() !in asked }.take(3)
    if (suggestions.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        suggestions.forEach { q ->
            Box(
                Modifier
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(22.dp))
                    .background(PantopusColors.appSurface)
                    .clickable(enabled = !s.asking, role = Role.Button) { onAsk(q) }
                    .padding(horizontal = 16.dp, vertical = 10.dp)
                    .alpha(if (s.asking) 0.6f else 1f)
                    .testTag("profileSources.ask.suggestion"),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(q, style = SourcesType.rowTitle)
            }
        }
    }
}

/** The box: the server's placeholder and length, Ask, and the count left today only at five or fewer. */
@Composable
private fun AskComposer(
    box: AskBox,
    firstName: String,
    text: String,
    onText: (String) -> Unit,
    state: AskRecordState,
    onSend: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(PantopusColors.appSurface)
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val canSend = text.isNotBlank() && !state.asking && !state.outOfQuestions
        Row(
            modifier = Modifier.keepsKeyboard(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val placeholder = box.placeholder ?: "Ask about $firstName"
            OutlinedTextField(
                value = text,
                onValueChange = { onText(it.replace('\n', ' ').take(box.maxChars)) },
                enabled = !state.outOfQuestions,
                placeholder = { Text(placeholder) },
                maxLines = 3,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { if (canSend) onSend() }),
                // Out of questions, the box is dimmed as the web's (opacity 60%).
                modifier =
                    Modifier
                        .weight(1f)
                        .alpha(if (state.outOfQuestions) 0.6f else 1f)
                        .semantics { contentDescription = placeholder }
                        .testTag("profileSources.ask.text"),
            )
            Box(
                Modifier
                    .size(48.dp)
                    // The whole button dims while it can't send (the web's opacity 50%), its fill too.
                    .alpha(if (canSend) 1f else 0.5f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(PantopusColors.primary600)
                    .clickable(enabled = canSend, role = Role.Button, onClick = onSend)
                    .semantics { contentDescription = "Ask" }
                    .testTag("profileSources.ask.send"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.ArrowUp,
                    contentDescription = null,
                    size = 20.dp,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
        state.left?.let { (left, of) ->
            if (state.outOfQuestions || left <= 5) {
                Text(
                    if (state.outOfQuestions) {
                        "You can ask $of questions a day. Try again tomorrow."
                    } else {
                        "$left of $of questions left today."
                    },
                    style = SourcesType.caption,
                )
            }
        }
    }
}
