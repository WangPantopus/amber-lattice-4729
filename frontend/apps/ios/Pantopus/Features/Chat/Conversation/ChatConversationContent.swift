//
//  ChatConversationContent.swift
//  Pantopus
//
//  Render models for the chat conversation screen. The view is pure
//  display — projections from `ChatMessageDTO` → `ChatBubbleContent`
//  / `ChatSystemPillContent` live in the view-model.
//

// swiftlint:disable enum_case_associated_values_count file_length

import Foundation

/// Presentation mode for the conversation surface. Orthogonal to
/// `ChatCounterparty` (who you're talking to) — `mode` drives the chrome
/// (avatar treatment, empty/welcome state, bubble shapes). `.dm` is the
/// default human DM/group thread; `.aiAssistant` is the Pantopus AI
/// thread; `.creatorThread` / `.fanThread` add creator/fan-specific chrome.
public enum ChatConversationMode: String, Sendable, Hashable {
    case dm
    case aiAssistant
    case creatorThread
    case fanThread
}

/// Creator-side context rendered above a creator/fan DM thread.
public struct ChatCreatorThreadContext: Sendable, Hashable {
    /// The persona whose creator inbox this thread belongs to. `nil` when
    /// the caller hasn't resolved it — the audience strip then shows the
    /// generic "Creator inbox" label rather than a placeholder name.
    public let personaName: String?
    /// Reach / engagement line under the strip title. `nil` unless the
    /// caller has real audience analytics for this persona; there is no
    /// per-thread analytics payload on the wire, so it normally stays nil.
    public let audienceSummary: String?
    public let fanTierName: String
    /// Tier rank (1=Free, 2=Bronze, 3=Silver, 4=Gold). The visual
    /// palette intentionally mirrors Creator Inbox's semantic-token
    /// mapping; tier-specific color tokens do not exist in the app
    /// theme today.
    public let fanTierRank: Int
    /// Header sub-line ("Member since …"). `nil` when the membership
    /// join date / distance isn't known — the header then drops the line
    /// instead of inventing one.
    public let fanSubtitle: String?
    /// `nil` when the backend hasn't reported a reply allowance for this
    /// thread. There is no creator-side weekly reply quota on the wire yet
    /// (`backend/routes/personaDms.js` only meters the fan), so the meter
    /// and its lock stay hidden instead of showing invented counts.
    public let quota: ChatCreatorQuota?
    /// The real, creator-authored tier this fan can be invited up to.
    /// `nil` when the caller hasn't loaded the persona's tier ladder — the
    /// A15.4 upgrade card is then omitted rather than pitching an invented
    /// tier name or invented perks.
    public let upgradeOffer: ChatCreatorUpgradeOffer?

    public init(
        personaName: String? = nil,
        audienceSummary: String? = nil,
        fanTierName: String,
        fanTierRank: Int,
        fanSubtitle: String? = nil,
        quota: ChatCreatorQuota? = nil,
        upgradeOffer: ChatCreatorUpgradeOffer? = nil
    ) {
        self.personaName = personaName
        self.audienceSummary = audienceSummary
        self.fanTierName = fanTierName
        self.fanTierRank = fanTierRank
        self.fanSubtitle = fanSubtitle
        self.quota = quota
        self.upgradeOffer = upgradeOffer
    }

    /// Context for a creator thread where only the fan's tier is known.
    /// Everything else stays nil — the persona name, the audience summary,
    /// the membership sub-line and the upgrade ladder all need data the
    /// creator-inbox row does not carry, and inventing them would ship
    /// another creator's copy to every creator.
    public static func defaults(fanTierName: String = "Free", fanTierRank: Int = 1) -> ChatCreatorThreadContext {
        ChatCreatorThreadContext(
            fanTierName: fanTierName,
            fanTierRank: fanTierRank
        )
    }
}

/// A15.4 upgrade-fan card payload. Every string here is creator-authored
/// tier data (`GET /api/personas/:handle/tiers` — name / description /
/// price) or derived from the tier's published policy fields. Nothing in
/// this struct may be synthesised by the UI.
public struct ChatCreatorUpgradeOffer: Sendable, Hashable {
    /// The tier's own name, exactly as the creator published it.
    public let tierName: String
    /// Formatted price, e.g. "$15/mo". `nil` when the tier has no price
    /// on the wire.
    public let priceLabel: String?
    /// The tier's creator-authored description. `nil` hides the body
    /// paragraph.
    public let summary: String?
    /// Perk lines built from the tier's published policy fields
    /// (`msgThreadsPerPeriod`, `replyPolicy`, `creatorCanInitiateDm`).
    /// Empty hides the perk block.
    public let perks: [String]
    /// False until a creator→fan upgrade-offer endpoint exists. The send
    /// action renders disabled with an honest note while this is false.
    public let canSendOffer: Bool

    public init(
        tierName: String,
        priceLabel: String? = nil,
        summary: String? = nil,
        perks: [String] = [],
        canSendOffer: Bool = false
    ) {
        self.tierName = tierName
        self.priceLabel = priceLabel
        self.summary = summary
        self.perks = perks
        self.canSendOffer = canSendOffer
    }
}

public struct ChatCreatorQuota: Sendable, Hashable {
    public let used: Int
    public let total: Int
    public let resetCopy: String

    public init(used: Int, total: Int, resetCopy: String) {
        self.used = used
        self.total = total
        self.resetCopy = resetCopy
    }

    /// True when the creator has used all weekly replies for this fan tier.
    /// A `total` of zero means "no replies allowed", which is maxed — the
    /// unknown case is modelled by a nil quota, not by a zero total.
    public var isMaxed: Bool {
        used >= total
    }
}

/// Counterparty type. Drives the header swap, empty-state copy, and
/// composer placeholder.
public enum ChatCounterparty: Sendable, Hashable {
    /// `isBusiness`: one person's chat with a business, which goes by its whole name.
    case person(name: String, initials: String, locality: String?, verified: Bool, online: Bool, isBusiness: Bool = false)
    case group(name: String, memberCount: Int?)
    case ai(name: String)

    public var displayName: String {
        switch self {
        case let .person(name, _, _, _, _, _): name
        case let .group(name, _): name
        case let .ai(name): name
        }
    }
}

/// A15 `.ctx-strip` — pinned gig context rendered under the header of
/// a gig-room thread. Built by the VM from `GET /api/gigs/:id`.
public struct ChatGigContextStrip: Sendable, Hashable {
    public let gigId: String
    /// "<gig title> · $<price>" (price omitted when the gig has none).
    public let title: String
    /// Secondary meta line, e.g. "Yard · Open".
    public let meta: String?

    public init(gigId: String, title: String, meta: String?) {
        self.gigId = gigId
        self.title = title
        self.meta = meta
    }
}

/// Sender side of a single message — speaker on the left ("in") or the
/// signed-in user on the right ("out").
public enum ChatMessageSide: String, Sendable, Hashable {
    case incoming, outgoing
}

/// Delivery state shown next to outgoing messages.
public enum ChatDeliveryState: Sendable, Hashable {
    case sending
    case failed
    /// The server refused the send (403); resending cannot succeed.
    case refused
    /// Persisted by the server; recipient delivery is not implied.
    case sent
    case delivered
    case read
}

/// Fan-side membership state for persona DMs.
public struct ChatFanEntitlement: Sendable, Hashable {
    public let currentTier: String
    public let renewsOn: String
    public let messagesLeft: Int
    public let messageLimit: Int
    public let resetCopy: String
    public let requiredReplyTier: String?

    public var canReply: Bool {
        requiredReplyTier == nil && messagesLeft > 0
    }

    public init(
        currentTier: String,
        renewsOn: String,
        messagesLeft: Int,
        messageLimit: Int,
        resetCopy: String,
        requiredReplyTier: String? = nil
    ) {
        self.currentTier = currentTier
        self.renewsOn = renewsOn
        self.messagesLeft = messagesLeft
        self.messageLimit = messageLimit
        self.resetCopy = resetCopy
        self.requiredReplyTier = requiredReplyTier
    }
}

public enum ChatQueuedAttachmentKind: Sendable, Hashable {
    case image
    case document
}

public struct ChatQueuedAttachment: Identifiable, Sendable, Hashable {
    public let id: String
    public let kind: ChatQueuedAttachmentKind
    public let filename: String
    public let mimeType: String
    public let data: Data?
    public let liveVideo: Data?
    /// A video's still, for the others to see before it plays.
    public let poster: Data?

    public init(
        id: String,
        kind: ChatQueuedAttachmentKind,
        filename: String,
        mimeType: String = "application/octet-stream",
        data: Data? = nil,
        liveVideo: Data? = nil,
        poster: Data? = nil
    ) {
        self.id = id
        self.kind = kind
        self.filename = filename
        self.mimeType = mimeType
        self.data = data
        self.liveVideo = liveVideo
        self.poster = poster
    }
}

/// Inline "this would cost about $X" estimate rendered inside an AI
/// reply bubble (`AIEstimateCard`).
public struct ChatEstimate: Sendable, Hashable {
    /// Headline figure, e.g. "$55–70".
    public let amount: String
    /// Supporting basis, e.g. "based on 8 nearby jobs".
    public let basis: String
    /// Confidence label, e.g. "Medium–High".
    public let confidence: String

    public init(amount: String, basis: String, confidence: String) {
        self.amount = amount
        self.basis = basis
        self.confidence = confidence
    }
}

public struct ChatAIDraftCard: Identifiable, Sendable, Hashable {
    public let id: String
    public let type: String
    public let title: String
    public let summary: String?
    public let priceLabel: String?
    public let valid: Bool
    /// What "Use draft" carries into the composer.
    public var prefill: ChatAIDraftPrefill?
    /// A pickup-days card's schedule and where its Save stands.
    public var pickup: ChatAIPickupSchedule?
    /// An action card: what one tap sends, and where it stands.
    public var action: ChatAIActionCard?
    /// A Moment, a letter or a Christmas card: what its button carries into the app's own composer.
    public var opens: AIComposerDraft?
    /// Lines under the summary: how long and for whom, the kind of letter, when the card arrives.
    public var details: [String] = []
    /// One idea nearby, or the question of where the person is (`finding_things`).
    public var idea: IdeaAnswerDTO?
}

/// The household's pickup days as the assistant read them. Save writes them
/// through `PUT /api/homes/:id/calendar/pickup-day`, as the Today editor does.
public struct ChatAIPickupSchedule: Sendable, Hashable {
    public let homeId: String
    /// MO TU WE TH FR SA SU
    public let garbageWeekday: String
    /// `not_set`, `weekly` or `biweekly`.
    public let recyclingFrequency: String
    public let recyclingNextDate: String?
    /// Nil until the person taps Save.
    public var save: ChatAIPickupSave?
}

public enum ChatAIPickupSave: Sendable, Hashable {
    case saving
    case saved
    case failed(String)
}

/// A draft's text for the composer it opens: a post's body (with its type
/// and headline), or a Support Train's story.
public struct ChatAIDraftPrefill: Sendable, Hashable {
    public let body: String
    /// The assistant's post type (`lost_found`, `event`, …), for posts.
    public let postType: String?
    /// A post's headline, when the draft has one.
    public let title: String?
    /// A post's event, deal, Lost & Found and Heads Up fields, when it has them.
    public var eventDate: String?
    public var eventEndDate: String?
    public var eventVenue: String?
    public var dealExpiresAt: String?
    public var lostFoundType: String?
    public var safetyAlertKind: String?

    public init(body: String, postType: String? = nil, title: String? = nil) {
        self.body = body
        self.postType = postType
        self.title = title
    }

    /// Everything the Pulse composer starts from.
    public var postDraft: PulseComposeDraft {
        PulseComposeDraft(
            postType: postType,
            title: title,
            body: body,
            eventDate: eventDate,
            eventEndDate: eventEndDate,
            eventVenue: eventVenue,
            dealExpiresAt: dealExpiresAt,
            lostFoundType: lostFoundType,
            safetyAlertKind: safetyAlertKind
        )
    }
}

/// A link button under an assistant reply: a screen in the app, opened
/// through the deep-link router.
public struct ChatAILink: Identifiable, Sendable, Hashable {
    public let label: String
    public let url: String

    public var id: String {
        "\(label)|\(url)"
    }

    /// The link the server puts under a reply that couldn't look into Mail or
    /// the Wallet before the identity check ("Verify it's me"). It opens no
    /// screen: the thread runs the check and asks the question again.
    public static let verifyIdentityURL = "pantopus://assistant/verify"

    public var asksIdentity: Bool {
        url == Self.verifyIdentityURL
    }

    public init(label: String, url: String) {
        self.label = label
        self.url = url
    }
}

/// An action card in the thread, and where its taps stand.
public struct ChatAIActionCard: Sendable, Hashable {
    public let envelope: AIActionCardDTO
    /// Actions that went through, by `AIActionDoneStore.key`, with what the card shows for them.
    public var done: [String: ChatAIActionDone] = [:]
    /// The action whose request is in flight, by the same key.
    public var running: String?
    /// The last failure: "" for the card's own actions, else the row's id.
    public var failures: [String: String] = [:]
    /// The server says it expired with nothing done (phase 3 contract §4.3), whatever this
    /// phone's clock says.
    public var expiredOnServer = false
    /// The deal behind it was used, is over, or changed since it was read (`410`, `409 TERMS_CHANGED`, `404`).
    public var needsNewReading = false

    public init(envelope: AIActionCardDTO) {
        self.envelope = envelope
    }
}

/// How a finished action reads on its card, kept on the device.
public struct ChatAIActionDone: Codable, Sendable, Hashable {
    /// "Plan posted".
    public let label: String
    /// An app link with the reply's values filled in, for the Open button.
    public let link: String?
    /// "The repeat wasn't set."
    public let note: String?
}

public struct ChatReplyPreview: Codable, Sendable, Hashable {
    public let messageId: String
    public let senderName: String
    public let text: String
    public var roomId: String?
}

public struct ChatBubbleReaction: Identifiable, Sendable, Hashable {
    public let id: String
    public let reaction: String
    public let count: Int
    public let reactedByMe: Bool
}

public struct ChatConversationTopic: Identifiable, Sendable, Hashable, Codable {
    public let id: String
    public let topicType: String
    public let title: String
    /// Backend topic status (`active`, …). Rendered in the
    /// conversation-details drawer when present.
    public let status: String?

    public init(id: String, topicType: String, title: String, status: String? = nil) {
        self.id = id
        self.topicType = topicType
        self.title = title
        self.status = status
    }
}

public struct ChatLocationCard: Sendable, Hashable {
    public let latitude: Double
    public let longitude: Double
    public let address: String

    public init(latitude: Double, longitude: Double, address: String) {
        self.latitude = latitude
        self.longitude = longitude
        self.address = address
    }
}

public struct ChatGigOfferCard: Sendable, Hashable {
    public let gigId: String
    public let title: String
    public let category: String?
    public let priceLabel: String?
    public let status: String?

    public init(
        gigId: String,
        title: String,
        category: String? = nil,
        priceLabel: String? = nil,
        status: String? = nil
    ) {
        self.gigId = gigId
        self.title = title
        self.category = category
        self.priceLabel = priceLabel
        self.status = status
    }
}

public struct ChatListingOfferCard: Sendable, Hashable {
    public let listingId: String
    public let title: String
    public let category: String?
    public let priceLabel: String
    public let condition: String?
    public let imageURL: URL?

    public init(
        listingId: String,
        title: String,
        category: String? = nil,
        priceLabel: String,
        condition: String? = nil,
        imageURL: URL? = nil
    ) {
        self.listingId = listingId
        self.title = title
        self.category = category
        self.priceLabel = priceLabel
        self.condition = condition
        self.imageURL = imageURL
    }
}

/// A file sent to the assistant: its name and size for the bubble's chip.
/// The file itself isn't kept; the server deletes it once it has read it.
public struct ChatSentFile: Sendable, Hashable {
    public let name: String
    public let sizeLabel: String?

    public init(name: String, sizeLabel: String?) {
        self.name = name
        self.sizeLabel = sizeLabel
    }
}

/// Per-bubble render model.
/// A message about something in Pantopus: what it points to, the card it carried, and its words for when there is none.
public struct ChatItemBubble: Sendable, Hashable {
    public let messageId: String
    public let ref: ChatItemRef?
    public let card: ChatItemCardDTO?
    public let words: String
}

public struct ChatBubbleContent: Identifiable, Sendable, Hashable {
    public enum Body: Sendable, Hashable {
        case text(String)
        /// Text with photos and, for a message sent to the assistant, the
        /// PDFs it carried (`files`, shown as file chips).
        case textWithImages(text: String, imageURLs: [URL], files: [ChatSentFile] = [])
        /// One or more photos. `caption` is the text sent with them;
        /// `moreURLs` are the message's further photos after `url`.
        case image(url: URL?, caption: String? = nil, moreURLs: [URL] = [])
        /// A file (document, video, …). `fileURL` is its stored
        /// `/api/chat/files/:id` path, fetched on tap to open it.
        case attachment(
            filename: String,
            sizeLabel: String?,
            fileURL: String? = nil,
            mimeType: String? = nil,
            caption: String? = nil
        )
        case locationCard(ChatLocationCard)
        case gigOfferCard(ChatGigOfferCard)
        case listingOfferCard(ChatListingOfferCard)
        /// Anything else in Pantopus someone sent or asked for.
        case item(ChatItemBubble)
        case systemLink(label: String, sub: String, accent: SystemLinkAccent)
        /// Structured AI reply: prose plus an optional inline estimate
        /// card. Renders wider than a plain bubble with a "Pantopus AI"
        /// tag (`.aiAssistant` mode only).
        case aiReply(text: String, estimate: ChatEstimate?, drafts: [ChatAIDraftCard] = [])
    }

    public enum SystemLinkAccent: String, Sendable, Hashable {
        case primary, success, warning, error
    }

    public let id: String
    public let side: ChatMessageSide
    public let body: Body
    public let attachments: [ChatAttachmentDTO]
    public let replyPreview: ChatReplyPreview?
    public let reactions: [ChatBubbleReaction]
    /// Whether this bubble carries the 4pt tail (last in a same-sender
    /// run). The VM groups consecutive same-sender bubbles and sets
    /// `tail = true` only on the last.
    public let hasTail: Bool
    /// True when the previous timeline row is a bubble from the same
    /// sender on the same day. Continuation rows use tighter top spacing
    /// and hide repeated avatar chrome.
    public let isContinuation: Bool
    /// Stamp shown under the LAST bubble of a same-sender group. `nil`
    /// for bubbles in the middle of a group.
    public let stamp: String?
    public let deliveryState: ChatDeliveryState?
    /// Required tier for messages the fan cannot read yet.
    public let lockedTier: String?
    /// Paid support tier attached to outgoing fan replies.
    public let sentSupportTier: String?
    /// Who sent an incoming message in a room with several people (a
    /// group's, a Support Train's); never the room's title. `nil` in a
    /// one-to-one thread.
    public let senderName: String?
    /// The person who sent an incoming message in such a room, whose
    /// profile the sender's name and photo open; `nil` otherwise.
    public let senderUserId: String?
    /// The photo of whoever sent an incoming message, in any thread; `nil`
    /// for outgoing messages and senders without one (their initials show).
    public let senderAvatarURL: URL?
    /// Link buttons under an assistant reply (`.aiReply` only).
    public let aiLinks: [ChatAILink]
    /// A reply to a Moment: the quote above the text.
    public let momentQuote: ChatMomentQuote?
    /// The card of a Pantopus link in the message's words, under them.
    public let linkedItem: ChatItemBubble?

    public init(
        id: String,
        side: ChatMessageSide,
        body: Body,
        replyPreview: ChatReplyPreview? = nil,
        reactions: [ChatBubbleReaction] = [],
        hasTail: Bool,
        isContinuation: Bool = false,
        stamp: String?,
        deliveryState: ChatDeliveryState? = nil,
        lockedTier: String? = nil,
        sentSupportTier: String? = nil,
        senderName: String? = nil,
        senderUserId: String? = nil,
        senderAvatarURL: URL? = nil,
        aiLinks: [ChatAILink] = [],
        attachments: [ChatAttachmentDTO] = [],
        momentQuote: ChatMomentQuote? = nil,
        linkedItem: ChatItemBubble? = nil
    ) {
        self.id = id
        self.side = side
        self.body = body
        self.replyPreview = replyPreview
        self.reactions = reactions
        self.hasTail = hasTail
        self.isContinuation = isContinuation
        self.stamp = stamp
        self.deliveryState = deliveryState
        self.lockedTier = lockedTier
        self.sentSupportTier = sentSupportTier
        self.senderName = senderName
        self.senderUserId = senderUserId
        self.senderAvatarURL = senderAvatarURL
        self.aiLinks = aiLinks
        self.attachments = attachments
        self.momentQuote = momentQuote
        self.linkedItem = linkedItem
    }
}

/// Day-divider element ("TODAY", "YESTERDAY", "APR 12").
public struct ChatDayDivider: Identifiable, Sendable, Hashable {
    public let id: String
    public let label: String
}

/// Topic-divider element inserted in the "All" person-thread view
/// between consecutive messages filed under different topics. `id` is
/// the message id that starts the new topic segment (stable across
/// rebuilds); `label` is the topic title, or "General" for untopiced
/// runs.
public struct ChatTopicDivider: Identifiable, Sendable, Hashable {
    public let id: String
    public let label: String

    public init(id: String, label: String) {
        self.id = id
        self.label = label
    }
}

/// Inline creator-side reference to a broadcast that prompted the DM.
public struct ChatBroadcastReference: Identifiable, Sendable, Hashable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let metric: String

    public init(id: String, title: String, subtitle: String, metric: String) {
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.metric = metric
    }
}

/// Heterogeneous timeline row.
public enum ChatTimelineRow: Identifiable, Sendable, Hashable {
    case dayDivider(ChatDayDivider)
    case topicDivider(ChatTopicDivider)
    case broadcastReference(ChatBroadcastReference)
    case bubble(ChatBubbleContent)
    /// A line the server writes into the room (`message_type: "system"`),
    /// such as a plan's "Alex is on the way": centered, no sender.
    case systemLine(ChatDayDivider)
    /// An invoice or a person's request, as its live card (money loop).
    case moneyCard(ChatMoneyCardRow)
    /// A business's quote, as its live card (business Wave C).
    case quoteCard(ChatQuoteCardRow)
    /// A voice call, written by the server and changed in place as it goes.
    case voiceCall(ChatCallRow)

    public var id: String {
        switch self {
        case let .dayDivider(divider): "divider_\(divider.id)"
        case let .topicDivider(divider): "topic_\(divider.id)"
        case let .broadcastReference(reference): "broadcast_\(reference.id)"
        case let .bubble(bubble): "bubble_\(bubble.id)"
        case let .systemLine(line): "system_\(line.id)"
        case let .moneyCard(card): "money_\(card.id)"
        case let .quoteCard(card): "quote_\(card.id)"
        case let .voiceCall(call): "call_\(call.id)"
        }
    }
}

/// An invoice's or a person's request's card in the thread: on the side of
/// whoever it came from, drawn from the server's card for this viewer.
public struct ChatMoneyCardRow: Sendable, Hashable, Identifiable {
    /// The message's id.
    public let id: String
    public let side: ChatMessageSide
    public let card: MoneyCardDTO
    public let stamp: String?
    /// Decline, Cancel or Refund is going through.
    public let isBusy: Bool
}

/// A voice call's line, on the side of the one who called.
public struct ChatCallRow: Sendable, Hashable, Identifiable {
    /// The message's id, and the call's.
    public let id: String
    public let side: ChatMessageSide
    let line: ChatCallLine
    public let stamp: String?
}

/// What a card's second button asks the server for.
public enum ChatMoneyCardAction: Sendable, Hashable {
    case decline
    case cancel
    case refund
}

/// Suggested-prompt chip for the AI welcome card.
public struct ChatPromptChip: Identifiable, Sendable, Hashable {
    public let id: String
    public let label: String
    public let icon: PantopusIcon
    /// The words the composer takes for the person to finish; the label itself when there are none.
    public let opening: String?

    public init(id: String, label: String, icon: PantopusIcon, opening: String? = nil) {
        self.id = id
        self.label = label
        self.icon = icon
        self.opening = opening
    }
}

/// Top-level render state for the conversation screen.
public enum ChatConversationState: Sendable {
    /// Initial fetch in flight.
    case loading
    /// No messages yet — shows the empty state (quick-start chips +
    /// encryption pill).
    case empty
    /// Populated thread.
    case loaded(rows: [ChatTimelineRow])
    case error(message: String)
}
