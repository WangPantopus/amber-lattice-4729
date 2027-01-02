package app.pantopus.android.ui.screens.businesses.ways

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.scheduling.invitee.discovery.initialsOf
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class OtherWaysUi(
    val asking: Boolean = false,
    val problem: String? = null,
)

/** Asks for an estimate from a booking link that can't be used: the same conversation as on the business's page. */
@HiltViewModel
class OtherWaysViewModel
    @Inject
    constructor(
        private val quotes: BusinessQuotesRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(OtherWaysUi())
        val ui: StateFlow<OtherWaysUi> = _ui.asStateFlow()

        private val _chats = Channel<GigOpenChatEvent>(Channel.BUFFERED)

        /** A conversation to open, with the server's words in its message box, unsent. */
        val chats: Flow<GigOpenChatEvent> = _chats.receiveAsFlow()

        fun ask(
            other: OtherWays,
            businessId: String,
            itemId: String,
        ) {
            if (_ui.value.asking) return
            _ui.value = OtherWaysUi(asking = true)
            viewModelScope.launch {
                val subject = "Quote from ${other.businessName}"
                val source = BusinessBeaconSource.BusinessPage.key
                when (val answer = quotes.ask(businessId, subject = subject, catalogItemId = itemId, source = source)) {
                    is NetworkResult.Success -> {
                        _ui.value = OtherWaysUi()
                        _chats.send(
                            GigOpenChatEvent(
                                roomId = answer.data.roomId,
                                displayName = other.businessName,
                                initials = initialsOf(other.businessName),
                                verified = false,
                                draftText = answer.data.draftText?.takeIf { it.isNotBlank() },
                            ),
                        )
                    }
                    is NetworkResult.Failure ->
                        _ui.value = OtherWaysUi(problem = answer.error.moneyMessage("Couldn't open the conversation. Try again."))
                }
            }
        }

        fun problemRead() = _ui.update { it.copy(problem = null) }
    }
