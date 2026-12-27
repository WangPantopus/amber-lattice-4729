@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation.ai

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.CardSubjectDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealRole
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.AskedInChat
import app.pantopus.android.ui.screens.deals.items.SellDraft
import app.pantopus.android.ui.screens.deals.items.SellHandOver
import app.pantopus.android.ui.screens.deals.permission
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIActionCard
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIDealCard
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import javax.inject.Inject

data class DealStartUi(
    /** The card whose sheet is on its way. */
    val opening: String? = null,
    /** Cards the server doesn't take any more. */
    val over: Set<String> = emptySet(),
    /** Why a sheet couldn't be opened, by the card. */
    val problems: Map<String, String> = emptyMap(),
)

/** The ways from a card in the chat to the sheet or the composer, with everything it had. Its own button is the chat's. */
@HiltViewModel
class DealStartViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(DealStartUi())
        val ui: StateFlow<DealStartUi> = _ui.asStateFlow()

        /** "Review task": the composer with the task in it. It is posted there, by its own button. */
        fun review(
            deal: ChatAIDealCard,
            opensSheet: Boolean,
            onOpen: (String) -> Unit,
        ) {
            val task = deal.task ?: return
            AskedInChat.give(AskedInChat.COMPOSER, AskedInChat.Task(task.task, task.terms, deal.permission, opensSheet, task.said))
            onOpen("pantopus://gigs/new")
        }

        /** "Adjust preferences": the short sheet with what the card had, or with nothing in it once the card is over. */
        fun adjust(
            card: ChatAIActionCard,
            onOpen: (String) -> Unit,
        ) {
            val deal = card.deal ?: return
            if (deal.task != null) return review(deal, opensSheet = true, onOpen)
            val behind = card.behind
            if (behind == null || _ui.value.opening != null) return
            _ui.update { it.copy(opening = card.id, problems = it.problems - card.id) }
            viewModelScope.launch {
                val problem = open(deal.role, behind, onOpen)
                _ui.update { ui ->
                    ui.copy(
                        opening = null,
                        over = if (problem?.code in GONE) ui.over + card.id else ui.over,
                        problems = problem?.let { ui.problems + (card.id to it.words) } ?: ui.problems,
                    )
                }
            }
        }

        /** Null when the page is open. */
        private suspend fun open(
            role: String,
            card: String,
            onOpen: (String) -> Unit,
        ): NetworkError? =
            when (role) {
                ItemGoalDto.BUYER, ItemGoalDto.SELLER ->
                    when (val answer = deals.behindItemCard(card)) {
                        is NetworkResult.Success -> {
                            val about = answer.data.subject.idOf("listing")
                            if (role == ItemGoalDto.BUYER) {
                                AskedInChat.give(AskedInChat.FIND_ITEM, AskedInChat.Item(answer.data.terms, answer.data.said))
                            } else if (about != null) {
                                SellHandOver.give(about, SellDraft.from(answer.data.terms, saved = false), answer.data.said)
                            }
                            onOpen(addressOf(role, about))
                            null
                        }
                        is NetworkResult.Failure -> withNothing(role, answer.error, onOpen)
                    }
                else ->
                    when (val answer = deals.behindTaskCard(card)) {
                        is NetworkResult.Success -> {
                            val about = answer.data.subject.idOf("gig")
                            val page = if (role == DealRole.Helper.wire) AskedInChat.FIND_WORK else AskedInChat.handleIt(about.orEmpty())
                            AskedInChat.give(page, AskedInChat.Work(answer.data.terms, answer.data.said))
                            onOpen(addressOf(role, about))
                            null
                        }
                        is NetworkResult.Failure -> withNothing(role, answer.error, onOpen)
                    }
            }

        /** A search can begin anew without the card. What was about a task or a listing of theirs says that the card is over. */
        private fun withNothing(
            role: String,
            error: NetworkError,
            onOpen: (String) -> Unit,
        ): NetworkError? {
            val searches = role == ItemGoalDto.BUYER || role == DealRole.Helper.wire
            if (error.code !in GONE || !searches) return error
            onOpen(addressOf(role, null))
            return null
        }

        private fun addressOf(
            role: String,
            about: String?,
        ) = "pantopus://deals/new?role=$role" + about?.let { "&about=$it" }.orEmpty()

        private fun CardSubjectDto?.idOf(type: String): String? = this?.takeIf { it.type == type }?.id

        private val NetworkError.words: String get() = if (code == null) "I couldn’t open it. Try again." else message

        private companion object {
            val GONE = setOf(404, 410)
        }
    }

/** The preview's own card, as the button would send it. */
private val ChatAIActionCard.behind: String?
    get() =
        actions.firstOrNull()?.request?.body?.let { body ->
            runCatching { JSONObject(body).optString("card_id") }.getOrNull()?.ifBlank { null }
        }
