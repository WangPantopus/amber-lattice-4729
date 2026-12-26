package app.pantopus.android.data.deals

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.AskSellerBody
import app.pantopus.android.data.api.models.deals.AskedDto
import app.pantopus.android.data.api.models.deals.AudiencesDto
import app.pantopus.android.data.api.models.deals.ControlSendDto
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.GoalRoleDto
import app.pantopus.android.data.api.models.deals.HomeSearchDto
import app.pantopus.android.data.api.models.deals.HouseholdDto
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
import app.pantopus.android.data.api.models.deals.PrivatePreviewDto
import app.pantopus.android.data.api.models.deals.ReviewItemOfferBody
import app.pantopus.android.data.api.models.deals.SellingDto
import app.pantopus.android.data.api.models.deals.SendItemOfferBody
import app.pantopus.android.data.api.models.deals.ShareHomeBody
import app.pantopus.android.data.api.models.deals.ThingRefDto
import app.pantopus.android.data.api.models.deals.YouReceiveBody
import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ItemsApi
import app.pantopus.android.data.api.services.PrivateItemsApi
import app.pantopus.android.data.dispatch.GoodsRepository
import com.squareup.moshi.Moshi
import org.json.JSONObject
import retrofit2.HttpException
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
        private val privates: PrivateItemsApi,
        private val goods: GoodsRepository,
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

        suspend fun item(thing: ThingRefDto): NetworkResult<ItemBlockDto> =
            safeApiCall { if (thing.isPrivate) privates.item(thing.id) else api.item(thing.id) }

        suspend fun saveItem(
            thing: ThingRefDto,
            change: RawJson,
        ): NetworkResult<ItemBlockDto> =
            safeApiCall { if (thing.isPrivate) privates.saveItem(thing.id, change) else api.saveItem(thing.id, change) }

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

        suspend fun inbox(thing: ThingRefDto): NetworkResult<OfferInboxDto> =
            safeApiCall { if (thing.isPrivate) privates.inbox(thing.id) else api.inbox(thing.id) }

        /**
         * A buyer's questions: the seller gets one notice for each, however many ask. The owner of a private match reads the
         * question alone, never who asked or how many.
         */
        suspend fun ask(
            thing: ThingRefDto,
            keys: List<String>,
        ): NetworkResult<List<AskedDto>> =
            safeApiCall {
                val body = AskSellerBody(keys)
                (if (thing.isPrivate) privates.ask(thing.id, body) else api.ask(thing.id, body)).answers
            }

        /** What waits for the seller of this item. */
        suspend fun questions(thing: ThingRefDto): NetworkResult<ItemQuestionsDto> =
            safeApiCall { if (thing.isPrivate) privates.questions(thing.id) else api.questions(thing.id) }

        /** [publish]: the fact goes onto the listing too; without it only the people who asked are told. Answers with what it did. */
        suspend fun answerQuestion(
            thing: ThingRefDto,
            key: String,
            answer: Any,
            publish: Boolean,
            factsVersion: Int?,
        ): NetworkResult<String> =
            safeApiCall {
                val body = JSONObject().put("answer", answer).put("publish", publish)
                factsVersion?.let { body.put("facts_version", it) }
                val said = RawJson(body.toString())
                (if (thing.isPrivate) privates.answerQuestion(thing.id, key, said) else api.answerQuestion(thing.id, key, said)).line
            }

        suspend fun skipQuestion(
            thing: ThingRefDto,
            key: String,
        ): NetworkResult<String> =
            safeApiCall { (if (thing.isPrivate) privates.skipQuestion(thing.id, key) else api.skipQuestion(thing.id, key)).line }

        /** Everything this person sells, both kinds. */
        suspend fun selling(): NetworkResult<SellingDto> = safeApiCall { privates.selling() }

        /**
         * A yes or a no to an offer, sent exactly where [send] says; no app builds that address itself. Null: this isn't an address
         * an answer goes to, and nothing was sent.
         */
        suspend fun answer(send: ControlSendDto): NetworkResult<Unit>? {
            val path = send.path.removePrefix("/")
            if (send.method != "POST" || ANSWERS.none(path::startsWith) || ".." in path) return null
            return safeApiCall { privates.answer(path, send.body ?: RawJson("{}")) }
        }

        // ---- a private match, before it is up ----

        /** Who can see something of this category; a private match may not be offered, and says why. */
        suspend fun audiences(
            category: String,
            free: Boolean,
        ): NetworkResult<AudiencesDto> = safeApiCall { privates.audiences(category, if (free) 1 else 0) }

        /** [form] as the server reads it; nothing of it is stored. A least price is only ever in the body. */
        suspend fun previewPrivate(form: RawJson): NetworkResult<PrivatePreviewDto> = safeApiCall { privates.preview(form) }

        /**
         * What the button of a private match's review does, in the server's order, stopping at the first refusal. Answers with
         * the id of the thing that is up. [onMade]: the first step's own id, as soon as it is known.
         */
        suspend fun putUp(
            steps: List<ControlSendDto>,
            onMade: (id: String) -> Unit,
        ): NetworkResult<String> {
            val made = steps.firstOrNull()?.let { made(it) } ?: NetworkResult.Failure(UNEXPECTED)
            if (made is NetworkResult.Success) {
                onMade(made.data)
                steps.drop(1).forEach { step -> (take(step, made.data) as? NetworkResult.Failure)?.let { return it } }
            }
            return made
        }

        /** The first step, and the id it answers with. */
        private suspend fun made(first: ControlSendDto): NetworkResult<String> =
            when (val answer = take(first, "")) {
                is NetworkResult.Success -> idIn(answer.data)?.let { NetworkResult.Success(it) } ?: NetworkResult.Failure(UNEXPECTED)
                is NetworkResult.Failure -> answer
            }

        private suspend fun take(
            step: ControlSendDto,
            id: String,
        ): NetworkResult<RawJson> {
            val path = step.path.replace(ID_OF_THE_FIRST, id).removePrefix("/")
            if (step.method != "POST" || ANSWERS.none(path::startsWith) || ".." in path) return NetworkResult.Failure(UNEXPECTED)
            return safeApiCall { privates.step(path, step.body ?: RawJson("{}")) }
        }

        /**
         * How a press ended that nobody could confirm: the id of what is up, or null when nothing of it is left. One that was
         * made and never went up is taken away. A failure: it can't be told yet, and nothing new may be put up.
         */
        suspend fun endOf(
            first: ControlSendDto,
            made: String?,
        ): NetworkResult<String?> {
            val id = made ?: idOf(first).let { known -> (known as? NetworkResult.Success)?.data ?: return known }
            val thing =
                when (val now = goods.item(id)) {
                    is NetworkResult.Success -> now.data
                    // Also when it isn't found: that says nothing about whether it went up.
                    is NetworkResult.Failure -> return now
                }
            return when (thing?.status) {
                null, GONE -> NetworkResult.Success(null)
                NOT_UP ->
                    when (val away = goods.unpublish(id)) {
                        is NetworkResult.Success -> NetworkResult.Success(null)
                        is NetworkResult.Failure -> away
                    }
                else -> NetworkResult.Success(id)
            }
        }

        /**
         * The same request again answers with what it made the first time; a clear no: it made nothing. Being signed out or asking
         * too often says nothing about the first time.
         */
        private suspend fun idOf(first: ControlSendDto): NetworkResult<String?> {
            val made = made(first)
            val saidNo = made is NetworkResult.Failure && made.error.isNo && made.error.code !in NOT_ABOUT_IT
            return if (saidNo) NetworkResult.Success(null) else made
        }

        private fun idIn(answer: RawJson): String? =
            runCatching { JSONObject(answer.json).getJSONObject("dispatch").getString("id") }.getOrNull()?.takeIf { it.isNotBlank() }

        // ---- the goals ----

        /** A buyer's search as the server understands it, with every default filled in. */
        suspend fun previewFind(
            terms: RawJson,
            rule: ItemRule?,
            /** "Repeat this": its clock and its caps, or null for one search. */
            repeat: DealFields? = null,
            /** Whose search it is, only once they chose. */
            shareHome: Boolean? = null,
            /** What a card of the assistant's filled in from their words, by name. */
            said: List<String>? = null,
        ): NetworkResult<ItemPreviewResponse> = preview(ItemGoalDto.BUYER, null, terms, rule, repeat, shareHome, said)

        /** A seller's instructions for an item that is up, for everybody or as a private match. */
        suspend fun previewSell(
            thing: ThingRefDto,
            terms: RawJson,
            rule: ItemRule?,
        ): NetworkResult<ItemPreviewResponse> =
            preview(ItemGoalDto.SELLER, JSONObject().put("type", thing.type).put("id", thing.id), terms, rule)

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
            shareHome: Boolean? = null,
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
                        shareHome = shareHome,
                        said = said?.ifEmpty { null },
                    ),
                )
            }

        suspend fun goal(id: String): NetworkResult<ItemGoalDto> = safeApiCall { api.goal(id) }

        /** Shares a search with the people who live there, or takes that back; both at once and without a question. */
        suspend fun shareHome(
            dealId: String,
            shared: Boolean,
        ): NetworkResult<HouseholdDto?> = safeApiCall { api.shareHome(dealId, ShareHomeBody(shared)).household }

        suspend fun homeSearch(id: String): NetworkResult<HomeSearchDto> = safeApiCall { api.homeSearch(id) }

        suspend fun joinHomeSearch(id: String): NetworkResult<HomeSearchDto> = safeApiCall { api.joinHomeSearch(id) }

        suspend fun leaveHomeSearch(id: String): NetworkResult<Unit> =
            safeApiCall {
                val answer = api.leaveHomeSearch(id)
                if (!answer.isSuccessful) throw HttpException(answer)
            }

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

            /** An answer that isn't what it should be: nothing is said to be up. */
            private val UNEXPECTED = NetworkError.Decoding(IllegalStateException("No id in the answer"))
            private val NOT_ABOUT_IT = setOf(401, 408, 429)
            private const val ID_OF_THE_FIRST = "{{response.dispatch.id}}"
            private const val NOT_UP = "drafting"
            private const val GONE = "cancelled"

            /** The two services that own the offers. */
            private val ANSWERS = listOf("api/dispatch/goods/", "api/listings/")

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
