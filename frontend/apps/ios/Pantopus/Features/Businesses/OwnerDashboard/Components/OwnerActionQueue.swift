//
//  OwnerActionQueue.swift
//  Pantopus
//
//  Wave F (spec §5.1): what waits for the team, as compact pills right above the insight tiles: unread messages,
//  pending quotes, nearby Pulse asks and reviews to answer, each a tap away. Only counts above zero are drawn; with
//  none, nothing is (the dashboard looks as it did). Storefront orders to accept (Wave D) come first: someone is
//  waiting for an answer.
//

import SwiftUI

@MainActor
struct OwnerActionQueue: View {
    /// Nil while Insights hasn't answered: only the orders show.
    let queue: BusinessActionQueueDTO?
    /// Storefront orders waiting to be accepted.
    var pendingOrders = 0
    var onOpenOrders: @MainActor () -> Void = {}
    /// The member may open the business inbox (`inbox.reply`): messages, quotes and asks are there.
    let canOpenInbox: Bool
    let onOpenMessages: @MainActor () -> Void
    let onOpenMentions: @MainActor () -> Void
    let onOpenReviews: @MainActor () -> Void

    struct Item: Identifiable {
        let id: String
        let icon: PantopusIcon
        let text: String
        /// Filled, for what can't wait.
        var urgent = false
        let action: @MainActor () -> Void
    }

    var items: [Item] {
        var items: [Item] = []
        if pendingOrders > 0 {
            let text = BusinessInsightsFormat.count(pendingOrders, "new order")
            items.append(Item(id: "orders", icon: .shoppingBag, text: text, urgent: true, action: onOpenOrders))
        }
        guard let queue else { return items }
        if canOpenInbox, queue.unreadMessages > 0 {
            let text = BusinessInsightsFormat.count(queue.unreadMessages, "unread message")
            items.append(Item(id: "messages", icon: .messageCircle, text: text, action: onOpenMessages))
        }
        if canOpenInbox, queue.pendingQuotes > 0 {
            // Sent, and not answered yet: they wait on the customer, not on the business.
            let text = BusinessInsightsFormat.count(queue.pendingQuotes, "quote")
                + (queue.pendingQuotes == 1 ? " waiting on a customer" : " waiting on customers")
            items.append(Item(id: "quotes", icon: .fileText, text: text, action: onOpenMessages))
        }
        if canOpenInbox, queue.matchedPulseAsks > 0 {
            let text = BusinessInsightsFormat.count(queue.matchedPulseAsks, "nearby Pulse ask")
            items.append(Item(id: "asks", icon: .messageSquare, text: text, action: onOpenMentions))
        }
        if queue.unrepliedReviews > 0 {
            let text = BusinessInsightsFormat.count(queue.unrepliedReviews, "unreplied review")
            items.append(Item(id: "reviews", icon: .star, text: text, action: onOpenReviews))
        }
        return items
    }

    var body: some View {
        let visible = items
        if !visible.isEmpty {
            BizInsightsFlowRow(spacing: Spacing.s2) {
                ForEach(visible) { item in
                    Button { item.action() } label: {
                        let ink = item.urgent ? Theme.Color.appTextInverse : Theme.Color.business
                        HStack(spacing: Spacing.s1) {
                            Icon(item.icon, size: 13, strokeWidth: 2.2, color: ink)
                            Text(item.text)
                                .scaledFont(12.5, weight: .semibold)
                                .foregroundStyle(ink)
                            Icon(.chevronRight, size: 11, strokeWidth: 2.4, color: ink)
                        }
                        .padding(.horizontal, Spacing.s3)
                        .padding(.vertical, 7)
                        .background(item.urgent ? Theme.Color.businessSolid : Theme.Color.businessBg)
                        .clipShape(Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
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
