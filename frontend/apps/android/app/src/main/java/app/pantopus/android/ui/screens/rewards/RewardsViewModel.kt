@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.rewards

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.rewards.GiftCardDto
import app.pantopus.android.data.api.models.rewards.GiftCardReminderDto
import app.pantopus.android.data.api.models.rewards.LoyaltyCardDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.rewards.Offered
import app.pantopus.android.data.rewards.RewardsRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class RewardsUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val refreshing: Boolean = false,
    val cards: List<LoyaltyCardDto> = emptyList(),
    /** Null while gift cards are off for the person: nothing about them is drawn. */
    val giftCards: List<GiftCardDto>? = null,
    /** The gift cards couldn't be read and none are on screen: said, with a way to ask again, not drawn as "off". */
    val giftCardsUnread: Boolean = false,
    /** Where the gift cards work and what comes back on them, in the server's words. */
    val giftCardsAbout: String? = null,
    val reminder: GiftCardReminderDto? = null,
    /** What the reminder's switch was just set to, until the server has answered. */
    val reminderAsked: Boolean? = null,
    /** Adding a gift card by its code. */
    val adding: Boolean = false,
    val claiming: Boolean = false,
    val claimError: String? = null,
)

/** The person's punch cards and the gift cards they hold, across every business. */
@HiltViewModel
class RewardsViewModel
    @Inject
    constructor(
        private val rewards: RewardsRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(RewardsUi())
        val ui: StateFlow<RewardsUi> = _ui.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        /** What went wrong, said as that. */
        private val _problems = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val problems: SharedFlow<String> = _problems.asSharedFlow()

        private var job: Job? = null

        /** Goes up as a change of the reminder begins and as it ends: a read that began before either says nothing about it. */
        private var reminderTurn = 0

        fun refresh(pulled: Boolean = false) {
            job?.cancel()
            _ui.update { it.copy(refreshing = pulled, loading = it.loading || it.failed, failed = false) }
            val turn = reminderTurn
            job =
                viewModelScope.launch {
                    val punched = async { rewards.myCards() }
                    val held = async { rewards.myGiftCardList() }
                    val cards = punched.await()
                    val gifts = held.await()
                    _ui.update { ui ->
                        val blank = ui.cards.isEmpty() && ui.giftCards.isNullOrEmpty()
                        ui.copy(
                            loading = false,
                            refreshing = false,
                            failed = cards is Offered.Unread && blank,
                            cards = (cards as? Offered.Yes)?.value ?: ui.cards,
                            // One bad read leaves what is shown; off says so.
                            giftCards =
                                when (gifts) {
                                    is Offered.Yes -> gifts.value.giftCards.orEmpty()
                                    Offered.No -> null
                                    is Offered.Unread -> ui.giftCards
                                },
                            giftCardsUnread = gifts is Offered.Unread && ui.giftCards == null,
                            giftCardsAbout = (gifts as? Offered.Yes)?.value?.aboutText ?: ui.giftCardsAbout,
                            reminder = if (gifts is Offered.Yes && turn == reminderTurn) gifts.value.lowBalance else ui.reminder,
                        )
                    }
                }
        }

        /** Turns the reminder on or off; it stays as it was when the server doesn't say yes. */
        fun setReminder(on: Boolean) {
            if (_ui.value.reminderAsked != null) return
            reminderTurn++
            _ui.update { it.copy(reminderAsked = on) }
            viewModelScope.launch {
                val result = rewards.setGiftCardReminder(on)
                reminderTurn++
                when (result) {
                    is NetworkResult.Success -> _ui.update { it.copy(reminder = result.data, reminderAsked = null) }
                    is NetworkResult.Failure -> {
                        _ui.update { it.copy(reminderAsked = null) }
                        // It may have been saved all the same: the server says how it stands.
                        refresh()
                        _problems.emit(result.error.commerceProblem("Couldn't save that. Please try again.").message)
                    }
                }
            }
        }

        fun startAdding(on: Boolean) = _ui.update { it.copy(adding = on, claimError = null) }

        fun clearClaimError() = _ui.update { it.copy(claimError = null) }

        fun claim(code: String) {
            if (_ui.value.claiming || code.isBlank()) return
            _ui.update { it.copy(claiming = true, claimError = null) }
            viewModelScope.launch {
                when (val result = rewards.claimGiftCard(code.trim())) {
                    is NetworkResult.Success -> {
                        val card = result.data.giftCard
                        _ui.update { ui ->
                            ui.copy(
                                claiming = false,
                                adding = false,
                                giftCards = listOf(card) + ui.giftCards.orEmpty().filterNot { it.id == card.id },
                                giftCardsUnread = false,
                            )
                        }
                        val name = card.business?.name ?: "the business"
                        _notices.emit(
                            if (result.data.alreadyClaimed == true) "You already have this one" else "Added your gift card for $name",
                        )
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            // A 404 comes without its words: the same ones the server has for every code it can't use.
                            val unknown = result.error == NetworkError.NotFound
                            it.copy(
                                claiming = false,
                                claimError = if (unknown) UNKNOWN_CODE else result.error.commerceProblem(UNKNOWN_CODE).message,
                            )
                        }
                }
            }
        }

        private companion object {
            const val UNKNOWN_CODE = "We couldn't find a gift card with that code."
        }
    }
