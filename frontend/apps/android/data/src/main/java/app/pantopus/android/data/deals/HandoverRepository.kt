package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.deals.HandoverAnswer
import app.pantopus.android.data.api.models.deals.HandoverCodeAnswer
import app.pantopus.android.data.api.models.deals.LetGoBody
import app.pantopus.android.data.api.models.deals.OpenCodeBody
import app.pantopus.android.data.api.models.deals.ReportProblemBody
import app.pantopus.android.data.api.models.deals.TypedCodeBody
import app.pantopus.android.data.api.models.listing_offers.ListingConfirmDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.HandoverApi
import javax.inject.Inject
import javax.inject.Singleton

/** The steps of a handover. Each says what happened only once the server did; the page is read again after every one. */
@Singleton
class HandoverRepository
    @Inject
    constructor(
        private val api: HandoverApi,
    ) {
        /** Cancels, or releases what is only reserved. [reason] is null where none is needed, or where they'd rather not say. */
        suspend fun letGo(
            listingId: String,
            offerId: String,
            reason: String?,
        ): NetworkResult<HandoverAnswer> = safeApiCall { api.letGo(listingId, offerId, LetGoBody(reason)) }

        suspend fun problem(
            listingId: String,
            offerId: String,
            what: String,
            hasIt: Boolean,
        ): NetworkResult<HandoverAnswer> = safeApiCall { api.problem(listingId, offerId, ReportProblemBody(what, hasIt)) }

        /** The buyer's code for exactly this total and these terms. It is another one after either changes. */
        suspend fun code(
            listingId: String,
            offerId: String,
            confirm: ListingConfirmDto,
        ): NetworkResult<HandoverCodeAnswer>? =
            confirm.termsKey?.let { key -> safeApiCall { api.code(listingId, offerId, OpenCodeBody(confirm.totalCents, key)) } }

        suspend fun confirmCode(
            listingId: String,
            offerId: String,
            typed: String,
        ): NetworkResult<HandoverAnswer> = safeApiCall { api.confirmCode(listingId, offerId, TypedCodeBody(typed)) }

        suspend fun say(
            listingId: String,
            offerId: String,
            step: Step,
        ): NetworkResult<HandoverAnswer> = safeApiCall { api.say(listingId, offerId, step.path) }

        enum class Step(internal val path: String) {
            /** The seller has it: nobody pays for it. */
            StillHave("still-have"),

            /** The seller says that the buyer has it. It charges nothing. */
            HandedOver("handed-over"),

            /** The buyer went home without it while the payment was checked. */
            DontHave("dont-have"),
        }
    }
