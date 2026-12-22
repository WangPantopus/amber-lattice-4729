//
//  BusinessInboxCards.swift
//  Pantopus
//
//  The inbox's two cards: a conversation, and a nearby post that matched the
//  business. The one open beside the list on a big screen is outlined.
//

import SwiftUI

@MainActor
struct BusinessInboxRoomCard: View {
    let room: BusinessInboxRoom
    /// It is the one open beside the list.
    var isOpen = false
    let onOpen: @MainActor () -> Void

    /// Never on the row whose conversation is open beside it: what arrives there is read as it comes.
    private var isUnread: Bool {
        room.isUnread && !isOpen
    }

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    Circle()
                        .fill(isUnread ? Theme.Color.businessBg : Theme.Color.appSurfaceSunken)
                        .frame(width: 44, height: 44)
                    Text(initials)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Theme.Color.business)
                    AvatarPhoto(url: room.avatarURL)
                        .frame(width: 44, height: 44)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: WideLayout.isBigScreen ? .firstTextBaseline : .center, spacing: Spacing.s2) {
                        Text(room.title)
                            .font(.system(size: 14, weight: isUnread ? .bold : .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                        Spacer(minLength: Spacing.s1)
                        if !room.timeAgo.isEmpty {
                            Text(room.timeAgo)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.Color.appTextMuted)
                        }
                    }
                    if !room.preview.isEmpty {
                        Text(room.preview)
                            .font(.system(size: 12.5))
                            .foregroundStyle(
                                isUnread ? Theme.Color.appText : Theme.Color.appTextSecondary
                            )
                            .lineLimit(1)
                    }
                }
                if isUnread {
                    Text("\(room.unreadCount)")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, Spacing.s2)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(Theme.Color.businessSolid)
                        .clipShape(Capsule())
                }
            }
            .padding(14)
            .contentShape(Rectangle())
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOpen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
        )
        .accessibilityAddTraits(isOpen ? .isSelected : [])
        .accessibilityIdentifier("businessInbox.room.\(room.id)")
    }

    private var initials: String {
        let source = room.title.hasPrefix("@") ? String(room.title.dropFirst()) : room.title
        let letters = source
            .split(separator: " ")
            .prefix(2)
            .compactMap { $0.first.map(String.init) }
            .joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}

@MainActor
struct BusinessInboxMentionCard: View {
    let mention: BusinessInboxMention
    /// It is the one open beside the list.
    var isOpen = false
    let onOpen: @MainActor () -> Void
    var onReply: (@MainActor () -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Button { onOpen() } label: {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    ZStack {
                        Circle().fill(Theme.Color.businessBg).frame(width: 44, height: 44)
                        Icon(.fileText, size: 18, color: Theme.Color.business)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: WideLayout.isBigScreen ? .firstTextBaseline : .center, spacing: Spacing.s2) {
                            Text(mention.authorName)
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                            if let basis = mention.basisLabel {
                                Text(basis)
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(Theme.Color.business)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Capsule().fill(Theme.Color.businessBg))
                            }
                            Spacer(minLength: Spacing.s1)
                            if !mention.timeAgo.isEmpty {
                                Text(mention.timeAgo)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Theme.Color.appTextMuted)
                            }
                        }
                        if !mention.body.isEmpty {
                            Text(mention.body)
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(3)
                        }
                        if !mention.engagement.isEmpty {
                            Text(mention.engagement)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.Color.appTextMuted)
                                .padding(.top, Spacing.s1)
                        }
                    }
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                        .padding(.top, Spacing.s1)
                }
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isOpen ? .isSelected : [])
            if mention.alreadyReplied {
                Text("Replied as business")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
                    .padding(.leading, 56)
            } else if let onReply {
                Button(action: onReply) {
                    HStack(spacing: 5) {
                        Icon(.messageSquare, size: 12, color: .white)
                        Text("Reply as business")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 30)
                    .background(Capsule().fill(Theme.Color.businessSolid))
                    .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .padding(.leading, 56)
                .accessibilityIdentifier("businessInbox.mention.reply.\(mention.id)")
            }
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOpen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
        )
        .pointerCardHover()
        .accessibilityIdentifier("businessInbox.mention.\(mention.id)")
    }
}
