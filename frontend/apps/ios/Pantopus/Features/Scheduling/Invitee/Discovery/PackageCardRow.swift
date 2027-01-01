//
//  PackageCardRow.swift
//  Pantopus
//
//  A session package on a business's booking page: "3 haircuts", then "3 sessions · $150 · Haircut". Drawn like the
//  services above it.
//

import SwiftUI

struct PackageCardRow: View {
    let package: PublicPackageView
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(.ticket, size: 18, color: Theme.Color.appTextStrong)
                    .frame(width: 38, height: 38)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(package.name)
                        .pantopusTextStyle(.small)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    Text(detail)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .fill(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    )
            )
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("scheduling.bookingLanding.package")
    }

    private var detail: String {
        let sessions = "\(package.sessionsCount) session\(package.sessionsCount == 1 ? "" : "s")"
        return [sessions, price, package.eventType?.name].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }

    /// "$150", "$149.50" or "Free".
    private var price: String {
        guard package.priceCents > 0 else { return "Free" }
        let words = SchedulingMoney.format(cents: package.priceCents, currency: package.currency)
        return words.hasSuffix(".00") ? String(words.dropLast(3)) : words
    }
}
