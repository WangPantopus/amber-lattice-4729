package app.pantopus.android.data.receipts

import app.pantopus.android.data.api.models.businesses.GuestClaimDto
import app.pantopus.android.data.api.models.businesses.GuestClaimPreviewDto
import app.pantopus.android.data.api.models.businesses.GuestClaimRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GuestClaimApi
import javax.inject.Inject
import javax.inject.Singleton

/** Wraps [GuestClaimApi]. The claim token is never logged or kept. */
@Singleton
open class GuestClaimRepository
    @Inject
    constructor(
        private val api: GuestClaimApi,
    ) {
        open suspend fun preview(token: String): NetworkResult<GuestClaimPreviewDto> =
            safeApiCall { api.preview(GuestClaimRequest(token)) }

        open suspend fun claim(token: String): NetworkResult<GuestClaimDto> = safeApiCall { api.claim(GuestClaimRequest(token)) }
    }
