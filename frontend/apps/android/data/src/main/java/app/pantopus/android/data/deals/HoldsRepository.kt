@file:Suppress("PackageNaming")

package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.HoldHoursSheetDto
import app.pantopus.android.data.api.models.deals.HoldHoursYes
import app.pantopus.android.data.api.models.deals.HoldPermissionDto
import app.pantopus.android.data.api.models.deals.HoldReceiptDto
import app.pantopus.android.data.api.models.deals.HoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldWordsDto
import app.pantopus.android.data.api.models.deals.HoldYes
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.HoldsApi
import javax.inject.Inject
import javax.inject.Singleton

/** What a buyer allows Pantopus to hold on their card, for one search and once. Nothing here is kept on the phone. */
@Singleton
class HoldsRepository
    @Inject
    constructor(
        private val api: HoldsApi,
    ) {
        suspend fun sheet(dealId: String): NetworkResult<HoldSheetDto> = safeApiCall { api.sheet(dealId) }

        suspend fun words(
            dealId: String,
            chosen: HoldYes,
        ): NetworkResult<HoldWordsDto> = safeApiCall { api.words(dealId, chosen.toJson()) }

        suspend fun allow(
            dealId: String,
            chosen: HoldYes,
            proof: String,
        ): NetworkResult<HoldPermissionDto?> = safeApiCall { api.allow(dealId, proof, chosen.toJson()).permission }

        suspend fun takeBack(dealId: String): NetworkResult<HoldPermissionDto?> = safeApiCall { api.takeBack(dealId).permission }

        /** A 404 says by its code that only the permission is over; without one it is the switch. */
        suspend fun hours(dealId: String): NetworkResult<HoldHoursSheetDto> = safeApiCall(surfaceNotFoundBody = true) { api.hours(dealId) }

        suspend fun hoursWords(
            dealId: String,
            chosen: HoldHoursYes,
        ): NetworkResult<HoldWordsDto> = safeApiCall(surfaceNotFoundBody = true) { api.hoursWords(dealId, chosen.toJson()) }

        suspend fun changeHours(
            dealId: String,
            chosen: HoldHoursYes,
            proof: String,
        ): NetworkResult<HoldPermissionDto?> =
            safeApiCall(surfaceNotFoundBody = true) { api.changeHours(dealId, proof, chosen.toJson()).permission }

        suspend fun receipt(offerId: String): NetworkResult<HoldReceiptDto> = safeApiCall { api.receipt(offerId) }

        companion object {
            /** What the proof is for: one that was given for something else doesn't count. */
            const val PURPOSE = "allow_item_hold"
        }
    }
