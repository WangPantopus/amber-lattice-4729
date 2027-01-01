@file:Suppress("PackageNaming")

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
import java.util.UUID
import javax.inject.Inject

const val GROUP_NAME_LIMIT = 100

/** What New group shows: its name, who is chosen, and how starting it went. */
data class NewGroupUiState(
    val people: GroupPeopleState = GroupPeopleState.Loading,
    val name: String = "",
    val search: String = "",
    val chosen: List<GroupPersonDto> = emptyList(),
    val starting: Boolean = false,
    val error: String? = null,
    /** The group that was started: the host opens it once. */
    val started: Started? = null,
) {
    data class Started(
        val roomId: String,
        val name: String,
    )

    val ready: Boolean get() = name.isNotBlank() && chosen.isNotEmpty()
}

/** Starting a group chat (docs/product/group-chats.md): a name, and who is in it. */
@HiltViewModel
class NewGroupViewModel
    @Inject
    constructor(
        private val groups: GroupChatRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(NewGroupUiState())
        val state: StateFlow<NewGroupUiState> = _state.asStateFlow()

        // One id per group asked for: trying again after a lost answer finds the group that was made, not a second one.
        private var asked: Pair<String, String>? = null

        fun load() {
            if (_state.value.people is GroupPeopleState.Loaded) return
            _state.update { it.copy(people = GroupPeopleState.Loading) }
            viewModelScope.launch {
                val read = groups.people().asState()
                _state.update { it.copy(people = read) }
            }
        }

        fun rename(value: String) = _state.update { it.copy(name = value.take(GROUP_NAME_LIMIT), error = null) }

        fun search(value: String) = _state.update { it.copy(search = value) }

        fun toggle(person: GroupPersonDto) = _state.update { it.copy(chosen = it.chosen.toggled(person), error = null) }

        fun start() {
            val now = _state.value
            if (!now.ready || now.starting) return
            val name = now.name.trim()
            val members = now.chosen.map { it.id }
            val what = name + members.sorted()
            val id = asked?.takeIf { it.first == what }?.second ?: UUID.randomUUID().toString()
            asked = what to id
            _state.update { it.copy(starting = true, error = null) }
            viewModelScope.launch {
                when (val result = groups.create(id, name, members)) {
                    is NetworkResult.Success -> {
                        val started = NewGroupUiState.Started(result.data.id, result.data.name ?: name)
                        _state.update { it.copy(starting = false, started = started) }
                    }
                    is NetworkResult.Failure -> _state.update { it.copy(starting = false, error = result.error.message) }
                }
            }
        }

        fun consumeStarted() = _state.update { it.copy(started = null) }
    }

internal fun List<GroupPersonDto>.toggled(person: GroupPersonDto): List<GroupPersonDto> =
    if (any { it.id == person.id }) filterNot { it.id == person.id } else this + person

internal fun NetworkResult<app.pantopus.android.data.api.models.chats.GroupPeopleResponse>.asState(): GroupPeopleState =
    when (this) {
        is NetworkResult.Success -> GroupPeopleState.Loaded(data.limit, data.people)
        is NetworkResult.Failure -> GroupPeopleState.Failed(error.message)
    }
