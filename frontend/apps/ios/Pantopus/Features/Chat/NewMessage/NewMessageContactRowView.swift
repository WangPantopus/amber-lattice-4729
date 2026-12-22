//
//  NewMessageContactRowView.swift
//  Pantopus
//
//  A row of the New message picker (`NewMessageView`), in the section's card on
//  a phone and in a card of its own on a big screen.
//

import SwiftUI

/// A person in the New message picker: photo, name, where they are and how you know them.
struct NewMessageContactRowView: View {
    let row: NewMessageContactRow
    var minHeight: CGFloat = 56
    let onTap: @MainActor () -> Void
    @Environment(\.selectedConversationRowId) private var selectedRowId

    /// This person's or group's chat is open beside the picker on a big screen.
    private var isSelected: Bool {
        selectedRowId != nil && selectedRowId == (row.roomId ?? row.userId)
    }

    var body: some View {
        Button(action: onTap) {
            HStack(alignment: .center, spacing: 11) {
                avatar
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if let locality = row.locality {
                        HStack(spacing: Spacing.s1) {
                            Icon(.mapPin, size: 10, color: Theme.Color.appTextSecondary)
                            Text(locality)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(1)
                        }
                    }
                    if let sub = row.sub {
                        HStack(spacing: Spacing.s1) {
                            if let icon = row.subIcon {
                                Icon(icon, size: 10, color: Theme.Color.appTextMuted)
                            }
                            Text(sub)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.Color.appTextMuted)
                                .lineLimit(1)
                        }
                    }
                }
                Spacer(minLength: Spacing.s0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
            .frame(minHeight: minHeight)
            .background(isSelected ? Theme.Color.primary100 : Color.clear)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("newMessageRow_\(row.userId)")
    }

    private var avatar: some View {
        ZStack(alignment: .bottomTrailing) {
            ZStack {
                Circle().fill(Theme.Color.primarySolid)
                Text(row.initials)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                AvatarPhoto(url: row.avatarURL)
            }
            .frame(width: 38, height: 38)
            if row.verified {
                Icon(.check, size: 8, strokeWidth: 3.5, color: Theme.Color.appTextInverse)
                    .frame(width: 14, height: 14)
                    .background(badgeColor)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    .offset(x: 2, y: 2)
            }
        }
        .frame(width: 42, height: 42)
    }

    private var badgeColor: Color {
        switch row.identity {
        case .personal: Theme.Color.personal
        case .home: Theme.Color.home
        case .business: Theme.Color.business
        }
    }

    private var accessibilityLabel: String {
        var parts = [row.name]
        if let locality = row.locality { parts.append(locality) }
        if let sub = row.sub { parts.append(sub) }
        if row.verified { parts.append("verified") }
        return parts.joined(separator: ", ")
    }
}
