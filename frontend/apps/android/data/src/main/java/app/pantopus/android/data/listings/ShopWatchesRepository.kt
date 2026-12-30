package app.pantopus.android.data.listings

import app.pantopus.android.data.api.models.listings.ChangeShopWatchBody
import app.pantopus.android.data.api.models.listings.DeleteItemSearchResponse
import app.pantopus.android.data.api.models.listings.ShopWatchAnswerDto
import app.pantopus.android.data.api.models.listings.ShopWatchListDto
import app.pantopus.android.data.api.models.listings.StartShopWatchBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ShopWatchesApi
import javax.inject.Inject
import javax.inject.Singleton

/** A person's shop watches: for words, and for one exact item of a shop. */
@Singleton
class ShopWatchesRepository
    @Inject
    constructor(
        private val api: ShopWatchesApi,
    ) {
        suspend fun all(): NetworkResult<ShopWatchListDto> = safeApiCall { api.all() }

        suspend fun start(body: StartShopWatchBody): NetworkResult<ShopWatchAnswerDto> = safeApiCall { api.start(body) }

        suspend fun pause(
            id: String,
            paused: Boolean,
        ): NetworkResult<ShopWatchAnswerDto> = safeApiCall { api.change(id, ChangeShopWatchBody(paused = paused)) }

        /** Starts it again, for so many days from now. */
        suspend fun renew(
            id: String,
            days: Int,
        ): NetworkResult<ShopWatchAnswerDto> = safeApiCall { api.change(id, ChangeShopWatchBody(days = days)) }

        /** Pauses all of them, or lets all go on. */
        suspend fun pauseAll(paused: Boolean): NetworkResult<ShopWatchListDto> =
            safeApiCall { api.pauseAll(ChangeShopWatchBody(paused = paused)) }

        suspend fun stop(id: String): NetworkResult<DeleteItemSearchResponse> = safeApiCall { api.stop(id) }
    }
