//
//  ChatBubbleRow+Assistant.swift
//  Pantopus
//
//  Pantopus AI's answers: its words, links and draft cards.
//

import SwiftUI

extension ChatBubbleRow {
    /// A15.3 `.bubble.in.ai` — white bordered bubble at 82% max width
    /// with the "Pantopus AI" tag pill. While the reply is streaming and
    /// no text has arrived yet, renders the "Thinking…" row instead.
    func aiReplyBubble(text: String, estimate: ChatEstimate?, drafts: [ChatAIDraftCard]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            aiTag
            if text.isEmpty, estimate == nil, drafts.isEmpty {
                ChatAIThinkingRow(status: aiStatus)
            } else {
                Text(text)
                    .font(.system(size: 13.5))
                    .lineSpacing(4.5)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let estimate {
                AIEstimateCard(estimate: estimate)
            }
            ForEach(drafts) { draft in
                if let idea = draft.idea {
                    IdeaChatCard(answer: idea)
                } else if let action = draft.action {
                    AIActionCardView(cardId: draft.id, card: action)
                } else {
                    AIDraftCard(draft: draft, onUse: onUseAIDraft)
                }
            }
            if !content.aiLinks.isEmpty {
                AILinkButtons(links: content.aiLinks, onVerifyIdentity: onVerifyIdentity)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: bubbleMaxWidth, alignment: .leading)
        .background(Theme.Color.appSurface, in: aiBubbleShape)
        .overlay(aiBubbleShape.stroke(Theme.Color.appBorder, lineWidth: 1))
        .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
    }

    /// A15.3 `.ai-tag` — "Pantopus AI" pill: sparkles glyph + 9.5pt bold
    /// uppercase, primary600 on primary50.
    var aiTag: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.sparkles, size: 9, strokeWidth: 3, color: Theme.Color.primaryInk)
            Text("PANTOPUS AI")
                .font(.system(size: 9.5, weight: .bold))
                .tracking(0.5)
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 1)
        .background(Theme.Color.primary50)
        .clipShape(Capsule())
    }

    struct AIDraftCard: View {
        let draft: ChatAIDraftCard
        let onUse: @MainActor (ChatAIDraftCard) -> Void

        var body: some View {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(spacing: Spacing.s2) {
                    Icon(icon, size: 14, strokeWidth: 2.4, color: accent)
                        .frame(width: 26, height: 26)
                        .background(background)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    Text(label.uppercased())
                        .font(.system(size: 10, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(accent)
                    Spacer(minLength: Spacing.s0)
                    if draft.valid, !isClosed {
                        Text("Draft ready")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Theme.Color.success)
                    }
                }
                // A Christmas card shows its picture, with the words printed under it.
                if case let .christmasCard(card) = draft.opens {
                    HolidayCardFront(design: card.design, caption: card.caption, paper: nil, year: card.year, thumb: true)
                        .frame(width: 132)
                }
                Text(draft.title)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(titleLines)
                    .fixedSize(horizontal: false, vertical: draft.opens != nil || WideLayout.isBigScreen)
                if let summary = draft.summary, summary != draft.title {
                    // In the scrolling thread SwiftUI otherwise settles on one line.
                    Text(summary)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(summaryLines)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(draft.details, id: \.self) { line in
                    Text(line)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if case let .failed(message) = draft.pickup?.save {
                    Text(message)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("chatAIPickupError")
                }
                if let price = draft.priceLabel {
                    Text(price)
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(accent)
                }
                if isClosed {
                    Text("Christmas cards are done for this year.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("chatAIDraftClosed")
                } else if hasComposer {
                    Button { onUse(draft) } label: {
                        HStack(spacing: 5) {
                            Text(actionTitle)
                            Icon(.arrowRight, size: 11, strokeWidth: 2.5, color: accent)
                        }
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(accent)
                        .frame(minHeight: 34)
                    }
                    .buttonStyle(.plain)
                    .pointerHighlightsWords()
                    .disabled(draft.pickup?.save == .saving)
                    .accessibilityIdentifier("chatAIDraftUse_\(draft.type)")
                }
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(accent.opacity(0.22), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("chatAIDraft_\(draft.type)")
        }

        /// An old thread's Christmas card: sending is over for the year, so it opens nothing.
        private var isClosed: Bool {
            if case .christmasCard = draft.opens { HolidayCardDoors.shared.christmasOver } else { false }
        }

        /// Launch cuts #4 (Open gigs) / #3 (Marketplace), and Moments off for the person: a task, a listing or a Moment
        /// stays readable but can't open the hidden composers.
        private var hasComposer: Bool {
            switch draft.type {
            case "mail_summary": false
            case "gig": LaunchFeatures.openGigs
            case "listing": LaunchFeatures.marketplace
            case "moment": MomentsFlags.shared.moments
            default: true
            }
        }

        /// A Moment's words are the card itself (up to 200 characters): all of them show. So do every draft's on a big
        /// screen, which has the room: they are what the person is about to use.
        private var titleLines: Int? {
            if case .moment = draft.opens { nil } else { WideLayout.isBigScreen ? nil : 2 }
        }

        /// A card's note (up to 300 characters) shows whole; a letter shows how it starts.
        private var summaryLines: Int? {
            switch draft.opens {
            case .christmasCard: nil
            case .letter: 6
            default: draft.pickup == nil && !WideLayout.isBigScreen ? 3 : nil
            }
        }

        private var label: String {
            switch draft.type {
            case "gig": "Task Draft"
            case "listing": "Listing Draft"
            case "post": "Post Draft"
            case "support_train": "Support Train"
            case "pickup_schedule": "Pickup days"
            case "mail_summary": "Mail Summary"
            case "moment": "Moment"
            case "letter": "Letter"
            case "christmas_card": "Christmas card"
            default: "Draft"
            }
        }

        private var actionTitle: String {
            switch draft.type {
            case "gig": "Use in task composer"
            case "listing": "Use in listing composer"
            case "post": "Use in Pulse composer"
            case "support_train": "Set up the Support Train"
            case "moment": "Open in Moments"
            case "letter": "Open in Mail"
            case "christmas_card": "Open the card"
            case "pickup_schedule":
                switch draft.pickup?.save {
                case .saving: "Saving…"
                case .saved: "Saved. See them on Today"
                case .failed: "Try again"
                case nil: "Save to my home"
                }
            default: "Use draft"
            }
        }

        private var icon: PantopusIcon {
            switch draft.type {
            case "gig": .hammer
            case "listing": .tag
            case "post": .pencil
            case "support_train": .utensils
            case "pickup_schedule": .calendar
            case "mail_summary": .mailbox
            case "moment": .camera
            case "letter": .mail
            case "christmas_card": .gift
            default: .sparkles
            }
        }

        private var accent: Color {
            switch draft.type {
            case "listing", "pickup_schedule": Theme.Color.success
            case "mail_summary": Theme.Color.warning
            default: Theme.Color.magic
            }
        }

        private var background: Color {
            switch draft.type {
            case "listing", "pickup_schedule": Theme.Color.successBg
            case "mail_summary": Theme.Color.warningBg
            default: Theme.Color.magicBg
            }
        }
    }

    var aiBubbleShape: some Shape {
        UnevenRoundedRectangle(
            topLeadingRadius: content.isContinuation ? 6 : 18,
            bottomLeadingRadius: content.hasTail ? 6 : 18,
            bottomTrailingRadius: 18,
            topTrailingRadius: 18
        )
    }
}

/// A15.3 "Thinking" state — shown inside the AI reply bubble while the
/// stream is in flight and no text has arrived yet. A pulsing sparkles
/// glyph plus muted copy (the design's shimmer gradient, simplified).
struct ChatAIThinkingRow: View {
    /// What the assistant is doing ("Drafting your post…"); "Thinking…" until it says.
    var status: String?
    @State private var pulsing = false

    var body: some View {
        HStack(spacing: 6) {
            Icon(.sparkles, size: 14, color: Theme.Color.primaryInk)
                .opacity(pulsing ? 1 : 0.55)
                .scaleEffect(pulsing ? 1.12 : 1)
                .animation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true), value: pulsing)
            Text(status ?? "Thinking…")
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .onAppear { pulsing = true }
        .accessibilityLabel(status ?? "Pantopus AI is thinking")
        .accessibilityIdentifier("chatAIThinking")
    }
}
