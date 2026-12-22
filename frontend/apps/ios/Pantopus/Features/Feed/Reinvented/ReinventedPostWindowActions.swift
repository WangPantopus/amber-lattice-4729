//
//  ReinventedPostWindowActions.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O; LEAD-11's decision of 00:03 on the founder's "view the post, comment,
//  react, repost, send"): a post in the window over the map offers the two actions the list's card has, in a row the
//  window draws under today's post screen (which is unedited), calling what the card calls: ↻ Repost, opening the
//  card's Repost chooser (repost or undo, and "Repost with your words", which opens the composer with the post quoted),
//  and "Pass it on", the card's own sheet. Each shows where the card shows it: Repost for a post the list holds,
//  "Pass it on" where its travel lets it be passed. Only drawn while `pulse_reinvented` is on: the screen that draws it
//  is the new Pulse's.
//

import SwiftUI

/// Repost and "Pass it on" under a post in the window.
struct ReinventedPostWindowActions: View {
    let postId: String
    /// The list's cards: their Repost chooser, repost and quote.
    @Bindable var cards: ProfilePostCardsModel
    /// The post's travel in the list (CONTRACT 11e), when the list holds it: "Pass it on" needs it.
    let travel: ReinventedTravelDTO?
    let viewer: String?

    var body: some View {
        let card = cards.cards.first { $0.id == postId }
        let passes = travel?.mayPass(viewer: viewer) == true
        if card != nil || passes {
            HStack(spacing: Spacing.s2) {
                if let card {
                    repost(reposted: card.actions.isReposted)
                }
                if let travel, passes {
                    ReinventedPassItOn(postId: postId, travel: travel, viewer: viewer)
                }
                Spacer(minLength: 0)
            }
            .padding(.leading, Spacing.s2)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
            .fullScreenCover(item: $cards.quoteDraft) { quote in
                PulseComposeFlowView(
                    quoting: quote,
                    onCancel: { cards.quoteDraft = nil },
                    onPosted: { _ in cards.quoteDraft = nil }
                )
                .readableColumn()
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("reinventedPulse.window.actions")
        }
    }

    /// ↻ Repost (Undo repost once reposted): the card's own chooser, from the window.
    private func repost(reposted: Bool) -> some View {
        Button { cards.openRepostChooser(postId: postId) } label: {
            Label {
                Text(reposted ? "Undo repost" : "Repost")
            } icon: {
                Icon(.arrowsRepeat, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryTint)
            }
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Theme.Color.primaryTint)
            .padding(.horizontal, Spacing.s2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .pulseRepostChooser(
            Binding(
                get: { cards.repostChooser?.id == postId ? cards.repostChooser : nil },
                set: { shown in if shown == nil, cards.repostChooser?.id == postId { cards.repostChooser = nil } }
            ),
            onToggle: { id in Task { await cards.toggleRepost(postId: id) } },
            onQuote: { id in cards.beginQuote(postId: id) }
        )
        .accessibilityIdentifier("reinventedPulse.window.repost")
    }
}
