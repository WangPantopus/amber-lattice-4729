//
//  ChatBubbleRow.swift
//  Pantopus
//
//  One person's message: who sent it, its bubble, reactions, status and menu. What
//  the bubble holds is drawn by `ChatBubbleRow+Kinds.swift`.
//

import SwiftUI
import UIKit

struct ChatBubbleRow: View {
    // A15 `.bubble { max-width: 78% }` (fractional, not fixed) —
    // `rowWidth` is the available row width, measured once at the list
    // level and passed in. Until it resolves, fall back to a sensible
    // fixed cap. AI replies stretch to 82% per `.bubble.ai`.
    private static let fallbackBubbleMaxWidth: CGFloat = 260
    private static let bubbleHorizontalPadding: CGFloat = 12
    /// In a wide window a bubble stops here, and an answer of Pantopus AI at the reading width: lines stay easy to
    /// read. No phone is wide enough to reach either.
    private static let widestBubble: CGFloat = 560
    private static let widestAIReply: CGFloat = 672
    var bubbleMaxWidth: CGFloat {
        guard rowWidth > 0 else { return Self.fallbackBubbleMaxWidth }
        return isAIReplyBody ? min(rowWidth * 0.82, Self.widestAIReply) : min(rowWidth * 0.78, Self.widestBubble)
    }

    var bubbleTextMaxWidth: CGFloat {
        bubbleMaxWidth - (Self.bubbleHorizontalPadding * 2)
    }

    private var isAIReplyBody: Bool {
        if case .aiReply = content.body { return true }
        return false
    }

    let content: ChatBubbleContent
    let rowWidth: CGFloat
    let incomingInitials: String?
    /// What the assistant is doing while a reply is pending ("Drafting your post…").
    var aiStatus: String?
    /// Opens the profile of the person who sent a room's message, from their name and photo.
    var onOpenSender: (@MainActor () -> Void)?
    /// "Verify it's me" under an assistant reply: the identity check, then the question again.
    var onVerifyIdentity: (@MainActor () -> Void)?
    let canManage: Bool
    let canDiscard: Bool
    let onLockedAction: @MainActor () -> Void
    let onReply: @MainActor () -> Void
    let onEdit: @MainActor () -> Void
    let onDelete: @MainActor () -> Void
    /// Enters bulk-selection mode seeded with this message (own
    /// persisted messages only).
    let onBeginSelect: @MainActor () -> Void
    let onReact: @MainActor (String) -> Void
    let onUseAIDraft: @MainActor (ChatAIDraftCard) -> Void
    let onOpenGig: @MainActor (String) -> Void
    let onOpenListing: @MainActor (String) -> Void
    let onOpenLocation: @MainActor (ChatLocationCard) -> Void
    /// Opens a message's photos and videos full screen, at an index.
    let onOpenMedia: @MainActor ([PostMediaItem], Int) -> Void
    /// Downloads and previews a file: its stored URL, filename and MIME
    /// type.
    let onOpenAttachment: @MainActor (String?, String, String?) -> Void
    let onRetry: @MainActor () -> Void

    var body: some View {
        // A15 `.msg-row { align-items: flex-end }` — mini avatar and
        // bubble align at the bottom edge.
        HStack(alignment: .bottom, spacing: Spacing.s2) {
            if content.side == .outgoing {
                Spacer(minLength: 44)
                bubbleStack
            } else {
                if let initials = senderInitials ?? incomingInitials, showsIncomingAvatarSlot {
                    // A tap, not a button: the row stays one VoiceOver element, with the profile as a named action.
                    if let onOpenSender, !content.isContinuation {
                        ChatMiniAvatar(initials: initials, imageURL: content.senderAvatarURL)
                            .pointerLift(cornerRadius: Radii.pill)
                            .hitArea(horizontal: 4, vertical: 11)
                            .onTapGesture(perform: onOpenSender)
                            .accessibilityIdentifier("chatSenderAvatar_\(content.id)")
                            .momentsRing(of: content.senderUserId, lineWidth: 1.5, gap: 1.5, spoken: false)
                    } else {
                        ChatMiniAvatar(initials: initials, hidden: content.isContinuation, imageURL: content.senderAvatarURL)
                    }
                }
                bubbleStack
                Spacer(minLength: 44)
            }
        }
        .frame(maxWidth: .infinity, alignment: alignmentToFrameAlignment)
        // A15 group rhythm — 2pt above a continuation bubble, 4pt above
        // a new same/other-sender group (`.scroll gap: 4` + `.same -2`).
        .padding(.top, isItemBody ? 8 : content.isContinuation ? 2 : 4)
        .contextMenu {
            Button { onReply() } label: {
                Text("Reply")
            }
            if let copyText {
                Button { UIPasteboard.general.string = copyText } label: {
                    Text("Copy")
                }
            }
            ForEach(["👍", "❤️", "😂", "🔥"], id: \.self) { reaction in
                Button { onReact(reaction) } label: {
                    Text(reaction)
                }
            }
            // `client_` rows aren't persisted yet; `ai_`-prefixed rows
            // (AI-thread local messages) are never persisted server-side,
            // so Edit/Delete would PUT/DELETE an id that can't exist.
            if canManage && !content.id.hasPrefix("client_") && !content.id.hasPrefix("ai_") {
                Button { onBeginSelect() } label: {
                    Text("Select")
                }
                if !isItemBody {
                    Button { onEdit() } label: {
                        Text("Edit")
                    }
                }
                Button(role: .destructive) { onDelete() } label: {
                    Text("Delete")
                }
            }
            if canDiscard {
                Button(role: .destructive) { onDelete() } label: { Text("Discard") }
            }
        }
        // A reply with action cards or link buttons keeps each button its own element.
        .accessibilityElement(children: hasSeveralControls ? .contain : .combine)
        .accessibilityActions {
            if let onOpenSender {
                Button(openSenderLabel, action: onOpenSender)
            }
        }
    }

    private var isItemBody: Bool {
        if case .item = content.body { return true }
        return false
    }

    /// Cards, photos and files keep each thing to press its own element; plain words read as one with their time.
    private var hasSeveralControls: Bool {
        hasAIControls || isItemBody || content.linkedItem != nil || !content.attachments.isEmpty
    }

    private var hasAIControls: Bool {
        guard case let .aiReply(_, _, drafts) = content.body else { return false }
        return !content.aiLinks.isEmpty || drafts.contains { $0.action != nil || $0.idea != nil }
    }

    /// Plain text carried by the bubble — the context menu's Copy
    /// payload. `nil` for media-only bodies (photo / location / offer
    /// cards), which hides the Copy item.
    private var copyText: String? {
        switch content.body {
        case let .text(text):
            text.isEmpty ? nil : text
        case let .textWithImages(text, _, _):
            text.isEmpty ? nil : text
        case let .aiReply(text, _, _):
            text.isEmpty ? nil : text
        case let .image(_, caption, _):
            caption
        case let .attachment(_, _, _, _, caption):
            caption
        case .systemLink, .locationCard, .gigOfferCard, .listingOfferCard, .item:
            nil
        }
    }

    /// A room's incoming message carries its sender's initials, not the room's.
    private var senderInitials: String? {
        guard let name = content.senderName else { return nil }
        let letters = name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }
        return letters.isEmpty ? nil : letters.joined().uppercased()
    }

    private var openSenderLabel: String {
        "Open \(content.senderName ?? "the sender")'s profile"
    }

    private var bubbleStack: some View {
        VStack(alignment: alignment, spacing: Spacing.s0) {
            if content.side == .incoming, !content.isContinuation, let name = content.senderName {
                let label = Text(name)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                if let onOpenSender {
                    label
                        .pointerHighlightsWords()
                        .hitArea(vertical: 8)
                        .onTapGesture(perform: onOpenSender)
                        .padding(.bottom, 2)
                        .accessibilityIdentifier("chatSenderName_\(content.id)")
                } else {
                    label.padding(.bottom, 2)
                }
            }
            if let quote = content.momentQuote {
                ChatMomentQuoteView(quote: quote, side: content.side)
                    .padding(.bottom, Spacing.s1)
            }
            bubbleBody
                // A15 `.reaction` — pills float over the bubble's bottom
                // edge: leading corner for outgoing, trailing for
                // incoming, hanging 10pt below.
                .overlay(alignment: content.side == .outgoing ? .bottomLeading : .bottomTrailing) {
                    if !content.reactions.isEmpty {
                        reactionRow(content.reactions)
                            .offset(x: content.side == .outgoing ? 8 : -8, y: 10)
                    }
                }
                .padding(.bottom, content.reactions.isEmpty ? 0 : 10)
            // A15.2 `.link-bubble` — preview card for the first http(s)
            // URL in a plain text body, below the bubble in the same
            // column. Rendered only once metadata resolved (no
            // skeleton; nothing on failure — the inline link stays
            // tappable either way).
            if let item = content.linkedItem, !isItemBody {
                ChatItemMessageView(item: item, side: content.side).padding(.top, Spacing.s1)
            } else if let url = linkPreviewURL, let metadata = LinkPreviewStore.shared.metadata(for: url) {
                ChatLinkPreviewCard(metadata: metadata)
                    .padding(.top, Spacing.s1)
            }
            if let tier = content.sentSupportTier, content.side == .outgoing {
                paidSupportFooter(tier: tier)
            }
            if let stamp = content.stamp {
                stampView(stamp)
            }
        }
        // Cap the column at the bubble max width instead of fixing it to
        // its ideal width — `fixedSize(horizontal: true)` forced every
        // Text onto one line, truncating long messages with "…" instead
        // of wrapping them.
        .frame(maxWidth: bubbleMaxWidth, alignment: alignmentToFrameAlignment)
        .task(id: linkPreviewURL?.absoluteString) {
            if let url = linkPreviewURL {
                await LinkPreviewStore.shared.fetchIfNeeded(url)
            }
        }
    }

    /// First http(s) URL in a plain `.text` / `.textWithImages` body —
    /// detection lives in the view layer (A15.2), never the projection.
    /// AI replies and rich cards are excluded by the switch.
    private var linkPreviewURL: URL? {
        // A link to something in Pantopus has its own card.
        guard content.linkedItem == nil else { return nil }
        return switch content.body {
        case let .text(text):
            ChatLinkDetection.firstURL(in: text)
        case let .textWithImages(text, _, _):
            ChatLinkDetection.firstURL(in: text)
        default:
            nil
        }
    }

    func bubbleContainer(@ViewBuilder _ inner: () -> some View) -> some View {
        let isOut = content.side == .outgoing
        // A15 `.bubble` — padding 8/12/9, radius 18 with 6pt sender
        // corners, and the shared `--shadow-sm` lift.
        return inner()
            .padding(.horizontal, Self.bubbleHorizontalPadding)
            .padding(.top, 8)
            .padding(.bottom, 9)
            .foregroundStyle(isOut ? Theme.Color.appTextInverse : Theme.Color.appText)
            .background(
                isOut ? Theme.Color.primary600 : Theme.Color.appSurface,
                in: bubbleShape
            )
            // Incoming bubbles are white with a 1px hairline border;
            // outgoing are solid blue with no border.
            .overlay {
                if !isOut {
                    bubbleShape.stroke(Theme.Color.appBorder, lineWidth: 1)
                }
            }
            .overlay(alignment: .bottom) {
                if let tier = content.lockedTier, content.side == .incoming {
                    lockedPaywallOverlay(tier: tier)
                }
            }
            .clipShape(bubbleShape)
            .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
    }

    // MARK: - AI reply

    var alignment: HorizontalAlignment {
        content.side == .outgoing ? .trailing : .leading
    }

    private var alignmentToFrameAlignment: Alignment {
        content.side == .outgoing ? .trailing : .leading
    }

    var bubbleShape: some Shape {
        // A15 `.bubble` — radius 18 with a 6pt tail on the sender's
        // bottom corner of the last message in a run, plus a 6pt top
        // corner on the sender's side for continuation bubbles
        // (`.bubble.in.cont` / `.bubble.out.cont`).
        UnevenRoundedRectangle(
            topLeadingRadius: content.side == .incoming && content.isContinuation ? 6 : 18,
            bottomLeadingRadius: content.side == .incoming && content.hasTail ? 6 : 18,
            bottomTrailingRadius: content.side == .outgoing && content.hasTail ? 6 : 18,
            topTrailingRadius: content.side == .outgoing && content.isContinuation ? 6 : 18
        )
    }

    private var showsIncomingAvatarSlot: Bool {
        guard content.side == .incoming else { return false }
        switch content.body {
        case .systemLink, .locationCard, .gigOfferCard, .listingOfferCard:
            return false
        default:
            return true
        }
    }
}

extension ChatBubbleRow: Equatable {
    /// A bubble re-renders only when what it shows changes. Its action
    /// closures are rebuilt on every pass and act on this message, which
    /// `content` already identifies, so they are left out of the comparison.
    /// Without this, every update to the thread re-rendered every bubble.
    nonisolated static func == (lhs: ChatBubbleRow, rhs: ChatBubbleRow) -> Bool {
        lhs.content == rhs.content && lhs.rowWidth == rhs.rowWidth && lhs.incomingInitials == rhs.incomingInitials
            && lhs.aiStatus == rhs.aiStatus && lhs.canManage == rhs.canManage && lhs.canDiscard == rhs.canDiscard
    }
}
