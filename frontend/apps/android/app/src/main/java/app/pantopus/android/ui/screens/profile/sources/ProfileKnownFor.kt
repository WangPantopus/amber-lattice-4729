@file:Suppress("LongMethod", "TooManyFunctions", "MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.profile.KnownForReason
import app.pantopus.android.data.profile.KnownForSheet
import app.pantopus.android.data.profile.ProfileKnownForRepository
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.profile.ProfileAvatar
import app.pantopus.android.ui.screens.profile.ProfileIconButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

// Known for (board 14; CONTRACT P3.2): one sentence about the person, written by someone who shares a record with them,
// shown only once the person says so. The writer's sheet, the writer's own line taken back, every line opened, and the
// person's own "Lines for you" (show it or keep it hidden, hide or show any time, up to two on top).

/** Every line opened over the page: loading, read, or not read. [owner]: the person's own lines, with their status. */
sealed interface KnownForListState {
    data object Loading : KnownForListState

    data class Ready(
        val lines: List<KnownForLine>,
        val owner: Boolean,
        val onTop: List<String> = emptyList(),
    ) : KnownForListState

    data object Failed : KnownForListState
}

/** The writer's sheet: being read, ready, refused (the single answer), or written. */
sealed interface KnownForSheetState {
    data object Loading : KnownForSheetState

    data class Ready(
        val sheet: KnownForSheet,
        val saving: Boolean = false,
        val problem: String? = null,
    ) : KnownForSheetState

    data class Refused(
        val message: String,
    ) : KnownForSheetState

    data object Written : KnownForSheetState
}

@HiltViewModel
class ProfileKnownForViewModel
    @Inject
    constructor(
        private val repo: ProfileKnownForRepository,
    ) : ViewModel() {
        private val _list = MutableStateFlow<KnownForListState?>(null)
        val list: StateFlow<KnownForListState?> = _list.asStateFlow()

        private val _sheet = MutableStateFlow<KnownForSheetState?>(null)
        val sheet: StateFlow<KnownForSheetState?> = _sheet.asStateFlow()

        private val _busy = MutableStateFlow<Set<String>>(emptySet())
        val busy: StateFlow<Set<String>> = _busy.asStateFlow()

        private val _notice = MutableStateFlow<String?>(null)
        val notice: StateFlow<String?> = _notice.asStateFlow()

        /** Moves after each change, so the page is read again. */
        private val _changed = MutableStateFlow(0)
        val changed: StateFlow<Int> = _changed.asStateFlow()

        private var listFor: Pair<String, String?>? = null
        private var listOwner = false

        /** Every line this viewer may read about [userId]; the person's own page reads all of theirs, with status. */
        fun openList(
            userId: String,
            owner: Boolean,
            audience: String?,
        ) {
            listFor = userId to audience
            listOwner = owner
            _list.value = KnownForListState.Loading
            readList()
        }

        private fun readList() {
            val (userId, audience) = listFor ?: return
            viewModelScope.launch {
                _list.value =
                    if (listOwner) {
                        when (val r = repo.mine()) {
                            is NetworkResult.Success -> KnownForListState.Ready(r.data.lines, owner = true, onTop = r.data.onTop)
                            is NetworkResult.Failure -> KnownForListState.Failed
                        }
                    } else {
                        when (val r = repo.lines(userId, audience)) {
                            is NetworkResult.Success -> KnownForListState.Ready(r.data, owner = false)
                            is NetworkResult.Failure -> KnownForListState.Failed
                        }
                    }
            }
        }

        fun closeList() {
            listFor = null
            _list.value = null
        }

        fun openSheet(username: String) {
            _sheet.value = KnownForSheetState.Loading
            viewModelScope.launch {
                _sheet.value =
                    when (val r = repo.sheet(username)) {
                        is NetworkResult.Success -> KnownForSheetState.Ready(r.data)
                        is NetworkResult.Failure -> KnownForSheetState.Refused(sentence(r.error, CANNOT_WRITE))
                    }
            }
        }

        fun closeSheet() {
            _sheet.value = null
        }

        fun write(
            username: String,
            text: String,
            reason: KnownForReason,
            showNameOnLinks: Boolean,
        ) {
            val ready = _sheet.value as? KnownForSheetState.Ready ?: return
            _sheet.value = ready.copy(saving = true, problem = null)
            viewModelScope.launch {
                when (val r = repo.write(username, text.trim(), reason, showNameOnLinks)) {
                    is NetworkResult.Success -> {
                        _sheet.value = KnownForSheetState.Written
                        _changed.update { it + 1 }
                    }
                    is NetworkResult.Failure ->
                        _sheet.value = ready.copy(saving = false, problem = sentence(r.error, "Couldn't add your line. Try again."))
                }
            }
        }

        fun takeBack(lineId: String) = act(lineId, "Taken back.") { repo.takeBack(lineId) }

        fun setShown(
            lineId: String,
            shown: Boolean,
        ) = act(lineId, if (shown) "Shown." else "Hidden. Only you see it.") { repo.setShown(lineId, shown) }

        /** Puts a shown line on top (at most two: the oldest on top steps down), or takes it off the top. */
        fun toggleOnTop(lineId: String) {
            val ready = _list.value as? KnownForListState.Ready ?: return
            val next =
                if (lineId in ready.onTop) ready.onTop - lineId else (ready.onTop + lineId).takeLast(ON_TOP_MOST)
            act(lineId, null) { repo.setOnTop(next) }
        }

        fun dismissNotice() {
            _notice.value = null
        }

        private fun act(
            key: String,
            done: String?,
            call: suspend () -> NetworkResult<Unit>,
        ) {
            if (key in _busy.value) return
            _busy.update { it + key }
            viewModelScope.launch {
                val result = call()
                _busy.update { it - key }
                when (result) {
                    is NetworkResult.Success -> {
                        done?.let { _notice.value = it }
                        _changed.update { it + 1 }
                        if (_list.value != null) readList()
                    }
                    is NetworkResult.Failure -> _notice.value = sentence(result.error, "Couldn't change that. Try again.")
                }
            }
        }

        private fun sentence(
            error: NetworkError,
            otherwise: String,
        ): String =
            when (error) {
                NetworkError.NotFound -> CANNOT_WRITE.takeIf { otherwise == CANNOT_WRITE } ?: "That isn't there any more."
                is NetworkError.ClientError -> error.message
                else -> otherwise
            }

        private companion object {
            const val CANNOT_WRITE = "You can't write a line here."
            const val ON_TOP_MOST = 2
        }
    }

/** What Known for does on the page (null where nobody signed in can act: a preview, a signed-out read). */
internal class KnownForActions(
    val onWrite: () -> Unit,
    val onTakeBack: (KnownForLine) -> Unit,
    val onShow: (KnownForLine, Boolean) -> Unit,
    val busy: Set<String>,
)

/**
 * A Known-for line: the words, who wrote it (by name where this view may) and when, and what it is tied to. The page's
 * own Known for card leaves the tie out ([showTie] false), as the web's KnownForBlock does; All lines shows it.
 */
@Composable
internal fun KnownForLineView(
    item: KnownForLine,
    onTakeBack: (() -> Unit)?,
    showTie: Boolean = true,
) {
    var confirm by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.semantics(mergeDescendants = true) { }) {
            Text(text = item.line.text, style = SourcesType.body)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (item.whoName != null || item.whoPortrait != null) {
                    ProfileAvatar(name = item.whoName.orEmpty(), photoUrl = item.whoPortrait, seed = item.whoUserId, size = 22.dp)
                }
                val who = listOfNotNull(item.whoName, item.whoDid, item.whenText).joinToString(" · ")
                Text(text = listOf(item.line.ink.word, who).filter { it.isNotEmpty() }.joinToString(" · "), style = SourcesType.caption)
            }
            item.tiedTo?.takeIf { showTie }?.let { Text(it, style = SourcesType.caption.copy(color = PantopusColors.appTextMuted)) }
        }
        if (item.mine && onTakeBack != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Your line", style = SourcesType.caption)
                Text(
                    "Take it back",
                    style = SourcesType.link,
                    modifier =
                        Modifier
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button) { confirm = true }
                            .padding(vertical = 14.dp)
                            .testTag("profileSources.knownFor.takeBack"),
                )
            }
        }
    }
    if (confirm && onTakeBack != null) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Take back your line?") },
            text = { Text("It leaves the page at once, and it still counts in your lines for this year.") },
            confirmButton = {
                TextButton(onClick = {
                    confirm = false
                    onTakeBack()
                }) { Text("Take it back", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Keep it") } },
        )
    }
}

/** "Write a line about Maria" and how many of the writer's lines are left this year. */
@Composable
internal fun WriteLineRow(
    write: KnownForWrite,
    onWrite: (() -> Unit)?,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(12.dp))
                .border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(12.dp))
                .then(if (onWrite != null) Modifier.clickable(role = Role.Button, onClick = onWrite) else Modifier)
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .semantics(mergeDescendants = true) { }
                .testTag("profileSources.knownFor.write"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(write.text, style = SourcesType.title)
            if (write.leftThisYear != null && write.of != null) {
                Text("${write.leftThisYear} of your ${write.of} lines left this year", style = SourcesType.caption)
            }
        }
    }
}

/** The person's own "Lines for you" on their first tab: each waiting line, Show it or Keep it hidden. */
@Composable
internal fun LinesForYouCard(
    block: ProfileBlock.LinesForYou,
    actions: KnownForActions?,
) {
    Column(
        Modifier.sourcesCard().padding(16.dp).testTag("profileSources.linesForYou"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SourcesOverline(block.title ?: "Lines for you", modifier = Modifier.semantics { heading() })
        block.lines.forEachIndexed { index, item ->
            if (index > 0) SourcesDivider()
            KnownForLineView(item, onTakeBack = null)
            Text("Waiting for you. Only you and the writer see it.", style = SourcesType.caption)
            val id = item.id
            if (actions != null && id != null) {
                val busy = id in actions.busy
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    LineChoice("Show it", primary = true, enabled = !busy, modifier = Modifier.weight(1f)) { actions.onShow(item, true) }
                    LineChoice("Keep it hidden", primary = false, enabled = !busy, modifier = Modifier.weight(1f)) {
                        actions.onShow(item, false)
                    }
                }
            }
        }
    }
}

@Composable
private fun LineChoice(
    title: String,
    primary: Boolean,
    enabled: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(if (primary && enabled) PantopusColors.primary600 else PantopusColors.appSurface)
                .then(
                    if (primary && enabled) Modifier else Modifier.border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(12.dp)),
                )
                .clickable(role = Role.Button, enabled = enabled, onClick = onClick)
                .padding(horizontal = 12.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            title,
            textAlign = TextAlign.Center,
            style =
                SourcesType.title.copy(
                    color =
                        when {
                            !enabled -> PantopusColors.appTextMuted
                            primary -> PantopusColors.appTextInverse
                            else -> PantopusColors.appText
                        },
                ),
        )
    }
}

/** Every line opened over the page ("All 6 lines"); for the person, every line about them with what they can do. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun KnownForListScreen(
    state: KnownForListState,
    firstName: String,
    busy: Set<String>,
    onClose: () -> Unit,
    onShow: (KnownForLine, Boolean) -> Unit,
    onToggleTop: (KnownForLine) -> Unit,
    onTakeBack: (KnownForLine) -> Unit,
) {
    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.knownForList")) {
        Row(
            modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ProfileIconButton(icon = PantopusIcon.ChevronLeft, label = "Back", onClick = onClose, iconSize = 24.dp)
            Text(
                "Known for",
                style = SourcesType.title,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            Spacer(Modifier.size(48.dp))
        }
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                if ((state as? KnownForListState.Ready)?.owner == true) "Lines about you" else "What people who were there say",
                style = SourcesType.h3,
                modifier = Modifier.semantics { heading() },
            )
            when (state) {
                KnownForListState.Loading ->
                    Box(
                        Modifier.fillMaxWidth().height(160.dp).clip(RoundedCornerShape(20.dp)).background(PantopusColors.appSurfaceSunken),
                    )
                KnownForListState.Failed -> Text("Couldn't open the lines. Try again in a moment.", style = SourcesType.secondary)
                is KnownForListState.Ready -> {
                    if (state.lines.isEmpty()) {
                        Text(
                            if (state.owner) {
                                "No lines yet. When someone you did something with writes one, it waits here for you."
                            } else {
                                "No lines to show yet."
                            },
                            style = SourcesType.secondary,
                        )
                    }
                    state.lines.forEach { item ->
                        Column(Modifier.sourcesCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            KnownForLineView(item, onTakeBack = { onTakeBack(item) }.takeIf { item.mine })
                            if (state.owner) OwnerLineControls(item, state.onTop, busy, onShow, onToggleTop)
                        }
                    }
                    if (!state.owner) {
                        Text(
                            "Lines are written by people who did something with $firstName, and show once $firstName says so.",
                            style = SourcesType.caption,
                        )
                    }
                }
            }
        }
    }
}

/** The person's own line: where it stands, and Show it, Keep it hidden, Hide it, or on top. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OwnerLineControls(
    item: KnownForLine,
    onTopIds: List<String>,
    busy: Set<String>,
    onShow: (KnownForLine, Boolean) -> Unit,
    onToggleTop: (KnownForLine) -> Unit,
) {
    val id = item.id
    val onTop = id != null && id in onTopIds
    Text(
        when (item.status) {
            "waiting" -> "Waiting for you. Only you and the writer see it."
            "hidden" -> "Hidden. Only you see it."
            else -> if (onTop) "Shown, on top." else "Shown."
        },
        style = SourcesType.caption,
    )
    val enabled = id != null && id !in busy
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when (item.status) {
            "waiting" -> {
                Pill("Show it", enabled) { onShow(item, true) }
                Pill("Keep it hidden", enabled) { onShow(item, false) }
            }
            "hidden" -> Pill("Show it", enabled) { onShow(item, true) }
            else -> {
                Pill("Hide it", enabled) { onShow(item, false) }
                Pill(if (onTop) "Take it off the top" else "Put it on top", enabled) { onToggleTop(item) }
            }
        }
    }
}

@Composable
private fun Pill(
    title: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Text(
        title,
        style =
            SourcesType.secondary.copy(
                color = if (enabled) PantopusColors.appText else PantopusColors.appTextMuted,
                fontWeight = FontWeight.SemiBold,
            ),
        modifier =
            Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(50))
                .clickable(role = Role.Button, enabled = enabled, onClick = onClick)
                .padding(vertical = 6.dp)
                .clip(RoundedCornerShape(50))
                .background(PantopusColors.appSurfaceSunken)
                .padding(horizontal = 14.dp, vertical = 8.dp),
    )
}

/**
 * The writer's sheet (board 14): why they may write (the thing they did together, picked when there is more than one),
 * the line in plain words, and their name on pages opened by a link (off). Signing it adds it; the person sees it
 * first and chooses whether it shows.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WriteLineSheet(
    state: KnownForSheetState,
    firstName: String,
    onDismiss: () -> Unit,
    onWrite: (text: String, reason: KnownForReason, nameOnLinks: Boolean) -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var text by rememberSaveable { mutableStateOf("") }
    var reasonIndex by rememberSaveable { mutableStateOf(0) }
    var nameOnLinks by rememberSaveable { mutableStateOf(false) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheet,
        containerColor = PantopusColors.appBg,
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 28.dp)
                .testTag("profileSources.knownFor.sheet"),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Write a line about $firstName", style = SourcesType.h3, modifier = Modifier.semantics { heading() })
            when (state) {
                KnownForSheetState.Loading -> Box(Modifier.fillMaxWidth().height(120.dp))
                is KnownForSheetState.Refused -> Text(state.message, style = SourcesType.body)
                KnownForSheetState.Written ->
                    Text("Signed and added. $firstName sees it first and chooses whether it shows.", style = SourcesType.body)
                is KnownForSheetState.Ready -> {
                    val reasons = state.sheet.reasons
                    if (reasons.size > 1) {
                        Text("Which thing you did together is your line tied to?", style = SourcesType.rowTitle)
                        Column(Modifier.selectableGroup()) {
                            reasons.forEachIndexed { i, reason ->
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 48.dp)
                                        .selectable(selected = i == reasonIndex, role = Role.RadioButton) { reasonIndex = i },
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    RadioButton(selected = i == reasonIndex, onClick = null)
                                    Text(
                                        reason.text,
                                        style = SourcesType.secondary.copy(color = PantopusColors.appText),
                                        modifier = Modifier.padding(start = 8.dp),
                                    )
                                }
                            }
                        }
                    } else {
                        reasons.firstOrNull()?.let { Text(it.text, style = SourcesType.secondary) }
                    }
                    OutlinedTextField(
                        value = text,
                        onValueChange = { text = it.take(state.sheet.maxChars) },
                        minLines = 2,
                        placeholder = { Text("Rebuilt our porch in a week and swept up every night.") },
                        supportingText = { Text("${text.length} of ${state.sheet.maxChars}. Plain words, no links.") },
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.fillMaxWidth().testTag("profileSources.knownFor.text"),
                    )
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .toggleable(value = nameOnLinks, role = Role.Switch) { nameOnLinks = it },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                "Show my name on pages opened by a link",
                                style = SourcesType.secondary.copy(color = PantopusColors.appText),
                            )
                            Text("Off: those pages say what you did, not who you are.", style = SourcesType.caption)
                        }
                        Switch(checked = nameOnLinks, onCheckedChange = null, colors = sourcesSwitchColors())
                    }
                    val left = state.sheet.leftThisYear
                    val of = state.sheet.of
                    if (left != null && of != null) Text("$left of your $of lines left this year", style = SourcesType.caption)
                    Text(
                        "Writing a line signs it with your name. $firstName sees it first and chooses whether it shows.",
                        style = SourcesType.caption,
                    )
                    state.problem?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.error)) }
                    val reason = reasons.getOrNull(reasonIndex)
                    PrimaryButton(
                        title = "Sign and add",
                        onClick = { reason?.let { onWrite(text, it, nameOnLinks) } },
                        isEnabled = text.isNotBlank() && reason != null && !state.saving,
                        isLoading = state.saving,
                        modifier = Modifier.fillMaxWidth().testTag("profileSources.knownFor.add"),
                    )
                }
            }
        }
    }
}
