package app.pantopus.android.data.ai

import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.data.BuildConfig
import app.pantopus.android.data.api.models.ai.AIConversationMessagesResponse
import app.pantopus.android.data.api.models.ai.AIConversationsResponse
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.AIApi
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.takencare.FindingThingsFeature
import app.pantopus.android.data.takencare.TakenCareFeature
import app.pantopus.android.ui.screens.ceremonial_mail.CeremonialMailIntent
import app.pantopus.android.ui.screens.compose.pulse.PulseComposeDraftFields
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIDraftCard
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIDraftPrefill
import app.pantopus.android.ui.screens.inbox.conversation.ChatAILink
import app.pantopus.android.ui.screens.inbox.conversation.ChatAIPickupSchedule
import com.squareup.moshi.Moshi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.transformWhile
import kotlinx.coroutines.job
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.logging.HttpLoggingInterceptor
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** The hourly limit (backend/middleware/rateLimiter.js aiChatLimiter). */
private const val HTTP_TOO_MANY_REQUESTS = 429

/**
 * Draft cards this app shows beyond the original ones (`cards` in the chat request): pickup days, action
 * cards and link buttons (AI assistant phase 1 contract, sections 3 to 5), each card's done state in
 * history (phase 3 contract §4.3), the Remember card (phase 3 §5.2), the check-back cards (phase 3 §7.1) and the
 * standing rule cards (phase 3 §18.3). `identity_ask`: this app runs the identity check for Mail and the Wallet from the
 * thread ("Verify it's me" under a reply whose lookup needed it), then sends the question again. `dispatch`: the
 * "What do you need?" cards (draft, rebook, route), offered by the server only while it has dispatch on for the person.
 * `new_menu`: this app has the December 20 side menu and Business Mode, so the assistant names those when it says where
 * something is (the server takes at most 20 of these). `card_sheet`: this app opens "Send a card" and each occasion's own
 * card (`pantopus://cards/birthday`).
 */
private val AI_CARDS =
    listOf("pickup_schedule", "action", "link", "state", "memory", "follow_up", "rules", "identity_ask", "dispatch", "new_menu") +
        "pickup_search" +
        listOf("card_sheet").filter { LaunchFeatures.mailbox && LaunchFeatures.holidayCards }

/**
 * [AI_CARDS] with the drafts this build opens in the app's own composers: a Moment, a letter and a Christmas card
 * (Pantopus AI everywhere contract, section 3). The chat and the history requests send the same list.
 */
private fun aiCards(
    askBar: Boolean,
    ideas: Boolean,
    deals: Boolean,
    itemDeals: Boolean,
): List<String> =
    AI_CARDS + AIComposerDraft.cardNames() + listOf(ASK_BAR_CARD).filter { askBar } +
        listOf(IDEA_CARD, ORDER_CARD).filter { ideas } + listOf(DEALS_CARD).filter { deals } +
        listOf(ITEM_DEALS_CARD).filter { itemDeals } + listOf(AIDealCardParser.NAME).filter { deals || itemDeals }

/** Added while `deal_agent` is on: this app opens "Find work for me", so the assistant can answer with the way to it. */
private const val DEALS_CARD = "deals"

/** The same for "Find it for me". With either of the two this app also draws the one filled card, [AIDealCardParser.NAME]. */
private const val ITEM_DEALS_CARD = "item_deals"

/**
 * Added to `cards` while `taken_care_of` is on: Today has the one Ask bar and the Taken care of page, so the assistant
 * says where those are instead of naming the four buttons.
 */
private const val ASK_BAR_CARD = "ask_bar"

/**
 * Added to `cards` while "Finding things" is on: one idea nearby, or the question of where they are, as a card
 * (docs/product/autopilot-v2/11-finding-things-contract.md, section 8).
 */
private const val IDEA_CARD = "idea"

/** One order to look at, drawn and asked for as an idea is (contract 14, section 4.1). */
private const val ORDER_CARD = "order"

/** An idea card's answer, as `POST /api/ideas` gives it; null when it can't be read. */
private fun ideaOf(draft: JSONObject): IdeaAnswerDto? = runCatching { IDEA_ANSWER.fromJson(draft.toString()) }.getOrNull()

private val IDEA_ANSWER by lazy { Moshi.Builder().build().adapter(IdeaAnswerDto::class.java) }

/** The drafts the app's own composers open: a card of one of these that can't be opened isn't shown. */
private val COMPOSER_TYPES = setOf("moment", "letter", "christmas_card")

/**
 * Added to `cards` when this phone's identity check for Mail and the Wallet (fingerprint, face or the screen lock)
 * would pass right now. The server reads Mail and the Wallet for the assistant only with it; without it the
 * assistant sends the person to that screen, where the app asks.
 */
private const val IDENTITY_CARD = "identity"

/** A turn may take 45 seconds and eight tool rounds (contract section 8); a quiet stretch must not end it. */
private const val STREAM_READ_TIMEOUT_SECONDS = 60L

/** Inside a business: its one-tap cards and what became of them. Nothing of the person's own is offered there. */
private val BUSINESS_CARDS = listOf("action", "state", "visit_moves")

/** What stands in for an answer that isn't for the business that was asked about. */
private const val NOT_HERE = "This business can\u2019t be asked about right now. Please try again later."

/** Errors after which a conversation doesn't go on: the person's place in the business changed, or it is another place's. */
private val CLOSED_CODES = setOf("BUSINESS_CLOSED", "OTHER_WORKSPACE")

/** What the stream says for the assistant's daily budget and its off switch when the server sends no message. */
private val AI_ERROR_TEXT =
    mapOf(
        "AI_BUDGET" to "Pantopus AI has done a lot today. Try again tomorrow.",
        "AI_DISABLED" to "Pantopus AI is paused right now.",
        AiNoticeInterceptor.CODE to AiNoticeCopy.REFUSED,
    )

/** The server's own words for [AI_ERROR_TEXT]'s errors; null for any other error. */
private fun aiErrorMessage(json: JSONObject?): String? {
    json ?: return null
    val code = listOf(json.text("code"), json.text("error")).firstOrNull { it in AI_ERROR_TEXT } ?: return null
    return json.text("message") ?: AI_ERROR_TEXT.getValue(code)
}

/** A pickup-days card's schedule; null for other drafts, or when the draft lacks the home or the garbage day. */
private fun pickupOf(
    type: String,
    draft: JSONObject,
): ChatAIPickupSchedule? {
    if (type != "pickup_schedule") return null
    val homeId = draft.text("home_id") ?: return null
    val weekday = draft.text("garbage_weekday") ?: return null
    return ChatAIPickupSchedule(
        homeId = homeId,
        garbageWeekday = weekday,
        recyclingFrequency = draft.text("recycling_frequency") ?: "not_set",
        recyclingNextDate = draft.text("recycling_next_date"),
    )
}

/** What "Use draft" carries into the composer it opens: a post's text and fields, or a Support Train's story. */
private fun prefillOf(
    type: String,
    draft: JSONObject,
): ChatAIDraftPrefill? =
    when (type) {
        "post" ->
            draft.text("content")?.let {
                ChatAIDraftPrefill(it, postType = draft.text("postType"), title = draft.text("title"), post = postFieldsOf(draft))
            }
        "support_train" -> draft.text("story")?.let { ChatAIDraftPrefill(it) }
        else -> null
    }

/** A post draft's type and its event, deal, lost-and-found and heads-up fields, for the Pulse composer (contract section 8). */
private fun postFieldsOf(draft: JSONObject): PulseComposeDraftFields =
    PulseComposeDraftFields(
        postType = draft.text("postType"),
        eventDate = draft.text("eventDate"),
        eventEndDate = draft.text("eventEndDate"),
        eventVenue = draft.text("eventVenue"),
        dealExpiresAt = draft.text("dealExpiresAt"),
        lostFoundType = draft.text("lostFoundType"),
        safetyAlertKind = draft.text("safetyAlertKind"),
    )

/** How long a Moment stays up and who sees it, in its Post sheet's words ("Shows for 6 hours · Everyone nearby"). */
private fun momentLine(draft: AIComposerDraft.Moment): String? {
    val stays = draft.hours?.let { if (it == 1) "Shows for 1 hour" else "Shows for $it hours" }
    val sees =
        when (draft.audience) {
            "nearby" -> "Everyone nearby"
            "connections" -> "My connections"
            else -> null
        }
    return listOfNotNull(stays, sees).joinToString(" · ").ifEmpty { null }
}

/**
 * A Moment, a letter or a Christmas card as the chat's draft card shows it (contract section 4): what it says, and
 * under it how long and for whom, the kind of letter, or when the card arrives.
 */
private fun composerCard(
    type: String,
    valid: Boolean,
    opens: AIComposerDraft,
): ChatAIDraftCard {
    val id = "${type}_${java.util.UUID.randomUUID()}"
    return when (opens) {
        is AIComposerDraft.Moment ->
            ChatAIDraftCard(
                id = id,
                type = type,
                title = opens.text ?: opens.caption ?: "A photo or video",
                summary = "You take or pick the photo or video in Moments.".takeIf { opens.photo },
                valid = valid,
                opens = opens,
                details = listOfNotNull(momentLine(opens)),
            )
        is AIComposerDraft.Letter ->
            ChatAIDraftCard(
                id = id,
                type = type,
                title = "To ${opens.recipient.name ?: opens.recipient.username ?: "your recipient"}",
                summary = opens.body,
                valid = valid,
                opens = opens,
                // The kind of letter, in the wizard's words.
                details = listOfNotNull(CeremonialMailIntent.entries.firstOrNull { it.wire == opens.intent }?.title),
            )
        is AIComposerDraft.ChristmasCard ->
            ChatAIDraftCard(
                id = id,
                type = type,
                title = "To ${opens.toName ?: opens.toEmail ?: "your recipient"}",
                summary = opens.message,
                valid = valid,
                opens = opens,
                details = listOfNotNull(opens.arrivalLabel, opens.arrivalChanged),
            )
    }
}

/** A text field, or null when it is missing, blank or JSON null (`optString` reads JSON null as "null"). */
private fun JSONObject.text(name: String): String? = if (isNull(name)) null else optString(name).trim().ifEmpty { null }

sealed interface AIChatStreamEvent {
    /** [businessId]: the business the server answers for; null for the person's own. */
    data class Conversation(
        val id: String,
        val businessId: String? = null,
    ) : AIChatStreamEvent

    /** What the assistant is doing while a tool runs ("Drafting your post…"). */
    data class Status(val message: String) : AIChatStreamEvent

    data class TextDelta(val delta: String) : AIChatStreamEvent

    data class Draft(val draft: ChatAIDraftCard) : AIChatStreamEvent

    /** A button to a screen of the app, under the reply it follows (contract section 5). */
    data class Link(val link: ChatAILink) : AIChatStreamEvent

    data class Error(val message: String) : AIChatStreamEvent

    /** The conversation doesn't go on ([CLOSED_CODES]); [message] says why. */
    data class Closed(val message: String) : AIChatStreamEvent

    data object Done : AIChatStreamEvent
}

@Singleton
class AIChatRepository
    @Inject
    constructor(
        private val client: OkHttpClient,
        private val tokenStorage: TokenStorage,
        private val api: AIApi,
        private val appLock: AppLockManager,
        // Nullable so tests can construct without it; Hilt always supplies the singleton.
        private val takenCare: TakenCareFeature? = null,
        private val findingThings: FindingThingsFeature? = null,
        private val deals: DealSwitches? = null,
    ) {
        // Check at each request. A prior message never authorizes restoring a private link.
        private fun cardsForRequest(): List<String> {
            val cards =
                aiCards(
                    askBar = takenCare?.on?.value == true,
                    ideas = findingThings?.on?.value == true,
                    deals = deals?.dealsOn?.value == true,
                    itemDeals = deals?.itemDealsOn?.value == true,
                )
            return if (appLock.passesSensitiveCheckNow()) cards + IDENTITY_CARD else cards
        }

        // HttpLoggingInterceptor at Level.BODY (debug builds) buffers the
        // whole response before returning it to the caller, which turns the
        // SSE stream into a single blob delivered only after generation
        // finishes — the chat sits on "Thinking…" the entire time.
        private val streamingClient: OkHttpClient by lazy {
            client
                .newBuilder()
                .apply { interceptors().removeAll { it is HttpLoggingInterceptor } }
                .readTimeout(STREAM_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .build()
        }

        /**
         * List the user's AI conversations (metadata only — newest-updated
         * first). Route `backend/routes/ai.js:358`. Used to restore the
         * latest conversation id across app relaunches.
         */
        suspend fun conversations(
            oldestFirst: Boolean = false,
            businessId: String? = null,
        ): NetworkResult<AIConversationsResponse> =
            safeApiCall { api.conversations(if (oldestFirst) "oldest" else null, businessId) }.onlyFor(businessId) { it.business?.id }

        /** Whether an answer is for the business that was asked about; always true for the person's own. */
        private fun isFor(
            businessId: String?,
            answered: String?,
        ): Boolean = businessId == null || businessId.equals(answered, ignoreCase = true)

        private fun <T> NetworkResult<T>.onlyFor(
            businessId: String?,
            answered: (T) -> String?,
        ): NetworkResult<T> =
            if (this is NetworkResult.Success && !isFor(businessId, answered(data))) {
                NetworkResult.Failure(NetworkError.Decoding(IllegalStateException("Not for this business")))
            } else {
                this
            }

        /** Whether this server keeps what is asked inside a business apart; an older one would answer it as a personal question. */
        suspend fun asksInBusiness(): Boolean = ((safeApiCall { api.health() } as? NetworkResult.Success)?.data?.businessAsk ?: 0) >= 1

        /**
         * One conversation's earlier turns, so a restored thread shows what
         * the assistant remembers. It sends the chat request's card list, so
         * history holds only the cards this app shows. Route `backend/routes/ai.js:459`.
         */
        suspend fun conversationMessages(
            id: String,
            businessId: String? = null,
        ): NetworkResult<AIConversationMessagesResponse> {
            val session = tokenStorage.sessionMarker() ?: return NetworkResult.Failure(NetworkError.Unauthorized)
            val cards = if (businessId == null) cardsForRequest() else BUSINESS_CARDS
            val result =
                safeApiCall { api.conversationMessages(id, cards.joinToString(","), businessId) }
                    .onlyFor(businessId) { it.business?.id }
            if (session != tokenStorage.sessionMarker()) return NetworkResult.Failure(NetworkError.Unauthorized)
            if (result !is NetworkResult.Success || (IDENTITY_CARD in cards && appLock.passesSensitiveCheckNow())) return result

            // A slow read can outlast the device check. Keep ordinary links and text.
            val messages =
                result.data.messages.map { message ->
                    message.copy(links = message.links?.filterNot { it.url?.startsWith("pantopus://order/") == true })
                }
            return NetworkResult.Success(result.data.copy(messages = messages))
        }

        /** A restored draft (`GET …/messages`) as the card a streamed one becomes. */
        fun draftCard(
            type: String,
            fields: Map<String, Any?>,
        ): ChatAIDraftCard? = parseDraft(JSONObject().put("type", type).put("valid", true).put("draft", JSONObject(fields)))

        /** A restored link button; null without a label or a URL. */
        fun link(
            label: String?,
            url: String?,
        ): ChatAILink? {
            val text = label?.trim()?.ifEmpty { null } ?: return null
            return url?.trim()?.ifEmpty { null }?.let { ChatAILink(label = text, url = it) }
        }

        /** Delete all the person had inside one business, closed ones too. */
        suspend fun deleteConversations(businessId: String): NetworkResult<Unit> = safeApiCall { api.deleteConversations(businessId) }

        /** Delete one conversation for good. Route `backend/routes/ai.js:451`. */
        suspend fun deleteConversation(id: String): NetworkResult<Unit> = safeApiCall { api.deleteConversation(id) }

        /**
         * One turn of the assistant over server-sent events. [context] says which screen the thread was
         * opened from (contract section 6); it goes with every message while the thread keeps it. Inside a business only the
         * business goes: the server checks the person's role there for every message.
         */
        fun streamChat(
            message: String,
            conversationId: String?,
            images: List<String> = emptyList(),
            context: AIScreenContext? = null,
        ): Flow<AIChatStreamEvent> =
            flow {
                val requestBody =
                    JSONObject()
                        .put("message", message)
                        .apply {
                            if (!conversationId.isNullOrBlank()) put("conversationId", conversationId)
                            if (images.isNotEmpty()) put("images", org.json.JSONArray(images))
                            // The cards this app shows beyond the original ones; the server offers
                            // the matching tools only to apps that list them.
                            val businessId = context?.businessId
                            put("cards", org.json.JSONArray(if (businessId == null) cardsForRequest() else BUSINESS_CARDS))
                            if (businessId != null) put("business_id", businessId) else context?.let { put("context", it.toRequestJson()) }
                        }
                        .toString()
                        .toRequestBody("application/json".toMediaType())
                val builder =
                    Request
                        .Builder()
                        .url(BuildConfig.PANTOPUS_API_BASE_URL.trimEnd('/') + "/api/ai/chat")
                        .post(requestBody)
                        .header("Accept", "text/event-stream")
                        .header("Content-Type", "application/json")
                tokenStorage.accessToken()?.let { builder.header("Authorization", "Bearer $it") }
                val request = builder.build()
                val call = streamingClient.newCall(request)
                // The blocking execute/read below can't observe coroutine
                // cancellation on its own — tear the HTTP call (and the
                // server-side generation) down as soon as the collecting
                // job is cancelled (Stop button, screen exit).
                currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
                try {
                    call.execute().use { response ->
                        if (!response.isSuccessful) {
                            // The daily budget, the off switch and the hourly limit are not connection problems.
                            val refusal = runCatching { JSONObject(response.body?.string().orEmpty()) }.getOrNull()
                            emit(
                                AIChatStreamEvent.Error(
                                    aiErrorMessage(refusal)
                                        ?: if (response.code == HTTP_TOO_MANY_REQUESTS) {
                                            "You've reached this hour's limit for Pantopus AI. Please try again later."
                                        } else {
                                            "Failed to connect to AI."
                                        },
                                ),
                            )
                            return@flow
                        }
                        val source = response.body?.source() ?: return@flow
                        var eventName: String? = null
                        var data: String? = null
                        while (!source.exhausted()) {
                            val line = source.readUtf8Line() ?: break
                            when {
                                line.startsWith("event: ") -> eventName = line.removePrefix("event: ").trim()
                                line.startsWith("data: ") -> data = line.removePrefix("data: ")
                                line.isEmpty() && eventName != null && data != null -> {
                                    parseEvent(eventName!!, data!!)?.let { emit(it) }
                                    eventName = null
                                    data = null
                                }
                            }
                        }
                    }
                } catch (error: IOException) {
                    // call.cancel() surfaces as an IOException from the
                    // blocking read — rethrow it as cancellation (not a
                    // stream failure) when the job was cancelled.
                    currentCoroutineContext().ensureActive()
                    throw error
                }
            }.flowOn(Dispatchers.IO)
                .endingElsewhere(context?.businessId)

        /** An answer for anybody but this business (an older server) ends at once: nothing of it is shown or kept. */
        @OptIn(ExperimentalCoroutinesApi::class)
        private fun Flow<AIChatStreamEvent>.endingElsewhere(businessId: String?): Flow<AIChatStreamEvent> =
            transformWhile { event ->
                val elsewhere = event is AIChatStreamEvent.Conversation && !isFor(businessId, event.businessId)
                emit(if (elsewhere) AIChatStreamEvent.Error(NOT_HERE) else event)
                !elsewhere
            }

        private fun parseEvent(
            eventName: String,
            data: String,
        ): AIChatStreamEvent? {
            val json = runCatching { JSONObject(data) }.getOrNull() ?: return null
            return when (eventName) {
                "conversation" ->
                    json.text("conversationId")?.let { AIChatStreamEvent.Conversation(it, json.optJSONObject("business")?.text("id")) }
                "status" -> json.optString("message").takeIf { it.isNotBlank() }?.let(AIChatStreamEvent::Status)
                "text_delta" -> AIChatStreamEvent.TextDelta(json.optString("delta"))
                "draft" -> parseDraft(json)?.let(AIChatStreamEvent::Draft)
                "link" -> link(json.text("label"), json.text("url"))?.let(AIChatStreamEvent::Link)
                "error" -> {
                    val message = aiErrorMessage(json) ?: json.text("message") ?: json.text("error") ?: "AI error."
                    // The stream carries the code as `error`.
                    if (json.text("error") in CLOSED_CODES) AIChatStreamEvent.Closed(message) else AIChatStreamEvent.Error(message)
                }
                "done" -> AIChatStreamEvent.Done
                else -> null
            }
        }

        private fun actionCard(
            type: String,
            valid: Boolean,
            draft: JSONObject,
        ): ChatAIDraftCard? =
            AIActionCardParser.card(draft)?.let { card ->
                ChatAIDraftCard(id = "action_${card.id}", type = type, title = card.title, valid = valid, action = card)
            }

        private fun ideaCard(
            type: String,
            draft: JSONObject,
        ): ChatAIDraftCard? =
            ideaOf(draft)?.let { answer ->
                val title = answer.idea?.title ?: answer.message?.title.orEmpty()
                ChatAIDraftCard(id = "idea_${java.util.UUID.randomUUID()}", type = type, title = title, idea = answer)
            }

        private fun parseDraft(json: JSONObject): ChatAIDraftCard? {
            val type = json.optString("type", "draft")
            val valid = json.optBoolean("valid", true)
            val draft = json.optJSONObject("draft") ?: JSONObject()
            if (type == "action") return actionCard(type, valid, draft)
            if (type == IDEA_CARD || type == ORDER_CARD) return ideaCard(type, draft)
            // A Moment, a letter or a Christmas card: the app's own composer opens it (AI everywhere contract, section 4).
            if (type in COMPOSER_TYPES) return AIComposerDraft.of(type, draft)?.let { composerCard(type, valid, it) }
            val story = draft.text("story")
            val content = draft.text("content")
            val title =
                if (type == "support_train") {
                    "Support Train"
                } else {
                    draft.text("title")
                        ?: draft.text("summary")
                        ?: content
                        ?: "${type.replaceFirstChar { it.uppercase() }} draft"
                }
            val summary = draft.text("description") ?: content ?: draft.text("summary") ?: story
            val price =
                when {
                    draft.has("price") -> "$${draft.opt("price")}"
                    draft.has("amount") -> "$${draft.opt("amount")}"
                    else -> null
                }
            return ChatAIDraftCard(
                id = "${type}_${java.util.UUID.randomUUID()}",
                type = type,
                title = title,
                summary = summary,
                priceLabel = price,
                valid = valid,
                prefill = prefillOf(type, draft),
                pickup = pickupOf(type, draft),
            )
        }
    }
