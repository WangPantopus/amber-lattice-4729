//
//  ChatRowViews.swift
//  Pantopus
//
//  Rows of a conversation that aren't a person's bubble: days, topics, the
//  server's lines and a broadcast someone answers.
//

import SwiftUI

struct ChatDayDividerRow: View {
    let label: String

    var body: some View {
        // A15 `.day` — 10.5pt / 700 uppercase label flanked by 1px
        // `appBorder` lines.
        HStack(spacing: Spacing.s2) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            Text(label.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextMuted)
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .padding(.vertical, 6)
    }
}

/// A server-written line (a plan's "Alex is on the way"): a small centered
/// pill on the sunken surface, no sender (board A4).
struct ChatSystemLineRow: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 12))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 5)
            .background(Capsule().fill(Theme.Color.appSurfaceSunken))
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s1)
            .accessibilityIdentifier("chatSystemLine")
    }
}

/// Topic-divider row — marks where the "All" view crosses into a
/// different conversation topic (task / listing / general).
struct ChatTopicDividerRow: View {
    let label: String

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            HStack(spacing: Spacing.s1) {
                Icon(.tag, size: 10, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                Text(label)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .background(Theme.Color.appSurfaceMuted)
            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
            .clipShape(Capsule())
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Topic \(label)")
        .accessibilityIdentifier("chatTopicDivider")
    }
}

struct ChatBroadcastReferenceCard: View {
    let reference: ChatBroadcastReference

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(.radioTower, size: 15, strokeWidth: 2.5, color: Theme.Color.business)
                .frame(width: 30, height: 30)
                .background(Theme.Color.businessBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Broadcast referenced")
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.Color.business)
                    .textCase(.uppercase)
                Text(reference.title)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text(reference.subtitle)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
                Text(reference.metric)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.business.opacity(0.18), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chatBroadcastReference_\(reference.id)")
    }
}

struct ChatTypingIndicator: View {
    let initials: String
    var imageURL: URL?
    @State private var isAnimating = false

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            ChatMiniAvatar(initials: initials, imageURL: imageURL)
            HStack(spacing: 3) {
                ForEach(0..<3, id: \.self) { i in
                    Circle()
                        .fill(Theme.Color.appTextSecondary)
                        .opacity(isAnimating ? 1.0 : 0.3)
                        .frame(width: 6, height: 6)
                        .animation(
                            .easeInOut(duration: 0.6)
                                .repeatForever(autoreverses: true)
                                .delay(Double(i) * 0.18),
                            value: isAnimating
                        )
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(
                UnevenRoundedRectangle(
                    topLeadingRadius: Radii.xl,
                    bottomLeadingRadius: Radii.xs,
                    bottomTrailingRadius: Radii.xl,
                    topTrailingRadius: Radii.xl
                )
                .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(
                UnevenRoundedRectangle(
                    topLeadingRadius: Radii.xl,
                    bottomLeadingRadius: Radii.xs,
                    bottomTrailingRadius: Radii.xl,
                    topTrailingRadius: Radii.xl
                )
            )
            Spacer()
        }
        .padding(.horizontal, 12)
        .padding(.top, Spacing.s2)
        .padding(.bottom, 6)
        .onAppear {
            isAnimating = true
        }
        .accessibilityLabel("Typing")
        .accessibilityIdentifier("chatTypingIndicator")
    }
}
