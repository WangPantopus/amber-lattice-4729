//
//  ChatBubbleRow+Kinds.swift
//  Pantopus
//
//  What a bubble can hold, one line per kind. A new kind: its case in
//  `ChatBubbleContent.Body`, its reading in `ChatMessageKinds`, a view of its own
//  and its line here.
//

import SwiftUI

extension ChatBubbleRow {
    @ViewBuilder var bubbleBody: some View {
        let media = ChatMedia(content)
        if !isLockedIncoming, !media.items.isEmpty || !media.files.isEmpty { mediaMessage(media) } else { legacyBubbleBody }
    }

    /// With its card under them, the words don't need the address of the same thing.
    private func wordsAroundCard(_ text: String) -> String {
        guard let item = content.linkedItem, ChatItemStore.shared.card(for: item) != nil,
              let link = ChatLinkDetection.linkMatches(in: text).first else { return text }
        let rest = text.replacingCharacters(in: link.range, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        return rest.isEmpty ? text : rest
    }

    var attachmentCaption: String? {
        switch content.body {
        case let .image(_, caption, _), let .attachment(_, _, _, _, caption): caption
        default: nil
        }
    }

    @ViewBuilder var legacyBubbleBody: some View {
        switch content.body {
        case let .text(text):
            if Self.isEmojiOnly(text) {
                emojiBody(text)
            } else {
                bubbleContainer { textBody(wordsAroundCard(text)) }
            }
        case let .textWithImages(text, imageURLs, files):
            bubbleContainer { textWithImagesBody(text: text, imageURLs: imageURLs, files: files) }
        case .image:
            photoBubble()
        case let .attachment(filename, sizeLabel, fileURL, mimeType, caption):
            bubbleContainer {
                attachmentBody(
                    filename: filename,
                    sizeLabel: sizeLabel,
                    caption: caption,
                    onOpen: attachmentOpenAction(fileURL: fileURL, filename: filename, mimeType: mimeType)
                )
            }
        case let .systemLink(label, sub, accent):
            systemLinkPill(label: label, sub: sub, accent: accent)
        case let .locationCard(card):
            ChatLocationCardView(card: card, isOutgoing: content.side == .outgoing) { onOpenLocation(card) }
        case let .gigOfferCard(card):
            ChatGigOfferCardView(
                card: card,
                isOutgoing: content.side == .outgoing
            ) { if !card.gigId.isEmpty { onOpenGig(card.gigId) } }
        case let .listingOfferCard(card):
            ChatListingOfferCardView(
                card: card,
                isOutgoing: content.side == .outgoing
            ) { if !card.listingId.isEmpty { onOpenListing(card.listingId) } }
        case let .item(item):
            ChatItemMessageView(item: item, side: content.side)
        case let .aiReply(text, estimate, drafts):
            aiReplyBubble(text: text, estimate: estimate, drafts: drafts)
        }
    }
}
