package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.rewards.BusinessLoyaltyResponse
import app.pantopus.android.data.api.models.rewards.BuyGiftCardRequest
import app.pantopus.android.data.api.models.rewards.BuyGiftCardResponse
import app.pantopus.android.data.api.models.rewards.ClaimGiftCardRequest
import app.pantopus.android.data.api.models.rewards.GiftCardReminderRequest
import app.pantopus.android.data.api.models.rewards.GiftCardReminderResponse
import app.pantopus.android.data.api.models.rewards.GiftCardResponse
import app.pantopus.android.data.api.models.rewards.GiftCardsResponse
import app.pantopus.android.data.api.models.rewards.LoyaltyCardsResponse
import app.pantopus.android.data.api.models.rewards.LoyaltyProgramRequest
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * Punch cards (`backend/routes/businessLoyalty.js`) and gift cards (`backend/routes/businessGiftCards.js`). An older
 * server answers 404 to all of it, and so does any server to the gift-card routes while they are off for the person.
 */
interface RewardsApi {
    /** `catalog.view` or `orders.manage`. */
    @GET("api/businesses/{businessId}/loyalty")
    suspend fun program(
        @Path("businessId") businessId: String,
    ): BusinessLoyaltyResponse

    /** `catalog.manage`. */
    @PUT("api/businesses/{businessId}/loyalty")
    suspend fun saveProgram(
        @Path("businessId") businessId: String,
        @Body body: LoyaltyProgramRequest,
    ): BusinessLoyaltyResponse

    /** The signed-in person's punch cards, newest activity first. */
    @GET("api/loyalty/mine")
    suspend fun myCards(): LoyaltyCardsResponse

    /** The gift cards the person has claimed. */
    @GET("api/gift-cards/mine")
    suspend fun myGiftCards(): GiftCardsResponse

    /** Their reminder when one of those cards gets low. */
    @PUT("api/gift-cards/low-balance")
    suspend fun setGiftCardReminder(
        @Body body: GiftCardReminderRequest,
    ): GiftCardReminderResponse

    @POST("api/businesses/{businessId}/gift-cards")
    suspend fun buyGiftCard(
        @Path("businessId") businessId: String,
        @Body body: BuyGiftCardRequest,
    ): BuyGiftCardResponse

    /** The card sheet closed: the server asks Stripe itself, and the gift card is live only on its word. */
    @POST("api/gift-cards/{giftCardId}/confirm")
    suspend fun confirmGiftCard(
        @Path("giftCardId") giftCardId: String,
    ): GiftCardResponse

    @POST("api/gift-cards/claim")
    suspend fun claimGiftCard(
        @Body body: ClaimGiftCardRequest,
    ): GiftCardResponse
}
