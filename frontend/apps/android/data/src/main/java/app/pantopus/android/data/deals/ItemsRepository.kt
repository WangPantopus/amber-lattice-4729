package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.AskSellerBody
import app.pantopus.android.data.api.models.deals.AskedDto
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.GoalRoleDto
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.deals.ItemChangeDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemPreviewBody
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.models.deals.ItemQuestionsDto
import app.pantopus.android.data.api.models.deals.ItemTermsDto
import app.pantopus.android.data.api.models.deals.ListingChangedDto
import app.pantopus.android.data.api.models.deals.OfferFormDto
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.data.api.models.deals.OfferPreviewBody
import app.pantopus.android.data.api.models.deals.OfferReviewDto
import app.pantopus.android.data.api.models.deals.ReviewItemOfferBody
import app.pantopus.android.data.api.models.deals.SendItemOfferBody
import app.pantopus.android.data.api.models.deals.YouReceiveBody
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ItemsApi
import com.squareup.moshi.Moshi
import org.json.JSONObject
import java.time.ZoneId
import javax.inject.Inject
import javax.inject.Singleton

/** The instructions that are changed, as they were read: another revision now is refused. */
data class ItemRule(
    val id: String,
    val revision: Int,
)

/**
 * Buying and selling an item (docs/product/deal-agent/07-items-contract.md). Nothing here is kept: a least price, a limit, the
 * order of offers and why one is good are read when their owner's page needs them, and are never on the phone's disk.
 */
@Singleton
@Suppress("TooManyFunctions") // one function per request
class ItemsRepository
    @Inject
    constructor(
        private val api: ItemsApi,
        moshi: Moshi,
    ) {
        private val changed = moshi.adapter(ListingChangedDto::class.java)

        /** What a seller of [category] can confirm; [text] is the title and the description so far. */
        suspend fun factList(
            category: String,
            kind: String?,
            text: String,
        ): NetworkResult<FactListDto> = safeApiCall { api.factList(category, kind, text.trim().take(MOST_WORDS).ifEmpty { null }) }

        /** What an amount leaves its seller, in the server's words; null when it can't be read. No app works a fee out. */
        suspend fun youReceive(cents: Int): String? =
            (safeApiCall { api.youReceive(YouReceiveBody(listOf(cents))) } as? NetworkResult.Success)?.data?.sums?.firstOrNull()?.line

        suspend fun item(listingId: String): NetworkResult<ItemBlockDto> = safeApiCall { api.item(listingId) }

        suspend fun saveItem(
            listingId: String,
            change: RawJson,
        ): NetworkResult<ItemBlockDto> = safeApiCall { api.saveItem(listingId, change) }

        suspend fun offerForm(listingId: String): NetworkResult<OfferFormDto> = safeApiCall { api.offerForm(listingId) }

        /** What an offer says and comes to, before it is sent. */
        suspend fun previewOffer(
            listingId: String,
            terms: ItemTermsDto,
        ): NetworkResult<OfferReviewDto> = safeApiCall { api.previewOffer(listingId, OfferPreviewBody(terms)) }

        suspend fun sendOffer(
            listingId: String,
            terms: ItemTermsDto,
            message: String?,
        ): NetworkResult<ListingOfferDto> =
            safeApiCall { api.sendOffer(listingId, SendItemOfferBody(terms, message?.trim()?.ifEmpty { null })).offer }

        /** After a correction: [keep] leaves the offer as it is; without it an accepted one is left, and the item is on sale again. */
        suspend fun reviewOffer(
            listingId: String,
            offerId: String,
            factsVersion: Int,
            keep: Boolean,
        ): NetworkResult<ListingOfferDto> =
            safeApiCall { api.reviewOffer(listingId, offerId, ReviewItemOfferBody(factsVersion, keep)).offer }

        suspend fun inbox(listingId: String): NetworkResult<OfferInboxDto> = safeApiCall { api.inbox(listingId) }

        /** A buyer's questions: the seller gets one notice for each, however many ask. */
        suspend fun ask(
            listingId: String,
            keys: List<String>,
        ): NetworkResult<List<AskedDto>> = safeApiCall { api.ask(listingId, AskSellerBody(keys)).answers }

        /** What waits for the seller of this item. */
        suspend fun questions(listingId: String): NetworkResult<ItemQuestionsDto> = safeApiCall { api.questions(listingId) }

        /** [publish]: the fact goes onto the listing too; without it only the people who asked are told. Answers with what it did. */
        suspend fun answerQuestion(
            listingId: String,
            key: String,
            answer: Any,
            publish: Boolean,
            factsVersion: Int?,
        ): NetworkResult<String> =
            safeApiCall {
                val body = JSONObject().put("answer", answer).put("publish", publish)
                factsVersion?.let { body.put("facts_version", it) }
                api.answerQuestion(listingId, key, RawJson(body.toString())).line
            }

        suspend fun skipQuestion(
            listingId: String,
            key: String,
        ): NetworkResult<String> = safeApiCall { api.skipQuestion(listingId, key).line }

        // ---- the goals ----

        /** A buyer's search as the server understands it, with every default filled in. */
        suspend fun previewFind(
            terms: RawJson,
            rule: ItemRule?,
            /** "Repeat this": its clock and its caps, or null for one search. */
            repeat: DealFields? = null,
            /** What a card of the assistant's filled in from their words, by name. */
            said: List<String>? = null,
        ): NetworkResult<ItemPreviewResponse> = preview(ItemGoalDto.BUYER, null, terms, rule, repeat, said)

        /** A seller's instructions for an item that is posted. */
        suspend fun previewSell(
            listingId: String,
            terms: RawJson,
            rule: ItemRule?,
        ): NetworkResult<ItemPreviewResponse> =
            preview(ItemGoalDto.SELLER, JSONObject().put("type", "listing").put("id", listingId), terms, rule)

        /** The same over a listing's form, before it is posted: [listing] has what the form says. Nothing of it is stored. */
        suspend fun previewSellDraft(
            listing: JSONObject,
            terms: RawJson,
        ): NetworkResult<ItemPreviewResponse> = preview(ItemGoalDto.SELLER, listing.put("type", "listing_draft"), terms, null)

        private suspend fun preview(
            role: String,
            subject: JSONObject?,
            terms: RawJson,
            rule: ItemRule?,
            repeat: DealFields? = null,
            said: List<String>? = null,
        ): NetworkResult<ItemPreviewResponse> =
            safeApiCall {
                api.previewGoal(
                    ItemPreviewBody(
                        role = role,
                        subject = subject?.let { RawJson(it.toString()) },
                        terms = terms,
                        ruleId = rule?.id,
                        revision = rule?.revision,
                        deviceTimeZone = ZoneId.systemDefault().id,
                        repeat = repeat?.toRaw(),
                        said = said?.ifEmpty { null },
                    ),
                )
            }

        suspend fun goal(id: String): NetworkResult<ItemGoalDto> = safeApiCall { api.goal(id) }

        /** Which kind of goal it is: a task's, an item's and one that repeats share an address. */
        suspend fun goalRole(id: String): NetworkResult<GoalRoleDto> = safeApiCall { api.goalRole(id) }

        /** What changed about the listing, where the refusal says so. */
        fun changesIn(error: NetworkError): List<ItemChangeDto> =
            (error as? NetworkError.ClientError)
                ?.body
                ?.let { runCatching { changed.fromJson(it) }.getOrNull() }
                ?.changes
                .orEmpty()

        companion object {
            private const val MOST_WORDS = 1500

            /** The listing isn't as it was read any more. */
            const val LISTING_CHANGED = "LISTING_CHANGED"

            /** Whether it can be brought to them hangs on where they live. */
            const val HOME_NEEDED = "HOME_NEEDED"

            /** No offer of theirs can be made on it now: the listing is read again. */
            val NO_OFFER =
                setOf(
                    "OFFER_EXISTS",
                    "LISTING_UNAVAILABLE",
                    "LISTING_ENDED",
                    "LISTING_WANTED",
                    "LISTING_NOT_FOUND",
                    "OWN_LISTING",
                )
        }
    }
