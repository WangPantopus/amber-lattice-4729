//
//  MailPartyView+Parts.swift
//  Pantopus
//
//  Mail party's small pieces that hold no state: the empty roster card, a section's overline and the loading
//  skeleton.
//

import SwiftUI

extension MailPartyView {
    func rosterEmptyCard(restricted: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(restricted ? "Member assignment unavailable" : "No one to hand this to")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(restricted
                ? "You can still take part. Your home permissions don't include the household member list."
                : "Only household members can take this item. Invite someone to your home first.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailParty_rosterEmpty")
    }

    func sectionHeader(_ text: String) -> some View {
        Text(text, style: .overline)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }

    /// The parties and the mail to start one from: cards, as many across as the loaded ones.
    var discoverSkeleton: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 160, height: 14, cornerRadius: Radii.xs)
            MailLoadingGrid(count: 3, minimum: 288) {
                Shimmer(height: 84, cornerRadius: Radii.lg)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .mailWidensAtFold()
    }

    /// The piece, and beside it on a big screen what to do with it.
    var sessionSkeleton: some View {
        MailLoadingColumns(spacing: Spacing.s3) {
            Shimmer(width: 160, height: 14, cornerRadius: Radii.xs)
            Shimmer(height: 84, cornerRadius: Radii.lg)
        } trailing: {
            Shimmer(height: 84, cornerRadius: Radii.lg)
            Shimmer(height: 84, cornerRadius: Radii.lg)
        }
        .wideColumnsMargins(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .wideColumnsScreen()
    }
}
