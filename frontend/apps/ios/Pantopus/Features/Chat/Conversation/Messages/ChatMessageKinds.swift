//
//  ChatMessageKinds.swift
//  Pantopus
//
//  What each kind of message holds, one entry per `message_type`. To add a kind that sits in a bubble: its case in
//  `ChatBubbleContent.Body`, its entry here, a view of its own, and its line in `ChatBubbleRow+Kinds.swift`. One that is
//  a row of its own (a card the server writes) has its case in `ChatTimelineRow` and its line in
//  `ChatConversationView+Rows.swift`.
//

import Foundation

@MainActor
enum ChatMessageKinds {
    typealias Body = ChatBubbleContent.Body

    private static let kinds: [String: @MainActor (ChatMessageDTO) -> Body] = [
        "ai_reply": { .aiReply(text: $0.messageText ?? "", estimate: nil, drafts: []) },
        "image": { .image(url: ChatMediaURL.resolve(raw: $0.metadata?.dictValue?["image_url"]?.stringValue)) },
        "file": namedFile,
        "audio": namedFile,
        "gig_offer": { .gigOfferCard(ChatGigOfferCard(message: $0)) },
        "listing_offer": { .listingOfferCard(ChatListingOfferCard(message: $0)) },
        "location": { .locationCard(ChatLocationCard(message: $0)) }
    ]

    /// What the bubble of `message` holds. Attachments come first, whatever the message's type; a type this version
    /// doesn't know shows its words.
    static func body(for message: ChatMessageDTO) -> Body {
        if let item = item(in: message) { return .item(item) }
        let pictures = message.metadata?.dictValue?["image_urls"]?.arrayValue?
            .compactMap { ChatMediaURL.resolve(raw: $0.stringValue) } ?? []
        if !pictures.isEmpty { return .textWithImages(text: message.messageText ?? "", imageURLs: pictures) }
        if let files = files(in: message) { return files }
        return kinds[message.messageType]?(message) ?? .text(message.messageText ?? "")
    }

    /// A thing someone sent (`metadata.item`) or asked for (`metadata.ask`), or a message that is only a Pantopus link.
    private static func item(in message: ChatMessageDTO) -> ChatItemBubble? {
        let meta = message.metadata?.dictValue
        let sent = meta?["item"]?.dictValue
        let ref = sent.flatMap { item in
            item["kind"]?.stringValue.flatMap { kind in item["id"]?.stringValue.map { ChatItemRef(kind: kind, id: $0) } }
        }
        guard ref != nil || meta?["ask"]?.dictValue != nil || (linkedItem(in: message) != nil && isOnlyALink(message)) else { return nil }
        return ChatItemBubble(messageId: message.id, ref: ref, card: message.item, words: message.messageText ?? "")
    }

    /// A card stands on its own, with its own time.
    static func isItem(_ message: ChatMessageDTO) -> Bool {
        item(in: message) != nil
    }

    private static func isOnlyALink(_ message: ChatMessageDTO) -> Bool {
        (message.messageText ?? "").trimmingCharacters(in: .whitespacesAndNewlines).range(
            of: #"^https?://\S+$"#,
            options: .regularExpression
        ) != nil
    }

    /// The card of a Pantopus link among a message's words, drawn under them.
    static func linkedItem(in message: ChatMessageDTO) -> ChatItemBubble? {
        let meta = message.metadata?.dictValue
        guard message.item != nil || message.hasItem, meta?["item"] == nil, meta?["ask"] == nil else { return nil }
        return ChatItemBubble(messageId: message.id, ref: nil, card: message.item, words: message.messageText ?? "")
    }

    private static func namedFile(_ message: ChatMessageDTO) -> Body {
        .attachment(filename: message.metadata?.dictValue?["filename"]?.stringValue ?? "Attachment", sizeLabel: nil)
    }

    /// Photos and files keep the text sent with them as a caption, and
    /// every photo in the message shows, not just the first attachment.
    private static func files(in message: ChatMessageDTO) -> ChatBubbleContent.Body? {
        guard let file = message.attachments.first else { return nil }
        let text = (message.messageText ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let caption = text.isEmpty || isAttachmentPlaceholder(text) ? nil : text
        let photoURLs = message.attachments
            .filter { ($0.mimeType ?? "").hasPrefix("image/") }
            .compactMap { ChatMediaURL.resolve(raw: $0.fileURL) }
        if let first = photoURLs.first {
            return .image(url: first, caption: caption, moreURLs: Array(photoURLs.dropFirst()))
        }
        return .attachment(
            filename: file.originalFilename ?? "Attachment",
            sizeLabel: sizeLabel(file.fileSize),
            fileURL: file.fileURL,
            mimeType: file.mimeType,
            caption: caption
        )
    }

    /// Text the server fills in for a message that is only attachments
    /// ("Photo", "Document"), or an older client's "[1 attachment]"; not
    /// a caption.
    private static func isAttachmentPlaceholder(_ text: String) -> Bool {
        ["photo", "video", "document", "media"].contains(text.lowercased())
            || text.range(of: #"^\[.+ attachments?\]$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func sizeLabel(_ bytes: Int?) -> String? {
        guard let bytes else { return nil }
        if bytes >= 1_000_000 {
            return String(format: "%.1f MB", Double(bytes) / 1_000_000)
        }
        if bytes >= 1000 {
            return "\(bytes / 1000) KB"
        }
        return "\(bytes) B"
    }
}

/// Reads a message's `metadata`, which older apps wrote with either key style.
struct ChatMessageMetadata {
    private let values: [String: JSONValue]?

    init(_ message: ChatMessageDTO) {
        values = message.metadata?.dictValue
    }

    func string(_ keys: String...) -> String? {
        guard let values else { return nil }
        for key in keys {
            if let value = values[key]?.stringValue, !value.isEmpty { return value }
        }
        return nil
    }

    func double(_ keys: String...) -> Double? {
        guard let values else { return nil }
        for key in keys {
            if let value = values[key]?.numberValue { return value }
            if let value = values[key]?.stringValue, let parsed = Double(value) { return parsed }
        }
        return nil
    }

    func bool(_ keys: String...) -> Bool? {
        guard let values else { return nil }
        for key in keys {
            if let value = values[key]?.boolValue { return value }
        }
        return nil
    }
}

extension ChatGigOfferCard {
    init(message: ChatMessageDTO) {
        let meta = ChatMessageMetadata(message)
        self.init(
            gigId: meta.string("gigId", "gig_id") ?? ChatEntityLink.id(in: message.messageText, collection: "gigs") ?? "",
            title: meta.string("title") ?? message.messageText ?? "Shared gig",
            category: meta.string("category"),
            priceLabel: meta.double("price").map { "$\(Int($0.rounded()))" },
            status: meta.string("status")
        )
    }
}

extension ChatListingOfferCard {
    init(message: ChatMessageDTO) {
        let meta = ChatMessageMetadata(message)
        let price = meta.double("price").map { "$\(Int($0.rounded()))" } ?? "Make Offer"
        self.init(
            listingId: meta.string("listingId", "listing_id") ?? ChatEntityLink.id(in: message.messageText, collection: "listings") ?? "",
            title: meta.string("title") ?? message.messageText ?? "Shared listing",
            category: meta.string("category"),
            priceLabel: meta.bool("isFree", "is_free") == true ? "FREE" : price,
            condition: meta.string("condition"),
            imageURL: meta.string("imageUrl", "image_url").flatMap(URL.init(string:))
        )
    }
}

extension ChatLocationCard {
    init(message: ChatMessageDTO) {
        let meta = ChatMessageMetadata(message)
        self.init(
            latitude: meta.double("latitude", "lat") ?? 0,
            longitude: meta.double("longitude", "lng", "lon") ?? 0,
            address: meta.string("address") ?? message.messageText ?? "Pinned location"
        )
    }
}

/// The id in an older share's link, for a message without it in `metadata`.
private enum ChatEntityLink {
    static func id(in text: String?, collection: String) -> String? {
        guard let text, !text.isEmpty else { return nil }
        let pattern = #"/\#(collection)/([A-Za-z0-9-]+)"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let match = regex.firstMatch(in: text, range: range),
              let idRange = Range(match.range(at: 1), in: text) else { return nil }
        return String(text[idRange])
    }
}
