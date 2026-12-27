//
//  BizReviewCard.swift
//  Pantopus
//
//  One review of a business, on its page and in its full list: who, when, the
//  stars, "Paid customer" for someone who paid it through Pantopus (board P2),
//  the words, and the business's reply. Reporting it is in the "…" menu.
//

import SwiftUI

@MainActor
struct BizReviewCard: View {
    let card: BusinessReviewCard
    let businessName: String
    /// Reports this review; nil where nothing can be reported (the owner's preview).
    var onReport: (@MainActor (BusinessReviewCard) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            words
            if !card.photos.isEmpty {
                ReviewPhotoRow(photos: card.photos, reviewerName: card.reviewerName)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .overlay(alignment: .topTrailing) { menu }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: Spacing.s2) {
                avatar
                VStack(alignment: .leading, spacing: 1) {
                    Text(card.reviewerName)
                        .scaledFont(12.5, weight: .semibold)
                        .tracking(-0.1)
                        .foregroundStyle(Theme.Color.appText)
                    Text(card.timestamp)
                        .scaledFont(10.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: canReport ? Spacing.s10 : Spacing.s2)
            }
            // Side by side, or one under the other when the text is large.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { marks }
                VStack(alignment: .leading, spacing: Spacing.s1) { marks }
            }
            if !card.body.isEmpty {
                Text(card.body)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let reply = card.ownerReply {
                ReviewReplyBox(title: "Response from \(businessName)", reply: reply)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityText)
    }

    @ViewBuilder private var marks: some View {
        stars
        if card.paidCustomer { PaidCustomerPill() }
    }

    private var canReport: Bool {
        guard onReport != nil, let writer = card.reviewerId else { return false }
        // Nobody reports their own review; the server refuses it.
        if case let .signedIn(user) = AuthManager.shared.state, user.id.lowercased() == writer.lowercased() { return false }
        return true
    }

    private var avatar: some View {
        ZStack(alignment: .bottomTrailing) {
            AvatarWithIdentityRing(
                name: card.reviewerName,
                imageURL: card.reviewerAvatarURL,
                identity: .personal,
                ringProgress: 1,
                size: 32
            )
            if card.verified {
                VerifiedBadge(size: 13).offset(x: 2, y: 2)
            }
        }
        .frame(width: 36, height: 36)
    }

    private var stars: some View {
        HStack(spacing: 1) {
            ForEach(0..<5) { index in
                StarShape()
                    .fill(index < card.rating ? Theme.Color.star : Theme.Color.appBorder)
                    .frame(width: 12, height: 12)
            }
        }
    }

    @ViewBuilder private var menu: some View {
        if canReport, let onReport {
            Menu {
                Button("Report", role: .destructive) { onReport(card) }
                    .accessibilityIdentifier("businessProfile.review.report")
            } label: {
                Icon(.moreHorizontal, size: 18, color: Theme.Color.appTextSecondary)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .accessibilityLabel("More about \(card.reviewerName)'s review")
            .accessibilityIdentifier("businessProfile.review.more")
        }
    }

    /// The card reads as one element: who, the stars and when, then the text and the business's reply.
    private var accessibilityText: String {
        var text = "\(card.reviewerName), \(card.rating) star review, \(card.timestamp)"
        if card.paidCustomer { text += ". Paid customer" }
        let reply = card.ownerReply.map { "Response from \(businessName): \($0)" }
        for part in [card.body, reply ?? ""] where !part.isEmpty {
            // A pause between parts, without doubling a sentence's own full stop.
            let ended = text.last.map { ".!?".contains($0) } ?? false
            text += ended ? " \(part)" : ". \(part)"
        }
        return text
    }
}
