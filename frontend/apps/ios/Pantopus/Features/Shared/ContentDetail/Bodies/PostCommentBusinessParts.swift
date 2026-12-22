//
//  PostCommentBusinessParts.swift
//  Pantopus
//
//  What a business's reply shows besides its words (Wave B): the "Verified business" badge by its name, and the one
//  action chip under what it says.
//

import SwiftUI

/// "Verified business", beside (or under) the name on a verified business's reply.
struct VerifiedBusinessBadge: View {
    let commentId: String

    var body: some View {
        HStack(spacing: 3) {
            Icon(.checkCircle, size: 11, color: Theme.Color.business)
            Text("Verified business")
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Theme.Color.business)
                .lineLimit(1)
        }
        .fixedSize()
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(Capsule().fill(Theme.Color.businessBg))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("pulsePostDetail-commentVerifiedBusiness-\(commentId)")
    }
}

/// The action on a business's reply: a message, its page, an item, a plan. One that has ended stays, greyed.
struct PostCommentBusinessChip: View {
    let commentId: String
    let item: PostCommentBusinessAttachmentDTO
    let action: @MainActor () -> Void

    private var icon: PantopusIcon {
        switch item.type {
        case "message_quote": .messageSquare
        case "plan": .calendar
        case "catalog_item": .shoppingBag
        case "booking_link": .calendarCheck
        default: .building2
        }
    }

    var body: some View {
        let inactive = item.isInactive
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 13, color: inactive ? Theme.Color.appTextMuted : Theme.Color.business)
                VStack(alignment: .leading, spacing: 1) {
                    Text(item.label)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(inactive ? Theme.Color.appTextMuted : Theme.Color.business)
                        .lineLimit(1)
                    if let sublabel = item.sublabel, !sublabel.isEmpty {
                        Text(sublabel)
                            .font(.system(size: 10.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                if !inactive {
                    Icon(.chevronRight, size: 12, color: Theme.Color.business)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(inactive ? Theme.Color.appSurfaceSunken : Theme.Color.businessBg)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(inactive ? Theme.Color.appBorder : Theme.Color.business.opacity(0.25), lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(inactive)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("pulsePostDetail-commentBusinessAction-\(commentId)")
    }
}
