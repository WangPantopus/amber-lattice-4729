@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Immutable
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.ai.AIComposerDraft
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.models.chats.ChatAttachmentDto
import app.pantopus.android.ui.screens.compose.pulse.PulseComposeDraftFields
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneyMode
import app.pantopus.android.ui.theme.PantopusIcon
import java.io.File

/**
 * Presentation mode for the conversation surface. Orthogonal to
 * [ChatCounterparty] (who you're talking to) — `mode` drives the chrome
 * (avatar treatment, empty/welcome state, bubble shapes). [Dm] is the
 * default human DM/group thread; [AiAssistant] is the Pantopus AI thread;
 * [CreatorThread] / [FanThread] add creator/fan-specific chrome.
 */
enum class ChatConversationMode { Dm, AiAssistant, CreatorThread, FanThread }

/** Creator-side context rendered above a creator/fan DM thread. */
@Immutable
data class ChatCreatorThreadContext(
    /**
     * The persona whose creator inbox this thread belongs to. `null` when
     * the caller hasn't resolved it — the audience strip then shows the
     * generic "Creator inbox" label rather than a placeholder name.
     */
    val personaName: String? = null,
    /**
     * Reach / engagement line under the strip title. `null` unless the
     * caller has real audience analytics for this persona; there is no
     * per-thread analytics payload on the wire, so it normally stays null.
     */
    val audienceSummary: String? = null,
    val fanTierName: String,
    /** Tier rank (1=Free, 2=Bronze, 3=Silver, 4=Gold). */
    val fanTierRank: Int,
    /**
     * Header sub-line ("Member since …"). `null` when the membership join
     * date / distance isn't known — the header then drops the line instead
     * of inventing one.
     */
    val fanSubtitle: String? = null,
    /**
     * `null` when the backend hasn't reported a reply allowance for this
     * thread. There is no creator-side weekly reply quota on the wire yet
     * (`backend/routes/personaDms.js` only meters the fan), so the meter and
     * its lock stay hidden instead of showing invented counts.
     */
    val quota: ChatCreatorQuota? = null,
    /**
     * The real, creator-authored tier this fan can be invited up to. `null`
     * when the caller hasn't loaded the persona's tier ladder — the A15.4
     * upgrade card is then omitted rather than pitching an invented tier
     * name or invented perks.
     */
    val upgradeOffer: ChatCreatorUpgradeOffer? = null,
) {
    companion object {
        private const val TIER_RANK_FREE = 1

        /**
         * Context for a creator thread where only the fan's tier is known.
         * Everything else stays null — the persona name, the audience
         * summary, the membership sub-line and the upgrade ladder all need
         * data the creator-inbox row does not carry, and inventing them
         * would ship one creator's copy to every creator.
         */
        fun defaults(
            fanTierName: String = "Free",
            fanTierRank: Int = TIER_RANK_FREE,
        ): ChatCreatorThreadContext =
            ChatCreatorThreadContext(
                fanTierName = fanTierName,
                fanTierRank = fanTierRank,
            )
    }
}

/**
 * A15.4 upgrade-fan card payload. Every string here is creator-authored
 * tier data (`GET /api/personas/:handle/tiers` — name / description /
 * price) or derived from the tier's published policy fields. Nothing in
 * this type may be synthesised by the UI.
 */
@Immutable
data class ChatCreatorUpgradeOffer(
    /** The tier's own name, exactly as the creator published it. */
    val tierName: String,
    /** Formatted price, e.g. "$15/mo". `null` when the tier has no price. */
    val priceLabel: String? = null,
    /** The tier's creator-authored description; `null` hides the body. */
    val summary: String? = null,
    /**
     * Perk lines built from the tier's published policy fields
     * (`msgThreadsPerPeriod`, `replyPolicy`, `creatorCanInitiateDm`).
     * Empty hides the perk block.
     */
    val perks: List<String> = emptyList(),
    /**
     * False until a creator→fan upgrade-offer endpoint exists. The send
     * action renders disabled with an honest note while this is false.
     */
    val canSendOffer: Boolean = false,
)

@Immutable
data class ChatCreatorQuota(
    val used: Int,
    val total: Int,
    val resetCopy: String,
) {
    /**
     * A [total] of zero means "no replies allowed", which is maxed — the
     * unknown case is modelled by a null quota, not by a zero total.
     */
    val isMaxed: Boolean
        get() = used >= total
}

/**
 * A15.5 `.openers .op` — a suggested first message on the empty fan
 * thread. Tapping one fills the composer. [id] doubles as the test tag
 * suffix so iOS and Android address the same rows.
 */
@Immutable
data class FanOpener(
    val id: String,
    val icon: PantopusIcon,
    val label: String,
    val title: String,
)

class ChatCreatorThreadChrome(
    val context: ChatCreatorThreadContext,
    val onOpenAudienceProfile: () -> Unit = {},
)

data class ChatConversationChrome(
    val mode: ChatConversationMode = ChatConversationMode.Dm,
    val fanEntitlement: ChatFanEntitlement? = null,
    val creatorThread: ChatCreatorThreadChrome? = null,
)

@Immutable
data class ChatConversationRouteArgs(
    val mode: ChatThreadMode,
    val counterparty: ChatCounterparty,
    val currentUserId: String,
    val scrollToMessageId: String? = null,
    val initialTopic: ChatInitialTopic? = null,
    /** Backing gig for gig rooms — drives the A15 pinned context strip. */
    val gigId: String? = null,
    /** The screen an assistant thread was opened from (Ask Pantopus), or null. */
    val aiContext: AIScreenContext? = null,
    /** A brief's or nudge's notification id: the assistant thread opens at its message. */
    val aiNudgeId: String? = null,
    /** The conversation that brief or nudge was added to: the assistant thread opens and continues it. */
    val aiConversationId: String? = null,
    /**
     * A launcher shortcut's fixed key (AI assistant phase 3 contract §8.4): `starter:catch_up_nearby` sends its
     * question, `compose:start_plan` or `compose:remind_household` puts its words in the composer. Done once.
     */
    val aiOpening: String? = null,
    /** Today's sky, shared from under the sun card: put in the composer once, to send with a note. */
    val sharedFile: File? = null,
    /** "Ask for a quote" (Wave C): words put in the composer once, unsent. */
    val draftText: String? = null,
    /**
     * Pay & Wallet's Pay or Request (nav simplification spec 2.3): this one-to-one chat opens with its Pay or Request
     * money sheet already open, once, when the server allows it for this person.
     */
    val openMoney: PersonMoneyMode? = null,
)

/**
 * A15 `.ctx-strip` — pinned gig context rendered under the header of a
 * gig room. Built from the gig detail fetch keyed by the route's gigId.
 */
@Immutable
data class ChatGigContextStrip(
    val gigId: String,
    val title: String,
    val meta: String,
)

@Immutable
data class ChatInitialTopic(
    val topicType: String,
    val topicRefId: String? = null,
    val title: String,
)

/** Counterparty type — drives the header swap + empty-state copy. */
sealed interface ChatCounterparty {
    val displayName: String

    data class Person(
        override val displayName: String,
        val initials: String,
        val locality: String? = null,
        val verified: Boolean = false,
        val online: Boolean = false,
        val avatarUrl: String? = null,
    ) : ChatCounterparty

    data class Group(
        override val displayName: String,
        val memberCount: Int? = null,
    ) : ChatCounterparty

    data class Ai(
        override val displayName: String,
    ) : ChatCounterparty
}

/** The customer a business's chat can send an invoice to: the person on the other side of that one-to-one room. */
@Immutable
data class ChatInvoiceCustomer(
    val userId: String,
    val name: String,
)

/** Source-of-truth identifier for the thread. */
sealed interface ChatThreadMode {
    data class Room(val id: String, val asBusinessUserId: String? = null) : ChatThreadMode

    data class Person(val otherUserId: String) : ChatThreadMode

    data object Ai : ChatThreadMode
}

enum class ChatMessageSide { Incoming, Outgoing }

/** [Refused]: the server refused the send (403); resending cannot succeed. */
enum class ChatDeliveryState { Sending, Queued, Failed, Refused, Sent, Delivered, Read }

@Immutable
data class ChatFanEntitlement(
    val currentTier: String,
    val renewsOn: String,
    val messagesLeft: Int,
    val messageLimit: Int,
    val resetCopy: String,
    val requiredReplyTier: String? = null,
) {
    val canReply: Boolean
        get() = requiredReplyTier == null && messagesLeft > 0
}

enum class ChatSystemLinkAccent { Primary, Success, Warning, Error }

enum class ChatQueuedAttachmentKind { Image, Document }

/** A document sent to the assistant (a PDF), as its chip shows it: the file's name and size. */
@Immutable
data class ChatSentFile(
    val name: String,
    val sizeLabel: String? = null,
)

/**
 * A photo sent from this phone, shown from its picked bytes (never written to an image cache). Equal by the
 * attachment id, which names one picked file.
 */
@Immutable
class ChatLocalPhoto(
    val id: String,
    val bytes: ByteArray,
) {
    override fun equals(other: Any?): Boolean = other is ChatLocalPhoto && other.id == id

    override fun hashCode(): Int = id.hashCode()
}

@Immutable
data class ChatQueuedAttachment(
    val id: String,
    val kind: ChatQueuedAttachmentKind,
    val filename: String,
    val mimeType: String = "application/octet-stream",
    val bytes: ByteArray? = null,
    /** Where the picked file is on the phone (its content:// address): a photo sent to the assistant shows from it. */
    val sourceUri: String? = null,
)

/**
 * Inline "this would cost about $X" estimate rendered inside an AI reply
 * bubble (`AiEstimateCard`).
 */
@Immutable
data class ChatEstimate(
    val amount: String,
    val basis: String,
    val confidence: String,
)

/** A draft's text for the composer it opens: a post's body (with its type and headline), or a Support Train's story. */
@Immutable
data class ChatAIDraftPrefill(
    val body: String,
    /** The assistant's post type (`lost_found`, `event`, …), for posts. */
    val postType: String? = null,
    /** A post's headline, when the draft has one. */
    val title: String? = null,
    /** A post's exact type and its event, deal, lost-and-found and heads-up fields. */
    val post: PulseComposeDraftFields? = null,
)

/**
 * The household's pickup days as the assistant read them. Save writes them through
 * `PUT /api/homes/:id/calendar/pickup-day`, as the Today editor does.
 */
@Immutable
data class ChatAIPickupSchedule(
    val homeId: String,
    /** MO TU WE TH FR SA SU */
    val garbageWeekday: String,
    /** `not_set`, `weekly` or `biweekly`. */
    val recyclingFrequency: String,
    val recyclingNextDate: String? = null,
    /** Null until the person taps Save. */
    val save: ChatAIPickupSave? = null,
)

sealed interface ChatAIPickupSave {
    data object Saving : ChatAIPickupSave

    data object Saved : ChatAIPickupSave

    data class Failed(val message: String) : ChatAIPickupSave
}

@Immutable
data class ChatAIDraftCard(
    val id: String,
    val type: String,
    val title: String,
    val summary: String? = null,
    val priceLabel: String? = null,
    val valid: Boolean = true,
    /** What "Use draft" carries into the composer. */
    val prefill: ChatAIDraftPrefill? = null,
    /** A pickup-days card's schedule and where its Save stands. */
    val pickup: ChatAIPickupSchedule? = null,
    /** An action card (type `action`): its fields, buttons and how they went. */
    val action: ChatAIActionCard? = null,
    /** A Moment, a letter or a Christmas card: what its button carries into the app's own composer. */
    val opens: AIComposerDraft? = null,
    /** Lines under the summary: how long and for whom, the kind of letter, when the card arrives. */
    val details: List<String> = emptyList(),
) {
    /** Launch cut: a task (#4) or listing (#3) draft opens a composer hidden for the first launch. */
    val isLaunchAvailable: Boolean
        get() =
            when (type) {
                "gig" -> LaunchFeatures.openGigs
                "listing" -> LaunchFeatures.marketplace
                else -> true
            }
}

/** Launch cut #3 (Marketplace): a conversation topic about a listing is hidden for the first launch. */
internal fun isTopicLaunchAvailable(topicType: String): Boolean = LaunchFeatures.marketplace || topicType !in MARKETPLACE_TOPIC_TYPES

private val MARKETPLACE_TOPIC_TYPES = setOf("listing", "marketplace")

@Immutable
data class ChatReplyPreview(
    val messageId: String,
    val senderName: String,
    val text: String,
    val roomId: String? = null,
)

/**
 * A reply to a Moment, drawn as a small quote above the text (Pantopus Moments contract "Chat"): "Replied to your
 * Moment" for its author, "Replied to their Moment" for the sender, and "Moment ended" with no picture once it has.
 */
@Immutable
data class ChatMomentQuote(
    val momentId: String,
    val label: String,
    /** A small picture of the photo or the video's poster; null for a text card and once it ended. */
    val thumbUrl: String?,
    val ended: Boolean,
    /** `photo`, `video` or `text`. */
    val kind: String? = null,
    /** A live text card's color and first words (contract v3.2): the quote is a small card with them. */
    val background: String? = null,
    val excerpt: String? = null,
)

@Immutable
data class ChatBubbleReaction(
    val reaction: String,
    val count: Int,
    val reactedByMe: Boolean,
)

@Immutable
data class ChatConversationTopic(
    val id: String,
    val topicType: String,
    val title: String,
    val status: String? = null,
)

@Immutable
data class ChatLocationCard(
    val latitude: Double,
    val longitude: Double,
    val address: String,
)

@Immutable
data class ChatGigOfferCard(
    val gigId: String,
    val title: String,
    val category: String? = null,
    val priceLabel: String? = null,
    val status: String? = null,
)

@Immutable
data class ChatListingOfferCard(
    val listingId: String,
    val title: String,
    val category: String? = null,
    val priceLabel: String,
    val condition: String? = null,
    val imageUrl: String? = null,
)

@Immutable
data class ChatShareGigOption(
    val id: String,
    val title: String,
    val category: String? = null,
    val price: Double? = null,
    val status: String? = null,
)

@Immutable
data class ChatShareListingOption(
    val id: String,
    val title: String,
    val category: String? = null,
    val price: Double? = null,
    val isFree: Boolean = false,
    val condition: String? = null,
    val imageUrl: String? = null,
)

/** A downloaded chat attachment, ready to open in another app. */
data class ChatOpenFile(
    val file: File,
    val mimeType: String,
    val liveFile: File? = null,
)

/** Body of a single bubble. */
sealed interface ChatBubbleBody {
    data class Text(val text: String) : ChatBubbleBody

    data class TextWithImages(
        val text: String,
        val imageUrls: List<String>,
        /** Documents (PDFs) sent to the assistant with the message, shown as file chips. */
        val files: List<ChatSentFile> = emptyList(),
    ) : ChatBubbleBody

    /**
     * One or more photos. [caption] is the text sent with them; [moreUrls]
     * are the message's further photos after [url]. [local] are the same
     * photos as picked on this phone, shown while they send and after.
     */
    data class Image(
        val url: String?,
        val caption: String? = null,
        val moreUrls: List<String> = emptyList(),
        val local: List<ChatLocalPhoto> = emptyList(),
    ) : ChatBubbleBody

    /**
     * A file (document, video, …). [fileUrl] is its `/api/chat/files/:id`
     * proxy URL, fetched with the session to open it in another app.
     */
    data class Attachment(
        val filename: String,
        val sizeLabel: String? = null,
        val caption: String? = null,
        val fileUrl: String? = null,
        val mimeType: String? = null,
        val liveVideoFileId: String? = null,
    ) : ChatBubbleBody

    data class LocationCard(val card: ChatLocationCard) : ChatBubbleBody

    data class GigOfferCard(val card: ChatGigOfferCard) : ChatBubbleBody

    data class ListingOfferCard(val card: ChatListingOfferCard) : ChatBubbleBody

    data class SystemLink(
        val label: String,
        val sub: String,
        val accent: ChatSystemLinkAccent,
    ) : ChatBubbleBody

    /**
     * Structured AI reply: prose plus an optional inline estimate card.
     * Renders wider than a plain bubble with a "Pantopus AI" tag
     * (`AiAssistant` mode only).
     */
    data class AiReply(
        val text: String,
        val estimate: ChatEstimate?,
        val drafts: List<ChatAIDraftCard> = emptyList(),
        /** What the assistant is doing while the reply is pending ("Drafting your post…"). */
        val status: String? = null,
        /** Buttons to screens of the app, under the reply. */
        val links: List<ChatAILink> = emptyList(),
    ) : ChatBubbleBody
}

internal val ChatBubbleBody.isRichCard: Boolean
    get() =
        this is ChatBubbleBody.LocationCard ||
            this is ChatBubbleBody.GigOfferCard ||
            this is ChatBubbleBody.ListingOfferCard ||
            this is ChatBubbleBody.SystemLink

@Immutable
data class ChatBubbleContent(
    val id: String,
    val side: ChatMessageSide,
    val body: ChatBubbleBody,
    val replyPreview: ChatReplyPreview? = null,
    /** The Moment this message replies to, if any. */
    val momentQuote: ChatMomentQuote? = null,
    val reactions: List<ChatBubbleReaction> = emptyList(),
    val hasTail: Boolean,
    val stamp: String?,
    val deliveryState: ChatDeliveryState?,
    val lockedTier: String? = null,
    val sentSupportTier: String? = null,
    val isContinuation: Boolean = false,
    /** Public sender label for multi-person rooms; never the room title. */
    val senderName: String? = null,
    /** The person who sent an incoming message in such a room, whose profile the sender's name and photo open. */
    val senderUserId: String? = null,
    /** The photo of whoever sent an incoming message, in any thread; null for outgoing ones and senders without one. */
    val senderAvatarUrl: String? = null,
    val attachments: List<ChatAttachmentDto> = emptyList(),
)

@Immutable
data class ChatDayDivider(
    val id: String,
    val label: String,
)

/** Inline creator-side reference to a broadcast that prompted the DM. */
@Immutable
data class ChatBroadcastReference(
    val id: String,
    val title: String,
    val subtitle: String,
    val metric: String,
)

sealed interface ChatTimelineRow {
    val rowId: String

    /** The message this row draws, read once it is on screen: a bubble, a card or a server's line. Null for a divider. */
    val messageId: String? get() = null

    data class DayDivider(val divider: ChatDayDivider) : ChatTimelineRow {
        override val rowId: String = "divider_${divider.id}"
    }

    data class BroadcastReference(val reference: ChatBroadcastReference) : ChatTimelineRow {
        override val rowId: String = "broadcast_${reference.id}"
        override val messageId: String = reference.id
    }

    data class Bubble(val content: ChatBubbleContent) : ChatTimelineRow {
        override val rowId: String = "bubble_${content.id}"
        override val messageId: String = content.id
    }

    /**
     * Topic-change marker on the unfiltered person thread — [id] is the id
     * of the first message filed under the new topic, keeping LazyColumn
     * keys unique. [label] is the topic title (fallback "General").
     */
    data class TopicDivider(val id: String, val label: String) : ChatTimelineRow {
        override val rowId: String = "topic_$id"
    }

    /**
     * A line the server writes into a room (`message_type: "system"`), shown centered and quiet: a plan's chat
     * says "Alex is on the way" and "Sam let in Priya + 1" this way (Nearby Plans board A4).
     */
    data class SystemNote(val id: String, val text: String) : ChatTimelineRow {
        override val rowId: String = "system_$id"
        override val messageId: String = id
    }

    /** An invoice, a person's request or a person's payment, drawn as its live card (money loop, Dec 3). */
    data class MoneyCard(val model: ChatMoneyCard) : ChatTimelineRow {
        override val rowId: String = "system_${model.messageId}"
        override val messageId: String = model.messageId
    }

    /** A business's quote, drawn as its live card (Wave C). */
    data class QuoteCard(override val messageId: String, val card: BusinessQuoteCardDto) : ChatTimelineRow {
        override val rowId: String = "system_$messageId"
    }
}

@Immutable
data class ChatPromptChip(
    val id: String,
    val label: String,
    val icon: PantopusIcon,
)

sealed interface ChatConversationUiState {
    data object Loading : ChatConversationUiState

    data object Empty : ChatConversationUiState

    data class Loaded(val rows: List<ChatTimelineRow>) : ChatConversationUiState

    data class Error(val message: String) : ChatConversationUiState
}
