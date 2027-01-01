//
//  PostGigV1Preview.swift
//  Pantopus
//
//  The quick task beside its form on a big screen (`FormShell.livePreview`; founder, 2026-12-20: the iPhone Duo and iPad
//  screens are "there for a reason ... not the same as iPhone simply"): the card helpers see on the Tasks feed, drawn by
//  the feed's own `GigRow`, and under it what the rest of the long form says, with what still has to be filled in.
//  Phones and narrow windows never show it.
//

import SwiftUI

struct PostGigV1Preview: View {
    let viewModel: PostGigV1ViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            title("Preview")
            GigRow(content: card)
                .redacted(reason: isWaiting ? .placeholder : [])
                // A picture of the task, not a task: nothing on it opens.
                .allowsHitTesting(false)
                .accessibilityElement(children: .combine)
                .accessibilityHidden(isWaiting)
            Text("The card helpers see on the Tasks feed. It updates as you write.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if !isWaiting {
                title("In your task")
                    .padding(.top, Spacing.s3)
                details
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("postGigV1_preview")
    }

    private var form: PostGigV1Form {
        viewModel.state.form
    }

    /// The task being edited is still on its way, or couldn't be read: the card's outline, not an empty task.
    private var isWaiting: Bool {
        viewModel.isEditMode && !form.hasAnyInput
    }

    private func title(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }

    // MARK: - The card

    private var card: GigCardContent {
        GigCardContent(
            id: "quickPostPreview",
            category: form.category == .all
                ? form.storedCategory.map { GigsCategory.from(backendKey: $0) } ?? .other
                : form.category,
            // An edited task keeps its age and its bids, which this form doesn't have.
            metaLine: viewModel.isEditMode ? "" : "just now",
            title: words(form.title) ?? "Your task's title",
            body: words(form.description) ?? "What you need done shows here.",
            price: price,
            bidCount: viewModel.isEditMode ? nil : 0,
            distanceLabel: nil,
            isUrgent: form.isUrgent
        )
    }

    /// As the feed writes it, "Price" until there is one.
    private var price: String {
        if form.priceType == .free { return GigOffers.label }
        // A pasted figure can be far past what the feed writes as whole dollars.
        guard let amount = Double(form.price), amount > 0, amount < 1_000_000_000 else { return "Price" }
        return GigsFeedViewModel.priceLabel(price: amount, payType: form.priceType == .hourly ? "hourly" : "fixed")
    }

    // MARK: - What the rest of the form says

    private struct Detail: Identifiable {
        let icon: PantopusIcon
        let title: String
        /// Nil while it still has to be filled in.
        let value: String?

        var id: String {
            title
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ForEach(filledIn) { detail in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    Icon(detail.icon, size: 16, color: Theme.Color.appTextSecondary)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
                    Text(detail.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: Spacing.s2)
                    Text(detail.value ?? "Not filled in yet")
                        .font(.system(size: 13, weight: detail.value == nil ? .regular : .semibold))
                        .foregroundStyle(detail.value == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
                        .multilineTextAlignment(.trailing)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: 40)
                .overlay(alignment: .top) {
                    if detail.id != filledIn.first?.id {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s1)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private var filledIn: [Detail] {
        let items = form.validItems.count
        let optional: [Detail] = [
            Detail(icon: .calendarClock, title: "Deadline", value: form.deadline.map(viewModel.dateLabel(for:))),
            Detail(icon: .hourglass, title: "Takes about", value: hours),
            Detail(icon: .image, title: "Photos", value: photos),
            Detail(icon: .shoppingBag, title: "Items", value: items == 0 ? nil : "\(items)"),
            Detail(icon: .tag, title: "Tags", value: form.parsedTags.isEmpty ? nil : form.parsedTags.joined(separator: ", "))
        ]
        return [
            Detail(icon: .calendar, title: "When", value: viewModel.dateLabel(for: form.scheduledAt)),
            Detail(icon: .mapPin, title: "Location", value: form.place == nil ? nil : words(form.location))
        ]
            + optional.filter { $0.value != nil }
            + [Detail(icon: .shieldCheck, title: "Cancellation", value: form.cancellationPolicy.label)]
    }

    private var hours: String? {
        guard let hours = Double(form.estimatedDuration), hours > 0 else { return nil }
        return hours == 1 ? "1 hour" : "\(form.estimatedDuration) hours"
    }

    private var photos: String? {
        guard !form.photos.isEmpty else { return nil }
        if form.photos.contains(where: { $0.status == .uploading }) { return "Adding…" }
        let failed = form.photos.filter { $0.status == .failed }.count
        return failed == 0 ? "\(form.photos.count)" : "\(form.photos.count - failed), \(failed) couldn't be added"
    }

    /// The text without the space around it; nil when there is none.
    private func words(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
