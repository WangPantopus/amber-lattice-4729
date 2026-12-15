package app.pantopus.android.data.paylinks

import app.pantopus.android.data.api.models.businesses.CounterPageDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.PayLinksApi
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps [PayLinksApi]: paying a business by link or at its counter. Nothing here logs what it reads or sends. */
@Singleton
open class PayLinksRepository
    @Inject
    constructor(
        private val api: PayLinksApi,
    ) {
        /** The business's counter, and whether it takes payments now. */
        open suspend fun counter(username: String): NetworkResult<CounterPageDto> = safeApiCall { api.counter(username) }
    }
