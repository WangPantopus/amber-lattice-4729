//
//  ChatBubbleRow+Status.swift
//  Pantopus
//
//  Under and over a bubble: its time and receipt, reactions, and a fan tier's
//  lock.
//

import SwiftUI

extension ChatBubbleRow {
    func lockedPaywallOverlay(tier: String) -> some View {
        VStack {
            Spacer(minLength: Spacing.s3)
            Button(action: onLockedAction) {
                HStack(spacing: 6) {
                    Icon(.lock, size: 12, strokeWidth: 2.6, color: Theme.Color.primaryInk)
                    Text("Upgrade to read")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Text(tier)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .padding(.horizontal, 10)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface)
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .accessibilityLabel("Upgrade to \(tier) to read")
            .accessibilityIdentifier("chatLockedUpgrade_\(content.id)")
        }
        .frame(maxWidth: bubbleMaxWidth)
        .background(
            LinearGradient(
                colors: [
                    Theme.Color.appSurface.opacity(0.15),
                    Theme.Color.appSurface.opacity(0.96)
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .accessibilityIdentifier("chatPaywallOverlay_\(content.id)")
    }

    func paidSupportFooter(tier: String) -> some View {
        HStack(spacing: 5) {
            Icon(.crown, size: 10, strokeWidth: 2.4, color: Theme.Color.warning)
            Text("Sent with \(tier) support")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.Color.warning)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.warningBg)
        .clipShape(Capsule())
        .padding(.top, Spacing.s1)
        .accessibilityIdentifier("chatPaidSupportFooter_\(content.id)")
    }

    /// A15 `.reaction` — white capsule pills with a 1px border that
    /// anchor to the bubble's bottom corner (positioned by the caller's
    /// overlay + offset). Tap toggles the reaction.
    func reactionRow(_ reactions: [ChatBubbleReaction]) -> some View {
        HStack(spacing: 4) {
            ForEach(reactions) { reaction in
                Button { onReact(reaction.reaction) } label: {
                    HStack(spacing: 3) {
                        Text(reaction.reaction)
                            .font(.system(size: 11))
                        Text("\(reaction.count)")
                            .font(.system(size: 9.5, weight: .bold))
                            .foregroundStyle(
                                reaction.reactedByMe ? Theme.Color.primaryInk : Theme.Color.appTextSecondary
                            )
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1)
                    .background(Theme.Color.appSurface, in: Capsule())
                    .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                    .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
                }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: Radii.pill)
            }
        }
        .accessibilityIdentifier("chatReactions_\(content.id)")
    }

    func stampView(_ raw: String) -> some View {
        HStack(spacing: Spacing.s1) {
            if content.side == .outgoing, content.deliveryState == .read {
                ChatReadReceipt(timestamp: raw)
            } else {
                Group {
                    if content.deliveryState == .sending {
                        ChatSendingLabel(messageId: content.id)
                    } else {
                        Text(stampString(raw))
                    }
                }
                .font(.system(size: 10, weight: .regular))
                .foregroundStyle(Theme.Color.appTextMuted)
                if content.side == .outgoing {
                    switch content.deliveryState {
                    case .read:
                        EmptyView()
                    case .sent, .delivered:
                        Icon(.check, size: 10, strokeWidth: 2.0, color: Theme.Color.appTextMuted)
                            .accessibilityLabel(content.deliveryState == .delivered ? "Delivered" : "Sent")
                    case .sending:
                        ProgressView().scaleEffect(0.6).tint(Theme.Color.appTextMuted)
                    case .failed:
                        Button(action: onRetry) {
                            HStack(spacing: 3) {
                                Icon(.alertCircle, size: 11, color: Theme.Color.error)
                                Text("Retry")
                                    .font(.system(size: 10, weight: .semibold))
                                    .underline()
                                    .foregroundStyle(Theme.Color.error)
                            }
                        }
                        .buttonStyle(.plain)
                        .pointerHighlightsWords()
                        .accessibilityIdentifier("chatRetry_\(content.id)")
                    case .refused:
                        Icon(.alertCircle, size: 11, color: Theme.Color.error)
                            .accessibilityIdentifier("chatNotSent_\(content.id)")
                    case .none:
                        EmptyView()
                    }
                }
            }
        }
        .padding(.top, 2)
        .padding(.bottom, Spacing.s3)
    }

    func stampString(_ raw: String) -> String {
        switch content.deliveryState {
        case .read: "Read \(raw)"
        // A single check confirms the server accepted the message.
        case .sent, .delivered: raw
        case .sending: "Sending..."
        case .failed: "Failed to send"
        case .refused: "Not sent"
        case .none: raw
        }
    }
}

/// "Sending..." and, while a photo, video or file goes out, how far it is.
struct ChatSendingLabel: View {
    let messageId: String

    var body: some View {
        let id = messageId.replacingOccurrences(of: "client_", with: "")
        if let fraction = ChatOutbox.shared.uploadProgress.fractions[id], fraction < 1 {
            Text("Sending... \(Int((fraction * 100).rounded()))%").monospacedDigit()
        } else {
            Text("Sending...")
        }
    }
}

struct ChatReadReceipt: View {
    let timestamp: String

    var body: some View {
        // A15 `.ts.out` — "Read <time>" with a 12pt primary500
        // check-check (two overlapped checks emulate Lucide's glyph).
        HStack(spacing: Spacing.s1) {
            Text("Read \(timestamp)")
                .font(.system(size: 10, weight: .regular))
                .foregroundStyle(Theme.Color.appTextMuted)
            HStack(spacing: -7) {
                Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.primary500)
                Icon(.check, size: 12, strokeWidth: 2.5, color: Theme.Color.primary500)
            }
            .accessibilityHidden(true)
        }
        .accessibilityLabel("Read \(timestamp)")
        .accessibilityIdentifier("chatReadReceipt")
    }
}
