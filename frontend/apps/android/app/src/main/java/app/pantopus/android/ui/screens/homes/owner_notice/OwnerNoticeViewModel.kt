@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.homes.owner_notice

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomeFastVerifyRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.screens.place.PlacePresentation
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

const val OWNER_NOTICE_HOME_ID_KEY = "homeId"
const val OWNER_NOTICE_CLAIM_ID_KEY = "claim"

/** Why the person says it isn't right: the server's `reason` and the words on the page. */
enum class OwnerObjection(
    val reason: String,
    val label: String,
) {
    NOT_THE_OWNER("not_the_owner", "They don't own this home"),
    DONT_KNOW("dont_know", "I don't know anything about this"),
    OTHER("other", "Something else"),
}

/** What the page shows. */
enum class OwnerNoticeStage {
    LOADING,

    /** The seven days are running: "That's fine" or "This isn't right". */
    WAITING,

    /** "This isn't right": the reasons. */
    REASONS,

    /** This person's objection was taken, now. */
    THANKS,

    /** The wait was stopped before this visit. The page never says that someone objected: at a small home that says who. */
    STOPPED,

    /** Nothing is waiting any more. */
    CLOSED,

    /** This isn't for this person, or isn't there any more. */
    GONE,

    /** The notice couldn't be read. */
    ERROR,
}

data class OwnerNoticeUiState(
    val stage: OwnerNoticeStage = OwnerNoticeStage.LOADING,
    val address: String = "",
    /** "December 31": when the owner's tools open. */
    val opensOn: String? = null,
    val reason: OwnerObjection? = null,
    val note: String = "",
    val sending: Boolean = false,
    val error: String? = null,
)

/**
 * "Someone confirmed they own your home" (VERIFY2 3.5): the people at a home are told once, without a name, and can stop
 * the wait. A person at Pantopus then decides. The page never says who, or who objected.
 */
@HiltViewModel
class OwnerNoticeViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val repository: HomeFastVerifyRepository,
        private val homes: HomesRepository,
    ) : ViewModel() {
        private val homeId: String = savedStateHandle.get<String>(OWNER_NOTICE_HOME_ID_KEY).orEmpty()
        private val claimId: String = savedStateHandle.get<String>(OWNER_NOTICE_CLAIM_ID_KEY).orEmpty()

        private val _state = MutableStateFlow(OwnerNoticeUiState())
        val state: StateFlow<OwnerNoticeUiState> = _state.asStateFlow()

        init {
            viewModelScope.launch {
                val home = (homes.myHomesStored().data?.homes).orEmpty().firstOrNull { it.id.equals(homeId, ignoreCase = true) }
                _state.update { it.copy(address = listOfNotNull(home?.address, home?.address2).joinToString(" ").trim()) }
            }
            load()
        }

        fun load() {
            _state.update { it.copy(stage = OwnerNoticeStage.LOADING, error = null) }
            viewModelScope.launch {
                when (val result = repository.ownerNotice(homeId, claimId)) {
                    is NetworkResult.Success ->
                        _state.update {
                            it.copy(
                                stage =
                                    when (result.data.state) {
                                        "waiting" -> OwnerNoticeStage.WAITING
                                        "objected" -> OwnerNoticeStage.STOPPED
                                        else -> OwnerNoticeStage.CLOSED
                                    },
                                opensOn = PlacePresentation.fmtMonthDay(result.data.opensAt),
                            )
                        }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(stage = if (result.error is NetworkError.NotFound) OwnerNoticeStage.GONE else OwnerNoticeStage.ERROR)
                        }
                }
            }
        }

        /** "This isn't right". */
        fun openReasons() = _state.update { it.copy(stage = OwnerNoticeStage.REASONS, error = null) }

        /** Back from the reasons to the notice. */
        fun closeReasons() = _state.update { it.copy(stage = OwnerNoticeStage.WAITING, error = null) }

        fun choose(reason: OwnerObjection) = _state.update { it.copy(reason = reason, error = null) }

        fun updateNote(value: String) = _state.update { it.copy(note = value.take(MAX_NOTE), error = null) }

        fun send() {
            val current = _state.value
            val reason = current.reason ?: return
            if (current.sending) return
            _state.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                val note = current.note.trim().takeIf { it.isNotEmpty() && reason == OwnerObjection.OTHER }
                when (val result = repository.objectToOwner(homeId, claimId, reason.reason, note)) {
                    is NetworkResult.Success -> _state.update { it.copy(sending = false, stage = OwnerNoticeStage.THANKS, note = "") }
                    is NetworkResult.Failure ->
                        if (result.error is NetworkError.NotFound) {
                            _state.update { it.copy(sending = false, stage = OwnerNoticeStage.GONE) }
                        } else {
                            _state.update { it.copy(sending = false, error = "That didn't go through. Try again.") }
                        }
                }
            }
        }

        companion object {
            const val MAX_NOTE = 500
        }
    }
