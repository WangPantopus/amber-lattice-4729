//
//  GigComposeDraftPreview.swift
//  Pantopus
//
//  The task being posted, as helpers will see it on the Gigs feed, beside the task composer's step on a big screen
//  (`WizardShell.livePreview`; founder, 2026-12-20: the iPhone Duo and iPad screens are "there for a reason ... not the
//  same as iPhone simply"). Drawn by the feed's own `GigRow` from the draft and updated as the person types. Phones and
//  narrow windows never show it: the composer is as before.
//

import SwiftUI

/// The draft task as the feed's row, with a caption.
struct GigComposeDraftPreview: View {
    let form: GigComposeFormState
    /// The describe step is on: its text shows as it is typed. Later steps show only what will be posted.
    let isDescribing: Bool
    /// The title that step's text was read as, which the next step fills in; nil until it has been read.
    let readTitle: String?
    /// The task is up (the last step): it no longer changes as the person writes.
    let isPosted: Bool
    /// It was up before this form was sent: what is written here may differ from it.
    var wasPostedBefore = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            GigRow(content: content)
                // A picture of the task, not a task: nothing on it opens.
                .allowsHitTesting(false)
                .accessibilityElement(children: .combine)
            Text(note)
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gigComposePreview")
    }

    private var title: String {
        if wasPostedBefore { return "What you wrote here" }
        return isPosted ? "Your task" : "Preview"
    }

    private var note: String {
        if wasPostedBefore { return "Open your task to see what helpers see." }
        return isPosted ? "Check My Tasks for the latest status." : "This preview updates as you write."
    }

    private var content: GigCardContent {
        let category = form.category ?? form.detectedArchetype
        return GigCardContent(
            id: "composePreview",
            category: category?.gigsCategory ?? .other,
            metaLine: "just now",
            title: Self.words(form.title) ?? Self.words(readTitle) ?? "Your task's title",
            body: Self.words(form.description)
                ?? (isDescribing ? Self.words(form.describeText) : nil)
                ?? "What you need done shows here.",
            price: price,
            // A new task has no bids yet: the feed shows "Be the first".
            bidCount: 0,
            distanceLabel: nil,
            isUrgent: form.isUrgent
        )
    }

    /// The price as the feed writes it.
    private var price: String {
        let style = GigMagicPostBuilder.priceStyle(for: form)
        guard style.hasPostersPrice else { return GigOffers.label }
        // A pasted figure can be far past what the feed writes as whole dollars.
        guard let amount = form.pricing.amount, amount > 0, amount < 1_000_000_000 else { return "Price" }
        return GigsFeedViewModel.priceLabel(price: amount, payType: style.payType)
    }

    /// The text without the space around it; nil when there is none.
    private static func words(_ text: String?) -> String? {
        let trimmed = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }
}
