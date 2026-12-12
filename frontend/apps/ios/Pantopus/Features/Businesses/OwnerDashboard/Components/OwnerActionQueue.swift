//
//  OwnerActionQueue.swift
//  Pantopus
//
//  Wave F (spec §5.1): what waits for the team, as compact pills right above the insight tiles: unread messages,
//  pending quotes, nearby Pulse asks and reviews to answer, each a tap away. Only counts above zero are drawn; with
//  none, nothing is (the dashboard looks as it did).
//

import SwiftUI

@MainActor
struct OwnerActionQueue: View {
    let queue: BusinessActionQueueDTO
    /// The member may open the business inbox (`mail.view`): messages, quotes and asks are there.
    let canOpenInbox: Bool
    let onOpenMessages: @MainActor () -> Void
    let onOpenMentions: @MainActor () -> Void
    let onOpenReviews: @MainActor () -> Void

    struct Item: Identifiable {
        let id: String
        let icon: PantopusIcon
        let text: String
        let action: @MainActor () -> Void
    }

    var items: [Item] {
        var items: [Item] = []
        if canOpenInbox, queue.unreadMessages > 0 {
            items.append(Item(
                id: "messages", icon: .messageCircle,
                text: BusinessInsightsFormat.count(queue.unreadMessages, "unread message"), action: onOpenMessages
            ))
        }
        if canOpenInbox, queue.pendingQuotes > 0 {
            items.append(Item(
                id: "quotes", icon: .fileText,
                text: BusinessInsightsFormat.count(queue.pendingQuotes, "pending quote"), action: onOpenMessages
            ))
        }
        if canOpenInbox, queue.matchedPulseAsks > 0 {
            items.append(Item(
                id: "asks", icon: .messageSquare,
                text: BusinessInsightsFormat.count(queue.matchedPulseAsks, "nearby Pulse ask"), action: onOpenMentions
            ))
        }
        if queue.unrepliedReviews > 0 {
            items.append(Item(
                id: "reviews", icon: .star,
                text: BusinessInsightsFormat.count(queue.unrepliedReviews, "unreplied review"), action: onOpenReviews
            ))
        }
        return items
    }

    var body: some View {
        let visible = items
        if !visible.isEmpty {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(visible) { item in
                    Button { item.action() } label: {
                        HStack(spacing: Spacing.s1) {
                            Icon(item.icon, size: 13, strokeWidth: 2.2, color: Theme.Color.business)
                            Text(item.text)
                                .scaledFont(12.5, weight: .semibold)
                                .foregroundStyle(Theme.Color.business)
                            Icon(.chevronRight, size: 11, strokeWidth: 2.4, color: Theme.Color.business)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, 7)
                        .background(Theme.Color.businessBg)
                        .clipShape(Capsule())
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(item.text)
                    .accessibilityHint("Opens it")
                    .accessibilityIdentifier("businessOwner.queue.\(item.id)")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("businessOwner.queue")
        }
    }
}
