//
//  ReinventedPostWindowActions.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O; LEAD-11's decision of 00:03 on the founder's "view the post, comment,
//  react, repost, send"): a post in the window over the map offers the two actions the list's card has, in a row the
//  window draws under today's post screen (which is unedited): ↻ Repost, opening the same Repost chooser today's post
//  screen opens from its ⋯ menu (its own model presents it, and "Repost with your words" opens the composer), and
//  "Pass it on", the list card's own sheet. Repost shows where today's menu offers it; "Pass it on" where the card
//  shows it. Only drawn while `pulse_reinvented` is on: the screen that draws it is the new Pulse's.
//

import SwiftUI

/// Repost and "Pass it on" under a post in the window.
struct ReinventedPostWindowActions: View {
    let detail: PulsePostDetailViewModel
    /// The post's travel in the list (CONTRACT 11e), when the list holds it: "Pass it on" needs it.
    let travel: ReinventedTravelDTO?
    let viewer: String?

    var body: some View {
        let reposts = detail.conversation == nil && detail.canSharePost
        let passes = travel?.mayPass(viewer: viewer) == true
        if case .loaded = detail.state, reposts || passes {
            HStack(spacing: Spacing.s2) {
                if reposts {
                    repost
                }
                if let travel, passes {
                    ReinventedPassItOn(postId: detail.postId, travel: travel, viewer: viewer)
                }
                Spacer(minLength: 0)
            }
            .padding(.leading, Spacing.s2)
            .frame(minHeight: 44)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("reinventedPulse.window.actions")
        }
    }

    /// ↻ Repost (Undo repost once reposted): today's post screen's chooser, from the window.
    private var repost: some View {
        Button { detail.openRepostChooser() } label: {
            Label {
                Text(detail.isReposted ? "Undo repost" : "Repost")
            } icon: {
                Icon(.arrowsRepeat, size: 15, strokeWidth: 2.2, color: Theme.Color.primaryTint)
            }
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Theme.Color.primaryTint)
            .padding(.horizontal, Spacing.s2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("reinventedPulse.window.repost")
    }
}
