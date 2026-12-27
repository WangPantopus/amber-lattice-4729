//
//  HomeFormPreview.swift
//  Pantopus
//
//  What a Home form is making, beside its fields on a big screen (`FormShell.livePreview`, `WizardShell.livePreview`;
//  founder, 2026-12-20: the iPhone Duo and iPad screens are "there for a reason ... not the same as iPhone simply").
//  The shared parts of those previews: a heading over the thing, a caption under it, and the numbered "what happens
//  next". Phones and narrow windows never show them.
//

import SwiftUI

/// A heading, the thing as it will look, and a line that says what it is.
struct HomeFormPreview<Content: View>: View {
    var title = "Preview"
    var caption: String?
    let identifier: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(title)
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            content
            if let caption {
                Text(caption)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

/// What happens after the form is sent, step by step, in a card.
struct HomeFormNextSteps: View {
    let steps: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    Text("\(index + 1)")
                        .pantopusTextStyle(.caption)
                        .fontWeight(.bold)
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                        .frame(minWidth: Spacing.s6, minHeight: Spacing.s6)
                        .background(Theme.Color.primary50, in: Circle())
                    Text(step)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .homeFormPreviewCard()
    }
}

/// A group of a form's fields while the form is read, where and as wide as the group that comes (`FormFieldGroup`).
struct HomeFormLoadingGroup: View {
    var fields = 2

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: 96, height: 12)
                .padding(.horizontal, Spacing.s4)
            VStack(spacing: Spacing.s3) {
                ForEach(0..<fields, id: \.self) { _ in
                    Shimmer(height: 44, cornerRadius: Radii.md)
                }
            }
            .padding(Spacing.s4)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .padding(.horizontal, Spacing.s4)
        }
        .formColumnGroup()
    }
}

extension View {
    /// The card a preview's parts stand in.
    func homeFormPreviewCard() -> some View {
        padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
    }
}
