@file:Suppress("LongMethod", "TooManyFunctions", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.profile.sources

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.blocks.BlocksRepository
import app.pantopus.android.data.profile.CardSheet
import app.pantopus.android.data.profile.DoorSetting
import app.pantopus.android.data.profile.ProfileDoorsRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.SubcomposeAsyncImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

// Doors and cards (CONTRACT P3.3, boards 1 and 20). "Doors Maria keeps open": up to five ways in, each opening what
// exists today (a message to the person that starts with the door's sentence, unsent; Send a card opens today's card
// flow), with "Leave your card" under them for a signed-in visitor. The person chooses their doors in an editor over
// the page, and reads "Cards left for you" on their own page. Cards are never shown to anyone else and never counted.

/** "November 24" (or "November 24, 2025" in another year) from a `YYYY-MM-DD` day. */
internal fun profileDayText(day: String?): String? {
    val date = day?.take(10)?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return null
    val pattern = if (date.year == LocalDate.now().year) "MMMM d" else "MMMM d, yyyy"
    return date.format(DateTimeFormatter.ofPattern(pattern, Locale.US))
}

// ── the person's own doors ─────────────────────────────────────────────────────

/** One kind of door: its key, the start of its sentence, a hint for the end, and whether it has one. */
data class DoorKind(
    val key: String,
    val placeholder: String,
    val hasEnd: Boolean,
) {
    fun start(firstName: String): String =
        when (key) {
            "hire" -> "Hire $firstName for"
            "ask" -> "Ask about"
            "borrow" -> "Borrow"
            "invite" -> "Invite to"
            else -> "Send a card"
        }
}

/** The fixed set (P3.3), in the order the boards list them. */
internal val DOOR_KINDS =
    listOf(
        DoorKind("hire", "carpentry and repairs", true),
        DoorKind("ask", "old windows and porches", true),
        DoorKind("borrow", "the 24-foot ladder", true),
        DoorKind("invite", "potlucks and work parties", true),
        DoorKind(ProfileDoorsRepository.SEND_CARD, "", false),
    )

data class DoorsEditorState(
    val loading: Boolean = true,
    val loadFailed: Boolean = false,
    val saving: Boolean = false,
    val rows: List<DoorSetting> = emptyList(),
    val problem: String? = null,
    /** The first door left unfinished after a save that stopped for it (its field takes the focus). */
    val unfinished: String? = null,
    val saved: Boolean = false,
    val initial: List<DoorSetting> = emptyList(),
) {
    val dirty: Boolean get() = rows != initial

    /** The chosen doors first, in the order they stand; the rest after, to add. */
    val ordered: List<DoorKind>
        get() =
            rows.mapNotNull {
                    r ->
                DOOR_KINDS.firstOrNull { it.key == r.key }
            } + DOOR_KINDS.filter { k -> rows.none { it.key == k.key } }

    fun index(key: String): Int = rows.indexOfFirst { it.key == key }

    /** The sentence as visitors will read it. */
    fun sentence(
        kind: DoorKind,
        firstName: String,
    ): String {
        val end = rows.getOrNull(index(kind.key))?.end?.trim().orEmpty()
        return when {
            !kind.hasEnd -> kind.start(firstName)
            end.isNotEmpty() -> "${kind.start(firstName)} $end"
            else -> "${kind.start(firstName)} …"
        }
    }
}

@HiltViewModel
class ProfileDoorsEditorViewModel
    @Inject
    constructor(
        private val doors: ProfileDoorsRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(DoorsEditorState())
        val state: StateFlow<DoorsEditorState> = _state.asStateFlow()

        fun load() {
            _state.update { it.copy(loading = true, loadFailed = false) }
            viewModelScope.launch {
                when (val result = doors.mine()) {
                    is NetworkResult.Success -> _state.update { it.copy(loading = false, rows = result.data, initial = result.data) }
                    is NetworkResult.Failure -> _state.update { it.copy(loading = false, loadFailed = true) }
                }
            }
        }

        fun set(
            key: String,
            on: Boolean,
        ) = _state.update { s ->
            when {
                on && (s.rows.size >= ProfileDoorsRepository.MOST || s.index(key) >= 0) -> s
                on -> s.copy(rows = s.rows + DoorSetting(key, "", "anyone"), problem = null)
                else -> s.copy(rows = s.rows.filterNot { it.key == key }, problem = null)
            }
        }

        fun setEnd(
            key: String,
            value: String,
        ) = _state.update { s ->
            s.copy(
                rows = s.rows.map { if (it.key == key) it.copy(end = value.take(ProfileDoorsRepository.END_MOST)) else it },
                unfinished = null,
            )
        }

        fun setOpenTo(
            key: String,
            openTo: String,
        ) = _state.update { s -> s.copy(rows = s.rows.map { if (it.key == key) it.copy(openTo = openTo) else it }) }

        fun move(
            key: String,
            by: Int,
        ) = _state.update { s ->
            val from = s.index(key)
            val to = from + by
            if (from < 0 || to !in s.rows.indices) s else s.copy(rows = s.rows.toMutableList().apply { add(to, removeAt(from)) })
        }

        /** Saves the whole list; stops first at a door whose sentence isn't finished. */
        fun save() {
            val s = _state.value
            if (s.saving) return
            val missing = s.rows.firstOrNull { r -> r.key != ProfileDoorsRepository.SEND_CARD && r.end.isBlank() }
            if (missing != null) {
                _state.update { it.copy(problem = "Finish each sentence you chose.", unfinished = missing.key) }
                return
            }
            _state.update { it.copy(saving = true, problem = null) }
            val rows = s.rows.map { it.copy(end = it.end.trim().replace(SPACES, " ")) }
            viewModelScope.launch {
                when (val result = doors.save(rows)) {
                    is NetworkResult.Success -> _state.update { it.copy(saving = false, saved = true, initial = it.rows) }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(
                                saving = false,
                                problem = (result.error as? NetworkError.ClientError)?.message ?: "Couldn't save your doors. Try again.",
                            )
                        }
                }
            }
        }

        private companion object {
            val SPACES = Regex("\\s+")
        }
    }

/**
 * "Your doors" over the page: up to five from the fixed set, each finished in the person's words and open to everyone
 * on Pantopus or to connections only, in the order they stand. [onClose] says whether they were saved.
 */
@Composable
internal fun ProfileDoorsEditor(
    session: String,
    firstName: String,
    onClose: (saved: Boolean) -> Unit,
) {
    val vm: ProfileDoorsEditorViewModel = hiltViewModel(key = "doorsEditor-$session")
    LaunchedEffect(session) { if (vm.state.value.loading) vm.load() }
    val s by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(s.saved) { if (s.saved) onClose(true) }
    var confirmLeave by remember { mutableStateOf(false) }
    val leave: () -> Unit = { if (s.dirty && !s.saved) confirmLeave = true else onClose(false) }
    BackHandler(onBack = leave)
    val focus = LocalFocusManager.current
    val ends = remember { mutableMapOf<String, FocusRequester>() }
    LaunchedEffect(s.unfinished) { s.unfinished?.let { key -> runCatching { ends[key]?.requestFocus() } } }

    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.doorsEditor")) {
        EditorTopBar(title = "Your doors", onClose = leave, onSaveDraft = null, draftEnabled = false)
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when {
                s.loading ->
                    Box(Modifier.semantics { contentDescription = "Opening your doors" }) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            repeat(3) { Shimmer(height = 64.dp, cornerRadius = 20.dp, modifier = Modifier.fillMaxWidth()) }
                        }
                    }
                s.loadFailed ->
                    Column(
                        Modifier.fillMaxWidth().padding(vertical = 24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text("Couldn't open your doors.", style = SourcesType.body.copy(color = PantopusColors.appTextSecondary))
                        GhostButton(title = "Try again", onClick = vm::load)
                    }
                else -> {
                    Text(
                        "Up to five ways people can reach you, each finished in your words. A door opens a message to you " +
                            "that starts with its sentence; Send a card opens the card flow. Who sees your doors is set in " +
                            "Share your profile.",
                        style = SourcesType.body.copy(color = PantopusColors.appTextSecondary),
                    )
                    s.ordered.forEach { kind ->
                        DoorEditorCard(
                            kind = kind,
                            state = s,
                            firstName = firstName,
                            focus = ends.getOrPut(kind.key) { FocusRequester() },
                            vm = vm,
                        )
                    }
                }
            }
        }
        Column(
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appBg)
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            s.problem?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.error)) }
            PrimaryButton(
                title = if (s.saving) "Saving…" else "Save doors",
                onClick = {
                    focus.clearFocus()
                    vm.save()
                },
                isEnabled = !s.loading && !s.loadFailed,
                isLoading = s.saving,
                modifier = Modifier.fillMaxWidth().testTag("profileSources.doorsEditor.save"),
            )
        }
    }
    if (confirmLeave) {
        AlertDialog(
            onDismissRequest = { confirmLeave = false },
            title = { Text("Leave without saving your doors?") },
            confirmButton = {
                TextButton(onClick = {
                    confirmLeave = false
                    onClose(false)
                }) { Text("Leave without saving", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmLeave = false }) { Text("Keep changing") } },
        )
    }
}

@Composable
private fun DoorEditorCard(
    kind: DoorKind,
    state: DoorsEditorState,
    firstName: String,
    focus: FocusRequester,
    vm: ProfileDoorsEditorViewModel,
) {
    val at = state.index(kind.key)
    val on = at >= 0
    val full = state.rows.size >= ProfileDoorsRepository.MOST
    val sentence = state.sentence(kind, firstName)
    Column(
        Modifier.sourcesCard().padding(16.dp).testTag("profileSources.doorsEditor.${kind.key}"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = on, enabled = on || !full, role = Role.Switch) { vm.set(kind.key, it) }
                .alpha(if (on || !full) 1f else 0.5f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(sentence, style = SourcesType.title)
                if (on) Text("${at + 1} of ${state.rows.size}", style = SourcesType.caption)
            }
            Switch(checked = on, onCheckedChange = null, enabled = on || !full, colors = sourcesSwitchColors())
        }
        if (!on) return@Column
        val row = state.rows[at]
        if (kind.hasEnd) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${kind.start(firstName)} …", style = SourcesType.secondary, modifier = Modifier.weight(1f))
                    Text(
                        "${row.end.length} of ${ProfileDoorsRepository.END_MOST}",
                        style = SourcesType.caption,
                        modifier =
                            Modifier.semantics {
                                contentDescription = "${row.end.length} of ${ProfileDoorsRepository.END_MOST} characters"
                            },
                    )
                }
                OutlinedTextField(
                    value = row.end,
                    onValueChange = { vm.setEnd(kind.key, it) },
                    singleLine = true,
                    placeholder = { Text(kind.placeholder) },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, imeAction = ImeAction.Done),
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .focusRequester(focus)
                            .semantics { contentDescription = "${kind.start(firstName)} …" }
                            .testTag("profileSources.doorsEditor.end.${kind.key}"),
                )
            }
        }
        // Who can use it: everyone on Pantopus, or connections only (the web's two-part track, the chosen part raised).
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(PantopusColors.appSurfaceSunken)
                .padding(4.dp)
                .selectableGroup()
                .semantics { contentDescription = "Who can use \u201C$sentence\u201D" },
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            listOf("anyone" to "Everyone on Pantopus", "connections" to "Connections only").forEach { (value, label) ->
                val chosen = row.openTo == value
                Box(
                    Modifier
                        .weight(1f)
                        .heightIn(min = 44.dp)
                        .then(
                            if (chosen) {
                                Modifier
                                    .shadow(1.dp, RoundedCornerShape(10.dp))
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(PantopusColors.appSurface)
                            } else {
                                Modifier.clip(RoundedCornerShape(10.dp))
                            },
                        ).selectable(selected = chosen, role = Role.RadioButton) { vm.setOpenTo(kind.key, value) }
                        .padding(horizontal = 8.dp, vertical = 10.dp)
                        .testTag("profileSources.doorsEditor.openTo.${kind.key}.$value"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        label,
                        style = SourcesType.rowTitle.copy(color = if (chosen) PantopusColors.appText else PantopusColors.appTextSecondary),
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
        if (state.rows.size > 1) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                DoorIconButton(PantopusIcon.ArrowUp, "Move “$sentence” up", enabled = at > 0) { vm.move(kind.key, -1) }
                DoorIconButton(PantopusIcon.ArrowDown, "Move “$sentence” down", enabled = at < state.rows.size - 1) {
                    vm.move(kind.key, 1)
                }
            }
        }
    }
}

@Composable
private fun DoorIconButton(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(48.dp)
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .alpha(if (enabled) 1f else 0.4f),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** The blocks the owner's own doors stand before when the server sent none (where the server would put them). */
private val DOORS_BEFORE = setOf("more_closer", "shelf", "prompts", "pinned_posts", "with_others", "links", "rows")

/**
 * The owner's own first tab with doors to choose where the server sent none (it sends doors only when there are
 * some): an empty doors block, drawn only on the owner's page as "Choose your doors".
 */
internal fun ProfilePage.withOwnDoors(): ProfilePage {
    val first = tabs.firstOrNull()?.takeIf { it.key == "person" } ?: return this
    if (first.blocks.any { it is ProfileBlock.Doors }) return this
    val at = first.blocks.indexOfFirst { it.id in DOORS_BEFORE }.takeIf { it >= 0 } ?: first.blocks.size
    val doors = ProfileBlock.Doors("doors", "Doors ${header.firstName} keeps open", emptyList(), null, null, null)
    val blocks = first.blocks.toMutableList().apply { add(at, doors) }
    return copy(tabs = listOf(first.copy(blocks = blocks)) + tabs.drop(1))
}

// ── Leave your card (board 20) ─────────────────────────────────────────────────

sealed interface LeaveCardState {
    data object Loading : LeaveCardState

    data class Ready(
        val sheet: CardSheet,
        val sending: Boolean = false,
        val problem: String? = null,
    ) : LeaveCardState

    /** The server's own words; [refused] when trying again never changes it. */
    data class Failed(
        val message: String,
        val refused: Boolean,
    ) : LeaveCardState

    data object Left : LeaveCardState
}

@HiltViewModel
class ProfileLeaveCardViewModel
    @Inject
    constructor(
        private val doors: ProfileDoorsRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<LeaveCardState>(LeaveCardState.Loading)
        val state: StateFlow<LeaveCardState> = _state.asStateFlow()

        /** Bumped when the page under the sheet should be read again (a card left, or one the page didn't know of). */
        private val _changed = MutableStateFlow(0)
        val changed: StateFlow<Int> = _changed.asStateFlow()

        fun load(username: String) {
            _state.value = LeaveCardState.Loading
            viewModelScope.launch {
                _state.value =
                    when (val result = doors.cardSheet(username)) {
                        is NetworkResult.Success -> {
                            // A card already left means the page drew an old button: it reads again behind the sheet.
                            if (result.data.leftAt != null) _changed.update { it + 1 }
                            LeaveCardState.Ready(result.data)
                        }
                        is NetworkResult.Failure ->
                            if (result.error == NetworkError.NotFound) {
                                _changed.update { it + 1 }
                                LeaveCardState.Failed(CANNOT, refused = true)
                            } else {
                                LeaveCardState.Failed(sentence(result.error, "Couldn't open your card. Try again."), refused = false)
                            }
                    }
            }
        }

        fun leave(
            username: String,
            text: String,
        ) {
            val ready = _state.value as? LeaveCardState.Ready ?: return
            if (ready.sending) return
            _state.value = ready.copy(sending = true, problem = null)
            val words = text.replace('\n', ' ').trim().takeIf { it.isNotEmpty() }
            viewModelScope.launch {
                when (val result = doors.leaveCard(username, words)) {
                    is NetworkResult.Success -> {
                        _state.value = LeaveCardState.Left
                        _changed.update { it + 1 }
                    }
                    is NetworkResult.Failure ->
                        if (result.error == NetworkError.NotFound) {
                            // Cards were closed (or a block came) after the sheet opened: the same refusal as opening it.
                            _state.value = LeaveCardState.Failed(CANNOT, refused = true)
                            _changed.update { it + 1 }
                        } else {
                            val problem = sentence(result.error, "Couldn't leave your card. Try again.")
                            _state.value = ready.copy(sending = false, problem = problem)
                        }
                }
            }
        }

        private fun sentence(
            error: NetworkError,
            otherwise: String,
        ): String = (error as? NetworkError.ClientError)?.message ?: otherwise

        private companion object {
            const val CANNOT = "You can't leave a card here."
        }
    }

/**
 * "Leave your card for Maria" (board 20): a plain hello. The card shows the visitor as the person will see them;
 * nothing else is sent. The server's refusal is shown as it is. [onChanged] reads the page under it again.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LeaveCardSheet(
    session: String,
    username: String,
    firstName: String,
    /** The visitor, for their ring on the card. */
    viewerId: String?,
    onChanged: () -> Unit,
    onDismiss: () -> Unit,
) {
    val vm: ProfileLeaveCardViewModel = hiltViewModel(key = "leaveCard-$session")
    LaunchedEffect(session) { vm.load(username) }
    val state by vm.state.collectAsStateWithLifecycle()
    val changed by vm.changed.collectAsStateWithLifecycle()
    LaunchedEffect(changed) { if (changed > 0) onChanged() }
    var text by rememberSaveable(session) { mutableStateOf("") }
    val large = profileLargeText()
    val focus = LocalFocusManager.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 28.dp)
                .testTag("profileSources.leaveCard"),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Leave your card for $firstName", style = SourcesType.h3, modifier = Modifier.semantics { heading() })
            val buttons: @Composable (@Composable (Modifier) -> Unit) -> Unit = { content ->
                if (large) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { content(Modifier.fillMaxWidth()) }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { content(Modifier.weight(1f)) }
                }
            }
            val s = state
            when {
                s == LeaveCardState.Left -> {
                    Text("Your card is with $firstName. $firstName can write back.", style = SourcesType.body)
                    PrimaryButton(title = "Done", onClick = onDismiss, modifier = Modifier.fillMaxWidth())
                }
                s is LeaveCardState.Failed -> {
                    Text(s.message, style = SourcesType.body)
                    buttons { m ->
                        GhostButton(title = if (s.refused) "Close" else "Not now", onClick = onDismiss, modifier = m)
                        if (!s.refused) PrimaryButton(title = "Try again", onClick = { vm.load(username) }, modifier = m)
                    }
                }
                s is LeaveCardState.Ready && s.sheet.leftAt != null -> {
                    Text("You left a card on ${profileDayText(s.sheet.leftAt) ?: "a day this month"}.", style = SourcesType.body)
                    GhostButton(title = "Close", onClick = onDismiss, modifier = Modifier.fillMaxWidth())
                }
                else -> {
                    val ready = s as? LeaveCardState.Ready
                    Text(
                        "A plain hello. $firstName finds your card and can write back. Nothing else is sent.",
                        style = SourcesType.body.copy(color = PantopusColors.appTextSecondary),
                    )
                    CardPreview(
                        sheet = ready?.sheet,
                        viewerId = viewerId,
                        text = text,
                        onText = { text = it.replace('\n', ' ').take(ready?.sheet?.maxChars ?: 120) },
                    )
                    ready?.problem?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.error)) }
                    buttons { m ->
                        GhostButton(title = "Not now", onClick = onDismiss, modifier = m)
                        PrimaryButton(
                            title = if (ready?.sending == true) "Leaving…" else "Leave card",
                            onClick = {
                                focus.clearFocus()
                                vm.leave(username, text)
                            },
                            isEnabled = ready != null,
                            isLoading = ready?.sending == true,
                            modifier = m.testTag("profileSources.leaveCard.send"),
                        )
                    }
                    Text(
                        "Pantopus never shows who looked at a profile. A card is the only way to say you stopped by.",
                        style = SourcesType.caption,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

/** The visitor as the person will see them, and their few words. */
@Composable
private fun CardPreview(
    sheet: CardSheet?,
    viewerId: String?,
    text: String,
    onText: (String) -> Unit,
) {
    val max = sheet?.maxChars ?: ProfileDoorsRepository.NOTE_MOST
    Column(Modifier.sourcesCard().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (sheet != null) {
            val name = sheet.name ?: "You"
            Row(
                Modifier.semantics(mergeDescendants = true) { },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // The visitor's own ring, as the person will see it on their card.
                Box(Modifier.profileMarkRing(viewerId)) { CardAvatar(name = name, url = sheet.portraitUrl) }
                Column(Modifier.weight(1f)) {
                    Text(name, style = SourcesType.title)
                    sheet.seenAs?.let { Text(it, style = SourcesType.secondary) }
                }
            }
        } else {
            // Until the visitor's card arrives, a quiet placeholder rather than "You" changing into a name.
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(44.dp).clip(CircleShape).background(PantopusColors.appSurfaceSunken))
                Shimmer(width = 110.dp, height = 16.dp, cornerRadius = 4.dp)
            }
        }
        SourcesDivider()
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("A few words, if you like", style = SourcesType.secondary, modifier = Modifier.weight(1f))
            Text(
                "${text.length} of $max",
                style = SourcesType.caption,
                modifier = Modifier.semantics { contentDescription = "${text.length} of $max characters" },
            )
        }
        OutlinedTextField(
            value = text,
            onValueChange = onText,
            minLines = 2,
            maxLines = 5,
            textStyle = SourcesType.said,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .semantics { contentDescription = "A few words, if you like" }
                    .testTag("profileSources.leaveCard.text"),
        )
    }
}

@Composable
private fun CardAvatar(
    name: String?,
    url: String?,
) {
    Box(
        Modifier.size(44.dp).clip(CircleShape).background(PantopusColors.appSurfaceSunken),
        contentAlignment = Alignment.Center,
    ) {
        if (url != null) {
            SubcomposeAsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Text(
                name?.split(' ')?.mapNotNull { it.firstOrNull()?.uppercaseChar() }?.take(2)?.joinToString("").orEmpty(),
                style = SourcesType.rowTitle,
            )
        }
    }
}

// ── Cards left for you ─────────────────────────────────────────────────────────

data class CardsForYouState(
    /** `GET /me/cards`'s fuller cards (each with `seen_as`), by id; the block's own cards until it answers. */
    val full: Map<String, ProfileCard> = emptyMap(),
    val working: String? = null,
    /** A card's id and what went wrong with it. */
    val problem: Pair<String, String>? = null,
)

@HiltViewModel
class ProfileCardsViewModel
    @Inject
    constructor(
        private val doors: ProfileDoorsRepository,
        private val blocks: BlocksRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(CardsForYouState())
        val state: StateFlow<CardsForYouState> = _state.asStateFlow()

        private val _changed = MutableStateFlow(0)
        val changed: StateFlow<Int> = _changed.asStateFlow()

        /** The person to message after a write back: their account id and name. */
        private val _reply = MutableStateFlow<Pair<String, String?>?>(null)
        val reply: StateFlow<Pair<String, String?>?> = _reply.asStateFlow()

        fun load() {
            viewModelScope.launch {
                (doors.cards() as? NetworkResult.Success)?.data?.let { cards ->
                    _state.update { s -> s.copy(full = cards.associateBy { it.id }) }
                }
            }
        }

        fun writeBack(card: ProfileCard) =
            act(card, "Couldn't open a reply. Try again.") {
                when (val result = doors.writeBack(card.id)) {
                    is NetworkResult.Success -> {
                        (result.data ?: card.fromUserId)?.let { _reply.value = it to card.fromName }
                        result
                    }
                    is NetworkResult.Failure -> result
                }
            }

        fun remove(card: ProfileCard) = act(card, "Couldn't remove it. Try again.") { doors.removeCard(card.id) }

        fun block(card: ProfileCard) {
            val userId = card.fromUserId ?: return
            act(card, "Couldn't block. Try again.") { blocks.block(userId) }
        }

        fun replied() {
            _reply.value = null
        }

        private fun act(
            card: ProfileCard,
            otherwise: String,
            call: suspend () -> NetworkResult<*>,
        ) {
            if (_state.value.working != null) return
            _state.update { it.copy(working = card.id, problem = null) }
            viewModelScope.launch {
                val result = call()
                _state.update { it.copy(working = null) }
                when (result) {
                    is NetworkResult.Success -> _changed.update { it + 1 }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(problem = card.id to ((result.error as? NetworkError.ClientError)?.message ?: otherwise))
                        }
                }
            }
        }
    }

/** What "Cards left for you" does: open a reply with someone, and read the page again after a change. */
internal class CardsForYouActions(
    val onReply: (userId: String, name: String?) -> Unit,
    val onChanged: () -> Unit,
)

/**
 * "Cards left for you", the person's own page only, while there are cards: who left each, as their page shows them to
 * the person, their words in quotes, and write back (once), remove, or block as today.
 */
@Composable
internal fun CardsForYouCard(
    block: ProfileBlock.Cards,
    actions: CardsForYouActions?,
) {
    val vm: ProfileCardsViewModel = hiltViewModel(key = "cardsForYou")
    LaunchedEffect(block.cards.map { it.id }) { vm.load() }
    val s by vm.state.collectAsStateWithLifecycle()
    val changed by vm.changed.collectAsStateWithLifecycle()
    val reply by vm.reply.collectAsStateWithLifecycle()
    LaunchedEffect(changed) { if (changed > 0) actions?.onChanged?.invoke() }
    LaunchedEffect(reply) {
        reply?.let { (userId, name) ->
            actions?.onReply?.invoke(userId, name)
            vm.replied()
        }
    }
    var removing by remember { mutableStateOf<ProfileCard?>(null) }
    var blocking by remember { mutableStateOf<ProfileCard?>(null) }
    Column(Modifier.fillMaxWidth().testTag("profileSources.cardsForYou"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SourcesOverline(block.title ?: "Cards left for you", modifier = Modifier.padding(horizontal = 4.dp))
        block.cards.forEach { base ->
            val card = s.full[base.id] ?: base
            CardForYou(
                card = card,
                working = s.working == card.id,
                problem = s.problem?.takeIf { it.first == card.id }?.second,
                interactive = actions != null,
                onWriteBack = { vm.writeBack(card) },
                onRemove = { removing = card },
                onBlock = { blocking = card },
            )
        }
    }
    removing?.let { card ->
        AlertDialog(
            onDismissRequest = { removing = null },
            // The web's words for it.
            title = { Text("Remove this card") },
            text = { Text("Remove ${card.displayName}'s card? It can't be brought back.") },
            confirmButton = {
                TextButton(onClick = {
                    removing = null
                    vm.remove(card)
                }) { Text("Remove", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { removing = null }) { Text("Cancel") } },
        )
    }
    blocking?.let { card ->
        // Today's block, with today's words (the profile's ⋯ → Block).
        AlertDialog(
            onDismissRequest = { blocking = null },
            title = { Text("Block ${card.displayName}?") },
            text = { Text("You won't be able to message each other or see each other's posts. You can unblock them later.") },
            confirmButton = {
                TextButton(onClick = {
                    blocking = null
                    vm.block(card)
                }) { Text("Block", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { blocking = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun CardForYou(
    card: ProfileCard,
    working: Boolean,
    problem: String?,
    interactive: Boolean,
    onWriteBack: () -> Unit,
    onRemove: () -> Unit,
    onBlock: () -> Unit,
) {
    val large = profileLargeText()
    val day = profileDayText(card.leftAt)
    Column(Modifier.sourcesCard().padding(16.dp).testTag("profileSources.card"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            Modifier.semantics(mergeDescendants = true) { },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            CardAvatar(name = card.fromName, url = card.fromPortraitUrl)
            Column(Modifier.weight(1f)) {
                Text(card.displayName, style = SourcesType.title)
                card.seenAs?.let { Text(it, style = SourcesType.secondary) }
                // At the largest sizes the day goes under the name, so it never breaks mid-word.
                if (large) day?.let { Text(it, style = SourcesType.caption) }
            }
            if (!large) day?.let { Text(it, style = SourcesType.caption) }
        }
        // The visitor's own words, in quotes under their name: never Pantopus speaking.
        card.text?.let { Text("“$it”", style = SourcesType.said) }
        if (interactive) {
            val content: @Composable (Modifier) -> Unit = { m ->
                if (card.writtenBack) {
                    Text("You wrote back.", style = SourcesType.body.copy(color = PantopusColors.appTextMuted), modifier = m)
                } else {
                    PrimaryButton(
                        title = "Write back",
                        onClick = onWriteBack,
                        isLoading = working,
                        modifier = m.testTag("profileSources.card.writeBack"),
                    )
                }
                GhostButton(title = "Remove", onClick = onRemove, isEnabled = !working, modifier = m.testTag("profileSources.card.remove"))
                if (card.fromUserId != null) {
                    Box(
                        Modifier
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(enabled = !working, role = Role.Button, onClick = onBlock)
                            .padding(horizontal = 8.dp)
                            .testTag("profileSources.card.block"),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text("Block", style = SourcesType.title.copy(color = PantopusColors.error))
                    }
                }
            }
            if (large) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { content(Modifier.fillMaxWidth()) }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    content(Modifier.weight(1f))
                }
            }
        }
        problem?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.error)) }
    }
}
