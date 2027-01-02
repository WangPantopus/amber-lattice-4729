package app.pantopus.android.ui.screens.crewday.invite

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayDetailsBody
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayVia
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDetails
import app.pantopus.android.ui.screens.crewday.CrewDayOwnHome
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.endsReading
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/** Where the person is on an invitation. */
enum class CrewDayInviteStep { Offer, Price, Ask }

data class CrewDayInviteUi(
    val step: CrewDayInviteStep = CrewDayInviteStep.Offer,
    /** The person's own homes, to pick from. */
    val homes: List<CrewDayOwnHome> = emptyList(),
    val sending: Boolean = false,
    val problem: String? = null,
)

/** A visit just started: [review] opens its reservation at once, since its price is already known. */
data class CrewDayStarted(
    val bookingId: String,
    val review: Boolean,
)

/**
 * One street invitation by its share code: the offer, then a price for the person's own home or a question. Asking takes
 * no spot and no card.
 */
@HiltViewModel
class CrewDayInvitationViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
        private val homes: HomesRepository,
        private val kept: SavedStateHandle,
    ) : ViewModel() {
        private val code: String = kept.get<String>(CODE_KEY).orEmpty()

        private val _state = MutableStateFlow<CrewDayUiState<CrewDayOfferDto>>(CrewDayUiState.Loading)
        val state: StateFlow<CrewDayUiState<CrewDayOfferDto>> = _state.asStateFlow()

        private val _ui =
            MutableStateFlow(
                CrewDayInviteUi(
                    step = CrewDayInviteStep.entries.firstOrNull { it.name == kept.get<String>(STEP_KEY) } ?: CrewDayInviteStep.Offer,
                ),
            )
        val ui: StateFlow<CrewDayInviteUi> = _ui.asStateFlow()

        private val _started = MutableSharedFlow<CrewDayStarted>(extraBufferCapacity = 1)
        val started: SharedFlow<CrewDayStarted> = _started.asSharedFlow()

        /** From where the day was opened; null when nobody said. */
        private val via: String? = CrewDayVia.known(kept.get<String>(VIA_KEY))

        val details = CrewDayHomeDetails(viewModelScope, repository, kept)
        private var counted = false

        /** The same request pressed again is the same request; changed words are a new one. */
        private var attempt: Pair<CrewDayDetailsBody, String>? = null

        fun load() {
            viewModelScope.launch {
                read()
                if (!counted) {
                    counted = true
                    repository.opened(code)
                }
            }
            viewModelScope.launch {
                val mine = homes.myHomesStored().data?.homes.orEmpty()
                val own = mine.mapNotNull { home -> home.address?.takeIf(String::isNotBlank)?.let { CrewDayOwnHome(home.id, it) } }
                _ui.update { it.copy(homes = own) }
                val draft = details.ui.value.draft
                val untouched = draft.homeId == null && draft.typed.isBlank() && draft.optionId == null
                // Their own home first: the one the rest of the app opens on.
                val first = mine.firstOrNull { it.isDefault == true && own.any { o -> o.id == it.id } }?.id ?: own.firstOrNull()?.id
                if (untouched && first != null) details.change { it.copy(homeId = first) }
            }
        }

        suspend fun lookAgain() = read()

        private suspend fun read() {
            when (val result = repository.invitation(code)) {
                is NetworkResult.Success -> {
                    val first = _state.value.loaded == null
                    _state.value = CrewDayUiState.Loaded(result.data)
                    if (first) details.begin(code, result.data.priceOptions, questions = result.data.packages)
                }
                is NetworkResult.Failure ->
                    if (_state.value.loaded == null || result.error.endsReading) _state.value = CrewDayUiState.Error(result.error)
            }
        }

        fun go(step: CrewDayInviteStep) {
            kept[STEP_KEY] = step.name
            _ui.update { it.copy(step = step, problem = null) }
        }

        fun sendDetails() {
            if (details.ready()) send(details.body())
        }

        fun ask(question: String) {
            if (question.isNotBlank()) send(CrewDayDetailsBody(message = question.trim()))
        }

        private fun send(body: CrewDayDetailsBody) {
            if (_ui.value.sending) return
            val id = attempt?.takeIf { it.first == body }?.second ?: UUID.randomUUID().toString()
            attempt = body to id
            _ui.update { it.copy(sending = true, problem = null) }
            viewModelScope.launch {
                val result = repository.start(code, body.copy(clientRequestId = id, via = via))
                if (body.answers != null && body != details.body()) {
                    _ui.update { it.copy(sending = false) }
                    return@launch
                }
                when (result) {
                    is NetworkResult.Success -> {
                        // Answered: asking again, even in the same words, is a new request (a cancelled visit isn't reopened).
                        attempt = null
                        details.forget()
                        go(CrewDayInviteStep.Offer)
                        _started.emit(CrewDayStarted(result.data.id, review = result.data.priced()))
                    }
                    is NetworkResult.Failure -> {
                        _ui.update { it.copy(problem = result.error.crewDayMessage) }
                        read()
                        // The last opening went while they were typing: the invitation says so, and what they can do.
                        val today = _state.value.loaded?.today
                        if (result.error.crewDayCode == NO_TIME_TODAY && today?.open != true) go(CrewDayInviteStep.Offer)
                    }
                }
                _ui.update { it.copy(sending = false) }
            }
        }

        companion object {
            const val CODE_KEY = "code"
            const val VIA_KEY = "via"
            private const val STEP_KEY = "crewDay.inviteStep"
            private const val NO_TIME_TODAY = "NO_TIME_TODAY"

            private fun CrewDayVisitDto.priced() = actions.any { it.key == "reserve" } || walkUp?.state == "price"
        }
    }
