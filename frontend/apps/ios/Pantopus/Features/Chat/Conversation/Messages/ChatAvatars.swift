//
//  ChatAvatars.swift
//  Pantopus
//
//  The people in a conversation: the header's photo, a creator's mark and the
//  small one beside a bubble.
//

import SwiftUI

struct ChatFanPersonaAvatar: View {
    let initials: String
    let size: CGFloat

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Circle()
                .fill(Theme.Color.businessSolid)
                .frame(width: size, height: size)
            Circle()
                .strokeBorder(Theme.Color.appSurface, lineWidth: 2)
                .overlay(
                    Circle()
                        .strokeBorder(Theme.Color.businessBg, lineWidth: 3)
                        .padding(2)
                )
                .frame(width: size, height: size)
            Text(initials)
                .font(.system(size: size * 0.38, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(width: size, height: size)
            Circle()
                .fill(Theme.Color.successSolid)
                .frame(width: 10, height: 10)
                .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
        }
        .frame(width: size + 4, height: size + 4)
        .accessibilityHidden(true)
    }
}

struct ChatPersonAvatar: View {
    let initials: String
    let verified: Bool
    let online: Bool
    let size: CGFloat
    var ringColor: Color?
    /// The person's photo, over the initials that show while it loads and when there's none.
    var imageURL: URL?

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            ZStack {
                Circle().fill(Theme.Color.primarySolid)
                Text(initials)
                    .font(.system(size: size * 0.4, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                AvatarPhoto(url: imageURL)
            }
            .frame(width: size, height: size)
            .overlay {
                if let ringColor {
                    Circle()
                        .stroke(Theme.Color.appSurface, lineWidth: 4)
                    Circle()
                        .stroke(ringColor, lineWidth: 2)
                        .padding(1)
                }
            }
            if verified {
                // A15 `.vb` — verified badge is SUCCESS green (Theme.Color.success),
                // 14pt on the 36 header avatar, capped at 24pt on the
                // 88 empty-state avatar.
                Icon(.check, size: min(12, max(6, size * 0.22)), strokeWidth: 3.5, color: Theme.Color.appTextInverse)
                    .frame(width: min(24, max(12, size * 0.4)), height: min(24, max(12, size * 0.4)))
                    .background(Theme.Color.successSolid)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    .offset(x: 1, y: 1)
            }
            if online {
                Circle()
                    .fill(Theme.Color.successSolid)
                    .frame(width: 9, height: 9)
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    .offset(x: -2, y: -size + 3)
            }
        }
        .frame(width: size + 4, height: size + 4)
    }
}

struct ChatMiniAvatar: View {
    let initials: String
    var hidden = false
    /// The sender's photo, over their initials.
    var imageURL: URL?

    var body: some View {
        // A15 `.mini-av` — 22pt circle, 9pt/700 initials. `hidden`
        // keeps the layout slot for continuation bubbles.
        ZStack {
            Circle().fill(Theme.Color.primarySolid)
            Text(initials)
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(Theme.Color.appTextInverse)
            if !hidden { AvatarPhoto(url: imageURL) }
        }
        .frame(width: 22, height: 22)
        .opacity(hidden ? 0 : 1)
        .accessibilityHidden(true)
    }
}
