//
//  ProfileLinksRow.swift
//  Pantopus
//
//  The quiet buttons above a business's categories: Follow, Pay where it takes payments on Pantopus, and its website
//  where it has one. They are pills like "Ask for a quote" on a service, so the dock keeps the page's one filled button.
//

import SwiftUI

/// What the row offers. The default offers nothing, and the row isn't drawn.
struct BusinessProfileLinks {
    var isFollowing = false
    /// Follows or unfollows; nil for the business's own team.
    var onFollow: (@MainActor () -> Void)?
    /// Pays the business at its counter; nil while it takes no payments here, and for its own team.
    var onPay: (@MainActor () -> Void)?
    var onWebsite: (@MainActor () -> Void)?
    /// Asks the café for a table; nil unless this person may ask it.
    var onTable: (@MainActor () -> Void)?
    /// Buys the business's gift card; nil while it sells none to this person, and for its own team.
    var onGiftCard: (@MainActor () -> Void)?
    /// How many of its categories the person's home endorses.
    var endorsedCount = 0
    /// Opens the endorsement checklist; nil for its own team and for a business that names no category.
    var onEndorse: (@MainActor () -> Void)?

    var isEmpty: Bool {
        onFollow == nil && onPay == nil && onWebsite == nil && onGiftCard == nil && onEndorse == nil && onTable == nil
    }

    /// The owner's preview of the page: what a customer is offered, doing nothing.
    static func preview(of content: BusinessProfileContent) -> BusinessProfileLinks {
        preview(hasWebsite: content.websiteURL != nil, namesCategories: !content.allCategories.isEmpty)
    }

    /// The same for a page still being filled in.
    static func preview(hasWebsite: Bool, namesCategories: Bool) -> BusinessProfileLinks {
        var links = BusinessProfileLinks()
        links.onFollow = {}
        if hasWebsite { links.onWebsite = {} }
        if namesCategories { links.onEndorse = {} }
        return links
    }
}

@MainActor
struct ProfileLinksRow: View {
    let links: BusinessProfileLinks

    var body: some View {
        BizChipRow(spacing: Spacing.s2) {
            if let onFollow = links.onFollow {
                pill(links.isFollowing ? "Following" : "Follow", icon: links.isFollowing ? .check : .plus, action: onFollow)
                    .accessibilityAddTraits(links.isFollowing ? .isSelected : [])
                    .accessibilityHint(links.isFollowing ? "Stops following this business" : "")
                    .accessibilityIdentifier("businessProfile.follow")
            }
            if let onEndorse = links.onEndorse {
                let count = links.endorsedCount
                pill(count > 0 ? "Endorsed (\(count))" : "Endorse", icon: .thumbsUp, action: onEndorse)
                    .accessibilityIdentifier("businessProfile.endorse")
            }
            if let onTable = links.onTable {
                pill("Ask for a table", icon: .calendarClock, action: onTable)
                    .accessibilityIdentifier("businessProfile.table")
            }
            if let onPay = links.onPay {
                pill("Pay", icon: .creditCard, action: onPay)
                    .accessibilityIdentifier("businessProfile.pay")
            }
            if let onGiftCard = links.onGiftCard {
                pill("Gift card", icon: .gift, action: onGiftCard)
                    .accessibilityIdentifier("businessProfile.giftCard")
            }
            if let onWebsite = links.onWebsite {
                pill("Website", icon: .globe, action: onWebsite)
                    .accessibilityHint("Opens your browser")
                    .accessibilityIdentifier("businessProfile.website")
            }
        }
        .scrollClipDisabled()
    }

    private func pill(_ title: String, icon: PantopusIcon, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 13, strokeWidth: 2.2, color: Theme.Color.business)
                Text(title)
                    .scaledFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 32)
            .background(Theme.Color.businessBg, in: Capsule())
            .pointerHighlight(cornerRadius: Radii.pill)
            .hitArea(vertical: 6)
        }
        .buttonStyle(.plain)
    }
}

#Preview("ProfileLinksRow") {
    VStack(alignment: .leading, spacing: Spacing.s4) {
        ProfileLinksRow(links: BusinessProfileLinks(onFollow: {}, onPay: {}, onWebsite: {}))
        ProfileLinksRow(links: BusinessProfileLinks(isFollowing: true, onFollow: {}, onWebsite: {}))
    }
    .padding(Spacing.s4)
    .background(Theme.Color.appBg)
}
