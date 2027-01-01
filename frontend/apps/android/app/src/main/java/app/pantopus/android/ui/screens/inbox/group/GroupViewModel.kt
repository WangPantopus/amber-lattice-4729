@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.inbox.group

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.chats.GroupPersonDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.chats.GroupChatRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What the group's page is doing: the group itself comes with the conversation (ChatConversationViewModel.group). */
data class GroupUiState(
    /** What is being done now, in words ("Removing Priya…"); null while nothing is. */
    val doing: String? = null,
    val error: String? = null,
    /** The name being typed; null while it isn't. */
    val typedName: String? = null,
    val search: String = "",
    /** Adding people: who can be added, and who is chosen. Null while it isn't open. */
    val adding: Adding? = null,
    /** This person left: the conversation is off their list. */
    val left: Boolean = false,
) {
    val busy: Boolean get() = doing != null

    data class Adding(
        val people: GroupPeopleState = GroupPeopleState.Loading,
        val chosen: List<GroupPersonDto> = emptyList(),
        val search: String = "",
    )
}

/** A group's own page, over its conversation: its name, who is in it, leaving and closing it. */
@HiltViewModel
class GroupViewModel
    @Inject
    constructor(
        private val groups: GroupChatRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(GroupUiState())
        val state: StateFlow<GroupUiState> = _state.asStateFlow()

        /** The page opened: nothing typed or chosen the last time is kept. */
        fun opened() {
            if (!_state.value.busy) _state.value = GroupUiState()
        }

        fun search(value: String) = _state.update { it.copy(search = value) }

        fun typeName(value: String?) = _state.update { it.copy(typedName = value?.take(GROUP_NAME_LIMIT), error = null) }

        fun saveName(
            roomId: String,
            current: String,
            onChanged: () -> Unit,
        ) {
            val name = _state.value.typedName?.trim().orEmpty()
            if (name.isEmpty() || name == current) {
                typeName(null)
                return
            }
            change(Doing("Saving…", "The name wasn't saved."), onChanged, { groups.rename(roomId, name) }) { it.copy(typedName = null) }
        }

        fun remove(
            roomId: String,
            userId: String,
            name: String,
            onChanged: () -> Unit,
        ) = change(Doing("Removing $name…", "$name wasn't removed."), onChanged, { groups.remove(roomId, userId) })

        fun leave(
            roomId: String,
            userId: String,
        ) = change(Doing("Leaving…", "Leaving didn't work."), {}, { groups.remove(roomId, userId) }) { it.copy(left = true) }

        fun close(
            roomId: String,
            onChanged: () -> Unit,
        ) = change(Doing("Closing the group…", "The group wasn't closed."), onChanged, { groups.close(roomId) })

        fun openAdding(roomId: String) {
            _state.update { it.copy(adding = GroupUiState.Adding(), error = null) }
            viewModelScope.launch {
                val read = groups.people(roomId).asState()
                adding { it.copy(people = read) }
            }
        }

        fun closeAdding() = _state.update { it.copy(adding = null, error = null) }

        fun searchPeople(value: String) = adding { it.copy(search = value) }

        fun toggle(person: GroupPersonDto) = adding { it.copy(chosen = it.chosen.toggled(person)) }

        fun add(
            roomId: String,
            onChanged: () -> Unit,
        ) {
            val chosen = _state.value.adding?.chosen.orEmpty()
            if (chosen.isEmpty()) return
            val ids = chosen.map { it.id }
            change(Doing("Adding…", "Nobody was added."), onChanged, { groups.add(roomId, ids) }) { it.copy(adding = null) }
        }

        private fun adding(edit: (GroupUiState.Adding) -> GroupUiState.Adding) =
            _state.update { now -> now.copy(adding = now.adding?.let(edit), error = null) }

        /** What a change says while it is made, and first when it fails. */
        private data class Doing(
            val now: String,
            val failed: String,
        )

        private fun change(
            what: Doing,
            onChanged: () -> Unit,
            call: suspend () -> NetworkResult<*>,
            done: (GroupUiState) -> GroupUiState = { it },
        ) {
            if (_state.value.busy) return
            _state.update { it.copy(doing = what.now, error = null) }
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        _state.update { done(it.copy(doing = null)) }
                        onChanged()
                    }
                    is NetworkResult.Failure -> _state.update { it.copy(doing = null, error = "${what.failed} ${result.error.message}") }
                }
            }
        }
    }
