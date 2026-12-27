@file:Suppress("PackageNaming")

package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.IdentityCheckBody
import app.pantopus.android.data.api.models.deals.IdentityCheckDto
import app.pantopus.android.data.api.models.deals.IdentityCheckStartDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.IdentityCheckApi
import javax.inject.Inject
import javax.inject.Singleton

/** Where somebody was when they went to show their ID: the notice about it leads back there. */
sealed interface IdentityBack {
    data class Deal(val id: String) : IdentityBack

    data object FindWork : IdentityBack
}

/** The ID check of a person. No name, number or picture from the ID reaches the phone. */
@Singleton
class IdentityCheckRepository
    @Inject
    constructor(
        private val api: IdentityCheckApi,
    ) {
        suspend fun start(back: IdentityBack): NetworkResult<IdentityCheckStartDto> =
            safeApiCall(surfaceForbiddenBody = true) {
                api.start(
                    IdentityCheckBody(
                        back =
                            when (back) {
                                is IdentityBack.Deal -> mapOf("deal_id" to back.id)
                                IdentityBack.FindWork -> mapOf("page" to "find_work")
                            },
                    ),
                )
            }

        /** Read at Stripe again each time. */
        suspend fun read(): NetworkResult<IdentityCheckDto> = safeApiCall { api.read() }
    }
