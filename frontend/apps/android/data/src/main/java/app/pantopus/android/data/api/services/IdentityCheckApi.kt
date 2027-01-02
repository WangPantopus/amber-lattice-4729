@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.deals.IdentityCheckBody
import app.pantopus.android.data.api.models.deals.IdentityCheckDto
import app.pantopus.android.data.api.models.deals.IdentityCheckStartDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST

/** Who somebody is, without a home's claim: Stripe's photo of an ID and a selfie (docs/product/deal-agent/21-hiring-hold-contract.md). */
interface IdentityCheckApi {
    @POST("api/identity-check")
    suspend fun start(
        @Body body: IdentityCheckBody,
    ): IdentityCheckStartDto

    @GET("api/identity-check")
    suspend fun read(): IdentityCheckDto
}
