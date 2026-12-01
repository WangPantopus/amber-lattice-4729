@file:Suppress("LongMethod", "TooManyFunctions", "MagicNumber")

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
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
import app.pantopus.android.data.profile.ProfilePieceRepository
import app.pantopus.android.data.universalsearch.UniversalSearchRepository
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

// Roles and schools ("Worked and learned", CONTRACT P2.6): the owner adds and changes them; a business on Pantopus
// confirms one through its owner; a typed place stays Said. Its owner reads its signature on the role (p2.11).

/** The role editor opened over the page: a new role ([role] null) or one to change. [session] keys its view-model. */
data class RoleEditorRequest(
    val session: String,
    val role: ProfileRole?,
)

internal fun newRoleEditor(role: ProfileRole?) = RoleEditorRequest(UUID.randomUUID().toString(), role)

private const val ROLE_SAVED_FIELDS = 10

/** Keeps the open role editor through a rotation (its typed words live in its view-model). */
internal val RoleEditorRequestSaver: Saver<RoleEditorRequest?, Any> =
    listSaver(
        save = { r ->
            if (r == null) {
                emptyList()
            } else {
                val role = r.role
                listOf(
                    r.session,
                    role?.id.orEmpty(),
                    role?.title.orEmpty(),
                    role?.relation.orEmpty(),
                    role?.from.orEmpty(),
                    role?.to.orEmpty(),
                    role?.whereName.orEmpty(),
                    (role?.whereTyped ?: false).toString(),
                    role?.status.orEmpty(),
                    role?.mineShowNameOnLinks?.toString().orEmpty(),
                )
            }
        },
        restore = { l ->
            if (l.size < ROLE_SAVED_FIELDS) {
                null
            } else {
                val role =
                    l[1].takeIf { it.isNotEmpty() }?.let { id ->
                        ProfileRole(
                            id = id,
                            title = l[2],
                            relation = l[3],
                            from = l[4].ifEmpty { null },
                            to = l[5].ifEmpty { null },
                            whereName = l[6].ifEmpty { null },
                            whereTyped = l[7] == "true",
                            status = l[8].ifEmpty { null },
                            mineShowNameOnLinks = l[9].ifEmpty { null }?.toBoolean(),
                        )
                    }
                RoleEditorRequest(l[0], role)
            }
        },
    )

/** A business on Pantopus found by its name. */
data class RoleBusiness(
    val id: String,
    val name: String,
    val pictureUrl: String?,
)

data class RoleEditorState(
    val isNew: Boolean = true,
    val title: String = "",
    /** worked | learned */
    val relation: String = "worked",
    val search: String = "",
    val results: List<RoleBusiness> = emptyList(),
    val business: RoleBusiness? = null,
    val typedName: String? = null,
    /** A saved role's place, fixed (remove it and add it again to change it). */
    val savedPlace: String? = null,
    val from: YearMonth? = null,
    val to: YearMonth? = null,
    val stillThere: Boolean = true,
    val saving: Boolean = false,
    val problem: String? = null,
    val dirty: Boolean = false,
    val done: Boolean = false,
    val removed: Boolean = false,
) {
    val hasPlace: Boolean get() = !isNew || business != null || typedName != null

    val canSave: Boolean
        get() {
            val start = from ?: return false
            val end = to
            val endOk = stillThere || (end != null && !end.isBefore(start))
            return title.isNotBlank() && hasPlace && endOk && !saving
        }

    companion object {
        const val TITLE_MOST = 40
        const val NAME_MOST = 60
    }
}

/** The role editor (P2.6 in board 10's form shape): what it was, worked or learned, where, from when to when or now. */
@HiltViewModel
class ProfileRoleEditorViewModel
    @Inject
    constructor(
        private val pieces: ProfilePieceRepository,
        private val search: UniversalSearchRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(RoleEditorState())
        val state: StateFlow<RoleEditorState> = _state.asStateFlow()

        private var editing: ProfileRole? = null
        private var started = false
        private var searching: Job? = null

        fun start(role: ProfileRole?) {
            if (started) return
            started = true
            editing = role
            if (role != null) {
                _state.value =
                    RoleEditorState(
                        isNew = false,
                        title = role.title,
                        relation = role.relation,
                        savedPlace = role.whereName,
                        from = role.from?.let(::month),
                        to = role.to?.let(::month),
                        stillThere = role.to == null,
                    )
            }
        }

        fun setTitle(value: String) = _state.update { it.copy(title = value.take(RoleEditorState.TITLE_MOST), dirty = true) }

        fun setRelation(value: String) = _state.update { it.copy(relation = value, dirty = true) }

        fun setFrom(value: YearMonth) = _state.update { it.copy(from = value, dirty = true) }

        fun setTo(value: YearMonth) = _state.update { it.copy(to = value, dirty = true) }

        fun setStillThere(value: Boolean) = _state.update { it.copy(stillThere = value, dirty = true) }

        /** Businesses on Pantopus that match the words typed, a moment after the last key. */
        fun setSearch(value: String) {
            _state.update { it.copy(search = value.take(RoleEditorState.NAME_MOST), dirty = true) }
            searching?.cancel()
            val words = value.trim()
            if (words.length < 2) {
                _state.update { it.copy(results = emptyList()) }
                return
            }
            searching =
                viewModelScope.launch {
                    delay(SEARCH_PAUSE_MS)
                    // By name, wherever the business is (a place someone worked can be far from home), as the web does.
                    val found =
                        when (val result = search.businesses(words, SEARCH_MOST)) {
                            is NetworkResult.Success ->
                                result.data.businesses.mapNotNull { b -> b.name?.let { RoleBusiness(b.id, it, b.profilePictureUrl) } }
                            is NetworkResult.Failure -> emptyList()
                        }
                    _state.update { it.copy(results = found) }
                }
        }

        fun chooseBusiness(business: RoleBusiness) = _state.update { it.copy(business = business, typedName = null, dirty = true) }

        fun useTyped() =
            _state.update { s ->
                s.search.trim().takeIf { it.isNotEmpty() }?.let { s.copy(typedName = it, business = null, dirty = true) } ?: s
            }

        fun clearPlace() = _state.update { it.copy(business = null, typedName = null) }

        fun save() {
            val s = _state.value
            val from = s.from ?: return
            if (!s.canSave) return
            _state.update { it.copy(saving = true, problem = null) }
            viewModelScope.launch {
                val fields =
                    RoleFields(
                        title = s.title.trim().take(RoleEditorState.TITLE_MOST),
                        relation = s.relation,
                        from = from.toString(),
                        to = if (s.stillThere) null else s.to?.toString(),
                        businessUserId = s.business?.id,
                        placeName = s.typedName?.take(RoleEditorState.NAME_MOST),
                    )
                when (val result = pieces.saveRole(editing?.id, fields)) {
                    is NetworkResult.Success -> _state.update { it.copy(saving = false, done = true) }
                    is NetworkResult.Failure ->
                        _state.update { it.copy(saving = false, problem = sentence(result.error, "Couldn't save that. Try again.")) }
                }
            }
        }

        fun remove() {
            val id = editing?.id ?: return
            _state.update { it.copy(saving = true, problem = null) }
            viewModelScope.launch {
                when (val result = pieces.removeRole(id)) {
                    is NetworkResult.Success -> _state.update { it.copy(saving = false, done = true, removed = true) }
                    is NetworkResult.Failure ->
                        _state.update { it.copy(saving = false, problem = sentence(result.error, "Couldn't remove that. Try again.")) }
                }
            }
        }

        private fun sentence(
            error: NetworkError,
            otherwise: String,
        ): String =
            when (error) {
                is NetworkError.ClientError -> error.message
                is NetworkError.Forbidden -> error.reason ?: otherwise
                NetworkError.NotFound -> "That isn't there any more."
                else -> otherwise
            }

        private fun month(value: String): YearMonth? = runCatching { YearMonth.parse(value) }.getOrNull()

        private companion object {
            const val SEARCH_PAUSE_MS = 350L
            const val SEARCH_MOST = 8
        }
    }

/** What the role editor did, for the page under it. */
enum class RoleEditorResult { Cancelled, Saved, Removed }

/** The role editor over the page (board 10's form shape). Close asks first when something was typed. */
@Composable
internal fun ProfileRoleEditor(
    request: RoleEditorRequest,
    onClose: (RoleEditorResult) -> Unit,
) {
    val vm: ProfileRoleEditorViewModel = hiltViewModel(key = "roleEditor-${request.session}")
    LaunchedEffect(request.session) { vm.start(request.role) }
    val s by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(s.done) { if (s.done) onClose(if (s.removed) RoleEditorResult.Removed else RoleEditorResult.Saved) }
    var confirmLeave by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    val leave: () -> Unit = { if (s.dirty && !s.done) confirmLeave = true else onClose(RoleEditorResult.Cancelled) }
    BackHandler(onBack = leave)

    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.roleEditor")) {
        EditorTopBar(
            title = if (s.isNew) "Where you worked or learned" else "Change it",
            onClose = leave,
            onSaveDraft = null,
            draftEnabled = false,
        )
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Field(label = "What was it?", counter = "${s.title.length} of ${RoleEditorState.TITLE_MOST}") {
                OutlinedTextField(
                    value = s.title,
                    onValueChange = vm::setTitle,
                    singleLine = true,
                    placeholder = { Text("Apprentice carpenter") },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                    modifier = Modifier.fillMaxWidth().testTag("profileSources.roleEditor.title"),
                )
            }
            Field(label = "You") { RelationChoice(s.relation, vm::setRelation) }
            Field(label = "Where") { RolePlace(s, vm) }
            Field(label = "From") {
                MonthBox(s.from, onOpen = { picking = "from" }, tag = "profileSources.roleEditor.from")
            }
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .toggleable(value = s.stillThere, role = Role.Switch, onValueChange = vm::setStillThere),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("I'm still there", style = SourcesType.body, modifier = Modifier.weight(1f))
                Switch(checked = s.stillThere, onCheckedChange = null, colors = sourcesSwitchColors())
            }
            if (!s.stillThere) {
                Field(label = "To") { MonthBox(s.to, onOpen = { picking = "to" }, tag = "profileSources.roleEditor.to") }
            }
            s.problem?.let { Text(it, style = SourcesType.secondary.copy(color = PantopusColors.error)) }
            if (!s.isNew) {
                Text(
                    "Remove",
                    style = SourcesType.link.copy(color = PantopusColors.error),
                    modifier =
                        Modifier
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button, enabled = !s.saving) { confirmRemove = true }
                            .padding(vertical = 14.dp)
                            .testTag("profileSources.roleEditor.remove"),
                )
            }
        }
        Box(Modifier.fillMaxWidth().background(PantopusColors.appBg).padding(horizontal = 16.dp, vertical = 12.dp)) {
            PrimaryButton(
                title = if (s.isNew) "Add" else "Save changes",
                onClick = vm::save,
                isEnabled = s.canSave,
                isLoading = s.saving,
                modifier = Modifier.fillMaxWidth().testTag("profileSources.roleEditor.save"),
            )
        }
    }
    picking?.let { which ->
        MonthPicker(
            chosen = if (which == "from") s.from else s.to,
            title = if (which == "from") "From when?" else "Until when?",
            allowNone = false,
            onChoose = { month ->
                month?.let { if (which == "from") vm.setFrom(it) else vm.setTo(it) }
                picking = null
            },
            onDismiss = { picking = null },
        )
    }
    if (confirmLeave) {
        AlertDialog(
            onDismissRequest = { confirmLeave = false },
            title = { Text("Leave without saving?") },
            text = { Text("What you typed here goes.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmLeave = false
                    onClose(RoleEditorResult.Cancelled)
                }) { Text("Leave") }
            },
            dismissButton = { TextButton(onClick = { confirmLeave = false }) { Text("Keep going") } },
        )
    }
    if (confirmRemove) {
        AlertDialog(
            onDismissRequest = { confirmRemove = false },
            title = { Text("Remove this?") },
            text = { Text("It leaves your Work and your record.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmRemove = false
                    vm.remove()
                }) { Text("Remove", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmRemove = false }) { Text("Keep it") } },
        )
    }
}

/** Worked there · Learned there. */
@Composable
private fun RelationChoice(
    relation: String,
    onChoose: (String) -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(PantopusColors.appSurfaceSunken)
            .padding(3.dp)
            .selectableGroup(),
    ) {
        listOf("worked" to "Worked there", "learned" to "Learned there").forEach { (key, word) ->
            val selected = relation == key
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .then(
                            if (selected) {
                                Modifier
                                    .background(PantopusColors.appSurface)
                                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(10.dp))
                            } else {
                                Modifier
                            },
                        )
                        .selectable(selected = selected, role = Role.RadioButton, onClick = { onChoose(key) })
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    word,
                    style =
                        SourcesType.rowTitle.copy(
                            color = if (selected) PantopusColors.appText else PantopusColors.appTextSecondary,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                        ),
                )
            }
        }
    }
}

/** Where: a business on Pantopus found by name (asked to confirm), or a typed name (Said). Fixed once saved. */
@Composable
private fun RolePlace(
    s: RoleEditorState,
    vm: ProfileRoleEditorViewModel,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        when {
            !s.isNew -> {
                Text(
                    s.savedPlace ?: "A place",
                    style = SourcesType.body,
                    modifier = Modifier.fillMaxWidth().editorBox().padding(horizontal = 14.dp, vertical = 14.dp),
                )
                Text("To change the place, remove this and add it again.", style = SourcesType.caption)
            }
            s.business != null -> Chosen(s.business.name, "A business on Pantopus: it is asked to confirm it.", vm::clearPlace)
            s.typedName != null -> Chosen(s.typedName, "A typed name shows as Said.", vm::clearPlace)
            else -> {
                OutlinedTextField(
                    value = s.search,
                    onValueChange = vm::setSearch,
                    singleLine = true,
                    placeholder = { Text("A business on Pantopus, or a name") },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth().testTag("profileSources.roleEditor.where"),
                )
                s.results.forEach { business ->
                    PlaceRow(business.name, "On Pantopus") { vm.chooseBusiness(business) }
                    SourcesDivider()
                }
                val typed = s.search.trim()
                if (typed.isNotEmpty()) {
                    PlaceRow("Use “$typed” as the name", "Said: nobody is asked", vm::useTyped)
                }
            }
        }
    }
}

@Composable
private fun Chosen(
    name: String,
    detail: String,
    onChange: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().editorBox().padding(start = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(name, style = SourcesType.title, modifier = Modifier.weight(1f))
        TextButton(onClick = onChange, modifier = Modifier.heightIn(min = 48.dp)) { Text("Change") }
    }
    Text(detail, style = SourcesType.caption)
}

@Composable
private fun PlaceRow(
    title: String,
    detail: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(vertical = 8.dp)
                .semantics(mergeDescendants = true) { },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = SourcesType.rowTitle)
            Text(detail, style = SourcesType.caption)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** A month and its year in a box that opens the month picker. */
@Composable
private fun MonthBox(
    month: YearMonth?,
    onOpen: () -> Unit,
    tag: String,
) {
    val words = month?.let { "${it.month.getDisplayName(TextStyle.FULL, Locale.US)} ${it.year}" }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .editorBox()
                .clickable(onClickLabel = "Choose the month", role = Role.Button, onClick = onOpen)
                .padding(horizontal = 14.dp)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            words ?: "Month and year",
            style = SourcesType.body.copy(color = if (words == null) PantopusColors.appTextMuted else PantopusColors.appText),
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(icon = PantopusIcon.ChevronDown, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextSecondary)
    }
}

private fun Modifier.editorBox(): Modifier =
    clip(RoundedCornerShape(10.dp))
        .background(PantopusColors.appSurface)
        .border(1.dp, PantopusColors.appBorderStrong, RoundedCornerShape(10.dp))

/**
 * "Worked and learned" on the owner's own Work: each role as it shows (its ink and how we know it), a tap to change
 * it, and a way to add one. With none yet, just the way to add one.
 */
@Composable
internal fun OwnerRolesCard(
    title: String?,
    lines: List<ProfileLine>,
    onEdit: (ProfileRole?) -> Unit,
) {
    Column(
        Modifier.sourcesCard().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 12.dp).testTag("profileSources.ownerRoles"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        BlockTitle(title = title ?: "Worked and learned")
        lines.forEach { line ->
            val role = line.role
            InkLineRow(
                line = line,
                onOpen = role?.let { { onEdit(it) } },
                modifier = Modifier.padding(start = 4.dp),
            )
        }
        if (lines.isNotEmpty()) SourcesDivider()
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button) { onEdit(null) }
                    .padding(vertical = 10.dp)
                    .semantics(mergeDescendants = true) { }
                    .testTag("profileSources.ownerRoles.add"),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SourcesTile(PantopusIcon.Plus, PantopusColors.businessBg, PantopusColors.business)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Add where you worked or learned", style = SourcesType.rowTitle)
                Text("A business on Pantopus confirms it; a typed place stays Said", style = SourcesType.caption)
            }
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
        }
    }
}

/** What a business's owner can do on a role their business signed (p2.11, p2.13). */
internal class RoleSignatureActions(
    val onNameOnLinks: (ProfileRole, Boolean) -> Unit,
    val onTakeOff: (ProfileRole) -> Unit,
)

/**
 * Under a role line their business signed, for its owner: the business's name on pages opened by a link, and taking
 * its name off (the role stays in the person's own words).
 */
@Composable
internal fun BusinessSignature(
    role: ProfileRole,
    firstName: String,
    actions: RoleSignatureActions,
) {
    val business = role.whereName?.trim()?.takeIf { it.isNotEmpty() } ?: "the business"
    var onLinks by remember(role.id, role.mineShowNameOnLinks) { mutableStateOf(role.mineShowNameOnLinks == true) }
    var confirmOff by remember { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(start = 26.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(PantopusColors.appSurfaceSunken)
            .padding(horizontal = 14.dp, vertical = 4.dp)
            .testTag("profileSources.roleSignature"),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .toggleable(value = onLinks, role = Role.Switch) { next ->
                        onLinks = next
                        actions.onNameOnLinks(role, next)
                    }.padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    "Show the name $business on pages opened by a link",
                    style = SourcesType.secondary.copy(color = PantopusColors.appText),
                )
                Text("Off: those pages say “a business on Pantopus”.", style = SourcesType.caption)
            }
            Switch(checked = onLinks, onCheckedChange = null, colors = sourcesSwitchColors())
        }
        Text(
            "Take the name off",
            style = SourcesType.link,
            modifier =
                Modifier
                    .heightIn(min = 48.dp)
                    .clickable(onClickLabel = "Take the name $business off this role", role = Role.Button) { confirmOff = true }
                    .padding(vertical = 14.dp),
        )
    }
    if (confirmOff) {
        AlertDialog(
            onDismissRequest = { confirmOff = false },
            title = { Text("Take the name $business off?") },
            text = { Text("The role stays in $firstName's own words, without the name $business.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmOff = false
                    actions.onTakeOff(role)
                }) { Text("Take it off", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmOff = false }) { Text("Keep it") } },
        )
    }
}
