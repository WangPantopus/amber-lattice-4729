package app.pantopus.android.data.rewards

import app.pantopus.android.data.api.models.rewards.BusinessLoyaltyResponse
import app.pantopus.android.data.api.models.rewards.BuyGiftCardRequest
import app.pantopus.android.data.api.models.rewards.BuyGiftCardResponse
import app.pantopus.android.data.api.models.rewards.ClaimGiftCardRequest
import app.pantopus.android.data.api.models.rewards.GiftCardDto
import app.pantopus.android.data.api.models.rewards.GiftCardReminderDto
import app.pantopus.android.data.api.models.rewards.GiftCardReminderRequest
import app.pantopus.android.data.api.models.rewards.GiftCardResponse
import app.pantopus.android.data.api.models.rewards.GiftCardsResponse
import app.pantopus.android.data.api.models.rewards.LoyaltyCardDto
import app.pantopus.android.data.api.models.rewards.LoyaltyProgramRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.RewardsApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/** Something a server may not have: what it answered, that it has none of it (404), or that it couldn't be asked. */
sealed interface Offered<out T> {
    data class Yes<T>(val value: T) : Offered<T>

    data object No : Offered<Nothing>

    data class Unread(val error: NetworkError) : Offered<Nothing>
}

/** [this], with a 404 read as "this server has none of it". */
private fun <T, R> NetworkResult<T>.offered(value: (T) -> R): Offered<R> =
    when (this) {
        is NetworkResult.Success -> Offered.Yes(value(data))
        is NetworkResult.Failure -> if (error == NetworkError.NotFound) Offered.No else Offered.Unread(error)
    }

/** Punch cards and gift cards, for the person who holds them and the business that gives them. A code is never kept. */
@Singleton
open class RewardsRepository
    @Inject
    constructor(
        private val api: RewardsApi,
    ) {
        /** The business's own punch card; [Offered.No] from a server without them. */
        open suspend fun program(businessId: String): Offered<BusinessLoyaltyResponse> =
            safeApiCall { api.program(businessId) }.offered { it }

        open suspend fun saveProgram(
            businessId: String,
            program: LoyaltyProgramRequest,
        ): NetworkResult<BusinessLoyaltyResponse> = safeApiCall { api.saveProgram(businessId, program) }

        private val _on = MutableStateFlow(false)

        /** The server has punch cards, as the person's own were last read: the side menu's Rewards row. */
        open val on: StateFlow<Boolean> = _on.asStateFlow()

        private var reader: String? = null

        /**
         * Who is signed in now (null: nobody). What was read for somebody else says nothing about them, so the row
         * waits for their own read.
         */
        @Synchronized
        open fun readBy(accountId: String?) {
            if (accountId == reader) return
            reader = accountId
            _on.value = false
        }

        /** The person's punch cards; [Offered.No] from a server without them. */
        open suspend fun myCards(): Offered<List<LoyaltyCardDto>> =
            safeApiCall { api.myCards() }
                .offered { it.cards.orEmpty() }
                // A read that failed says nothing either way.
                .also { if (it !is Offered.Unread) _on.value = it is Offered.Yes }

        /** The gift cards the person holds; [Offered.No] while gift cards are off for them. */
        open suspend fun myGiftCards(): Offered<List<GiftCardDto>> = safeApiCall { api.myGiftCards() }.offered { it.giftCards.orEmpty() }

        /** The same, with what stands beside them: where they work, and the reminder when one gets low. */
        open suspend fun myGiftCardList(): Offered<GiftCardsResponse> = safeApiCall { api.myGiftCards() }.offered { it }

        open suspend fun setGiftCardReminder(on: Boolean): NetworkResult<GiftCardReminderDto> =
            safeApiCall { api.setGiftCardReminder(GiftCardReminderRequest(on)).lowBalance }

        open suspend fun buyGiftCard(
            businessId: String,
            request: BuyGiftCardRequest,
        ): NetworkResult<BuyGiftCardResponse> = safeApiCall { api.buyGiftCard(businessId, request) }

        open suspend fun confirmGiftCard(id: String): NetworkResult<GiftCardDto> = safeApiCall { api.confirmGiftCard(id).giftCard }

        open suspend fun claimGiftCard(code: String): NetworkResult<GiftCardResponse> =
            safeApiCall { api.claimGiftCard(ClaimGiftCardRequest(code)) }
    }
