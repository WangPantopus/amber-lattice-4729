@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.inbox.group

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.chats.ChatRoomDetail
import app.pantopus.android.data.api.models.chats.ChatRoomGroup
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/** From this many people on, the list has a search. */
private const val SEARCH_FROM = 20

/** Someone in the group, as its page lists them. */
internal data class GroupMember(
    val id: String,
    val name: String,
    val handle: String?,
    val avatarUrl: String?,
    val owner: Boolean,
)

/** Who is in the group now: you first, then the owner, then everyone by name. */
internal fun ChatRoomDetail.members(currentUserId: String): List<GroupMember> =
    participants
        .orEmpty()
        .filter { it.isActive != false && !it.userId.isNullOrBlank() }
        .map {
            GroupMember(
                id = it.userId.orEmpty(),
                name = it.user?.displayName?.takeIf(String::isNotBlank) ?: "Pantopus member",
                handle = MadeUpUsername.handle(it.user?.handle),
                avatarUrl = it.user?.avatarUrl,
                owner = it.role == "owner",
            )
        }.sortedWith(
            compareByDescending<GroupMember> { it.id == currentUserId }
                .thenByDescending { it.owner }
                .thenBy { it.name.lowercase() },
        )

/** What the page asks before doing it. */
private data class Question(
    val title: String,
    val text: String,
    val yes: String,
    val act: () -> Unit,
)

/**
 * A group's own page, over its conversation (docs/product/group-chats.md): its name, who is in it, and what this person may
 * do about either, as [room]'s `group` says. [onChanged] reads the room again; [onLeft] closes the conversation.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun GroupSheet(
    roomId: String,
    room: ChatRoomDetail,
    currentUserId: String,
    onChanged: () -> Unit,
    onOpenProfile: (String) -> Unit,
    onLeft: () -> Unit,
    onDismiss: () -> Unit,
    viewModel: GroupViewModel = hiltViewModel(key = "group-$roomId"),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var question by remember { mutableStateOf<Question?>(null) }
    LaunchedEffect(roomId) { viewModel.opened() }
    LaunchedEffect(state.left) { if (state.left) onLeft() }
    val may = room.group ?: return
    val title = room.name?.takeIf(String::isNotBlank) ?: "Group chat"
    val members = remember(room, currentUserId) { room.members(currentUserId) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        modifier = Modifier.sheetKeyboardRules(),
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        // Back leaves what was opened inside the page first, then the page.
        BackHandler(enabled = state.adding != null || state.typedName != null) {
            if (state.adding != null) viewModel.closeAdding() else viewModel.typeName(null)
        }
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .fillMaxHeight(0.92f)
                    .semantics { paneTitle = if (state.adding != null) "Add people" else title }
                    .testTag("groupSheet"),
        ) {
            val adding = state.adding
            if (adding != null && may.canAdd) {
                GroupTopBar(title = "Add people", action = "Back", onAction = viewModel::closeAdding)
                GroupPeoplePicker(
                    state = adding.people,
                    chosen = adding.chosen,
                    search = adding.search,
                    room = ((adding.people as? GroupPeopleState.Loaded)?.limit ?: may.memberCount) - may.memberCount,
                    enabled = !state.busy,
                    onSearch = viewModel::searchPeople,
                    onToggle = viewModel::toggle,
                    onRetry = { viewModel.openAdding(roomId) },
                    modifier = Modifier.weight(1f),
                )
                // While searching, the names have the room.
                if (WindowInsets.isImeVisible) return@Column
                GroupFooter(
                    title = if (adding.chosen.isEmpty()) "Choose who to add" else "Add ${named(adding.chosen.map { it.name })}",
                    enabled = adding.chosen.isNotEmpty(),
                    loading = state.busy,
                    onClick = { viewModel.add(roomId, onChanged) },
                    testTag = "groupAdd",
                    error = state.error,
                    note = "New people see only what's said after they join.",
                )
                return@Column
            }
            GroupHeading(
                title = title,
                line = state.doing ?: state.error ?: groupLine(room, may),
                failed = state.error != null,
                typed = state.typedName,
                canRename = may.canRename,
                busy = state.busy,
                onType = viewModel::typeName,
                onSave = { viewModel.saveName(roomId, title, onChanged) },
            )
            Line()
            MemberList(
                members = members,
                may = may,
                closed = room.isActive == false,
                currentUserId = currentUserId,
                search = state.search,
                busy = state.busy,
                onSearch = viewModel::search,
                onAdd = { viewModel.openAdding(roomId) },
                onOpenProfile = onOpenProfile,
                onRemove = { member ->
                    question =
                        Question(
                            title = "Remove ${member.name}?",
                            text = "They won't get new messages, but keep the earlier ones. Only you can add them back.",
                            yes = "Remove",
                        ) { viewModel.remove(roomId, member.id, member.name, onChanged) }
                },
                modifier = Modifier.weight(1f),
            )
            // Nothing red stands over the keyboard, a finger away from its keys.
            if (WindowInsets.isImeVisible) return@Column
            Line()
            GroupWaysOut(
                may = may,
                closed = room.isActive == false,
                busy = state.busy,
                onLeave = { question = leaving(title, room, may, members.size) { viewModel.leave(roomId, currentUserId) } },
                onClose = {
                    question =
                        Question(
                            title = "Close “$title” for everyone?",
                            text = "Nobody can write in it any more. Its people can still read it. This can't be undone.",
                            yes = "Close group",
                        ) { viewModel.close(roomId, onChanged) }
                },
            )
        }
    }
    question?.let { asked ->
        AlertDialog(
            onDismissRequest = { question = null },
            containerColor = PantopusColors.appSurface,
            title = { Text(asked.title) },
            text = { Text(asked.text) },
            confirmButton = {
                TextButton(
                    onClick = {
                        question = null
                        asked.act()
                    },
                    modifier = Modifier.testTag("groupConfirm"),
                ) { Text(asked.yes, color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { question = null }) { Text("Cancel") } },
        )
    }
}

/** The line under a group's name in its conversation: how many are in it, or why that is over. */
internal fun groupHeaderLine(room: ChatRoomDetail): String =
    when {
        room.isActive == false -> "Closed"
        room.group?.role == null -> "You're no longer in it"
        else -> peopleCount(room.group?.memberCount ?: 0)
    }

private fun groupLine(
    room: ChatRoomDetail,
    may: ChatRoomGroup,
): String =
    when {
        room.isActive == false -> "Closed"
        may.memberCount >= may.limit -> "${peopleCount(may.memberCount)} · Full"
        else -> peopleCount(may.memberCount)
    }

private fun leaving(
    title: String,
    room: ChatRoomDetail,
    may: ChatRoomGroup,
    members: Int,
    act: () -> Unit,
): Question =
    if (room.isActive == false) {
        Question("Take “$title” off your list?", "You won't find it in Messages any more.", "Take it off", act)
    } else {
        val heir = if (may.role == "owner" && members > 1) " Whoever has been in it longest becomes its owner." else ""
        Question("Leave “$title”?", "You won't get its messages any more, and it goes off your list.$heir", "Leave", act)
    }

@Composable
private fun GroupHeading(
    title: String,
    line: String,
    failed: Boolean,
    typed: String?,
    canRename: Boolean,
    busy: Boolean,
    onType: (String?) -> Unit,
    onSave: () -> Unit,
) {
    if (typed != null) {
        val field = remember { FocusRequester() }
        LaunchedEffect(Unit) { field.requestFocus() }
        Column(
            modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusTextField(
                label = "Group name",
                value = typed,
                onValueChange = onType,
                enabled = !busy,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (typed.isNotBlank()) onSave() }),
                fieldTestTag = "groupRenameField",
                cursorAtEnd = true,
                modifier = Modifier.focusRequester(field),
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                TextButton(onClick = onSave, enabled = typed.isNotBlank() && !busy, modifier = Modifier.testTag("groupRenameSave")) {
                    Text("Save", color = PantopusColors.primary600, fontWeight = FontWeight.Bold)
                }
                TextButton(onClick = { onType(null) }, enabled = !busy) { Text("Cancel", color = PantopusColors.appTextSecondary) }
                if (busy || failed) HeadingLine(line = line, failed = failed)
            }
        }
        return
    }
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        GroupMark(size = 48.dp)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            HeadingLine(line = line, failed = failed)
        }
        if (canRename) {
            TextButton(onClick = { onType(title) }, enabled = !busy, modifier = Modifier.testTag("groupRename")) {
                Text("Rename", color = PantopusColors.primary600, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** How many are in it, what is being done, or what went wrong: one line, so TalkBack hears it change. */
@Composable
private fun HeadingLine(
    line: String,
    failed: Boolean,
) = Text(
    text = line,
    fontSize = 13.sp,
    color = if (failed) PantopusColors.error else PantopusColors.appTextSecondary,
    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("groupLine"),
)

@Composable
private fun MemberList(
    members: List<GroupMember>,
    may: ChatRoomGroup,
    closed: Boolean,
    currentUserId: String,
    search: String,
    busy: Boolean,
    onSearch: (String) -> Unit,
    onAdd: () -> Unit,
    onOpenProfile: (String) -> Unit,
    onRemove: (GroupMember) -> Unit,
    modifier: Modifier = Modifier,
) {
    val shown =
        remember(members, search) {
            val typed = TypedWords(search)
            members.filter { typed.foundIn(it.name, it.handle) }
        }
    Column(modifier = modifier) {
        Text(
            text = if (closed) "Who was in it" else "People",
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3).semantics { heading() },
        )
        if (members.size > SEARCH_FROM) GroupSearchField(value = search, onChange = onSearch)
        LazyColumn(modifier = Modifier.fillMaxWidth().testTag("groupMembers")) {
            if (may.canAdd) {
                item(key = "add") {
                    SheetAction(
                        icon = PantopusIcon.UserPlus,
                        text = "Add people",
                        tint = PantopusColors.primary600,
                        enabled = !busy,
                        testTag = "groupAddPeople",
                        onClick = onAdd,
                    )
                }
            }
            if (shown.isEmpty()) item(key = "nobody") { Note("Nobody in the group by that name.") }
            items(items = shown, key = { it.id }) { member ->
                val you = member.id == currentUserId
                GroupPersonRow(
                    name = if (you) "You" else member.name,
                    detail =
                        when {
                            member.owner -> "Owner"
                            you -> member.name
                            else -> member.handle.orEmpty()
                        },
                    avatarUrl = member.avatarUrl,
                    faceName = member.name,
                    modifier =
                        if (you) {
                            Modifier.semantics(mergeDescendants = true) {}
                        } else {
                            Modifier.clickable(onClickLabel = "View profile") { onOpenProfile(member.id) }
                        },
                ) {
                    if (may.canRemove && !you) {
                        TextButton(
                            onClick = { onRemove(member) },
                            enabled = !busy,
                            modifier =
                                Modifier
                                    .semantics { contentDescription = "Remove ${member.name}" }
                                    .testTag("groupRemove_${member.id}"),
                        ) { Text("Remove", fontSize = 13.sp, color = PantopusColors.appTextSecondary) }
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupWaysOut(
    may: ChatRoomGroup,
    closed: Boolean,
    busy: Boolean,
    onLeave: () -> Unit,
    onClose: () -> Unit,
) {
    Column(modifier = Modifier.navigationBarsPadding()) {
        if (may.canLeave) {
            SheetAction(
                icon = PantopusIcon.DoorOpen,
                text = if (closed) "Take it off my list" else "Leave group",
                tint = if (closed) PantopusColors.appText else PantopusColors.error,
                enabled = !busy,
                testTag = "groupLeave",
                onClick = onLeave,
            )
        }
        if (may.canClose) {
            SheetAction(
                icon = PantopusIcon.XCircle,
                text = "Close group for everyone",
                tint = PantopusColors.error,
                enabled = !busy,
                testTag = "groupClose",
                onClick = onClose,
            )
        }
    }
}

@Composable
private fun SheetAction(
    icon: PantopusIcon,
    text: String,
    tint: Color,
    enabled: Boolean,
    testTag: String,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s4)
                .testTag(testTag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(modifier = Modifier.padding(horizontal = 10.dp)) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = tint)
        }
        Text(text = text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = tint)
    }
}

@Composable
private fun Line() = Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
