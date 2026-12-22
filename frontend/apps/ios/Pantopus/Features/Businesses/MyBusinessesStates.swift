//
//  MyBusinessesStates.swift
//  Pantopus
//
//  A08 — non-loaded states for My businesses: the setup empty state,
//  the loading skeleton, and the error view. Split out of
//  MyBusinessesView.swift to keep each file under the 500-line limit.
//

import SwiftUI

// MARK: - Empty state

struct MyBusinessesEmptyView: View {
    let onCreate: @Sendable () -> Void
    let onClaim: @Sendable () -> Void
    /// The page's height: on a big screen the few lines stand in its middle.
    @State private var height: CGFloat = 0

    private struct Proof: Identifiable {
        var id: String {
            title
        }

        let icon: PantopusIcon
        let title: String
        let sub: String
    }

    private let proofs: [Proof] = [
        Proof(icon: .idCard, title: "Business profile", sub: "Start with a category and business name"),
        Proof(icon: .fileText, title: "Business details", sub: "Add your description and contact details"),
        Proof(icon: .check, title: "Review your page", sub: "Check your details before publishing")
    ]

    var body: some View {
        ScrollView {
            // On a wide iPad window the Create card sits beside the proof points; elsewhere one column, in this order.
            WideColumns {
                hero
                    .placeColumn(.leading, order: 0)
                VStack(spacing: Spacing.s1) {
                    ForEach(proofs) { proof in
                        proofRow(proof)
                    }
                }
                .padding(.bottom, Spacing.s5)
                .placeColumn(.trailing, order: 1)
                actions
                    .placeColumn(.leading, order: 2)
            }
            // The light page stays in the reading column (no wideColumnsScreen): two ~380 pt columns, not two halves
            // of a 13" window.
            .wideColumnsMargins(Spacing.s6)
            .padding(.vertical, Spacing.s10)
            .frame(maxWidth: .infinity)
            // Half folded like a book, the page keeps to the larger side of the fold instead of centering its
            // Create button on the crease.
            .besideFold()
            .frame(minHeight: WideLayout.isBigScreen ? height : nil)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .accessibilityIdentifier("myBusinessesEmpty")
    }

    private var hero: some View {
        VStack(spacing: Spacing.s0) {
            disc
                .padding(.bottom, Spacing.s5)
            Text("Create your first business page")
                .pantopusTextStyle(.h3)
                .multilineTextAlignment(.center)
                .foregroundStyle(Theme.Color.appText)
                .padding(.bottom, Spacing.s2)
            Text(
                "Start with a category and profile details. "
                    + "Creating a page does not verify the business."
            )
            .font(.system(size: 13))
            .multilineTextAlignment(.center)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .padding(.bottom, Spacing.s5)
        }
        .frame(maxWidth: .infinity)
    }

    private var actions: some View {
        VStack(spacing: Spacing.s0) {
            Button { onCreate() } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.building2, size: 16, color: Theme.Color.appTextInverse)
                    Text("Create a business")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.vertical, Spacing.s3)
                .background(
                    LinearGradient(
                        colors: [Theme.Color.business, Theme.Color.businessDark],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pantopusShadow(WizardIdentity.business.ctaShadow)
                .pointerLift()
            }
            .buttonStyle(.plain)
            .padding(.bottom, Spacing.s2)
            .accessibilityIdentifier("myBusinessesCreate")

            // Launch cut #6 (Business directory): claiming goes through the
            // business directory, which is hidden; Create stays.
            if LaunchFeatures.businessDirectory {
                Button { onClaim() } label: {
                    HStack(spacing: Spacing.s1) {
                        Text("Already listed? Claim an existing page")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Icon(.arrowUpRight, size: 12, color: Theme.Color.appTextSecondary)
                    }
                    .pointerHighlight(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("myBusinessesClaim")
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var disc: some View {
        ZStack(alignment: .bottomTrailing) {
            Icon(.building2, size: 40, strokeWidth: 1.7, color: Theme.Color.business)
                .frame(width: 96, height: 96)
                .background(Circle().fill(Theme.Color.businessBg))
            Icon(.check, size: 16, strokeWidth: 3, color: Theme.Color.appTextInverse)
                .frame(width: 30, height: 30)
                .background(Circle().fill(Theme.Color.businessSolid))
                .overlay(Circle().strokeBorder(Theme.Color.appSurface, lineWidth: 2))
        }
    }

    private func proofRow(_ proof: Proof) -> some View {
        Button { onCreate() } label: {
            HStack(spacing: Spacing.s3) {
                Icon(proof.icon, size: 16, color: Theme.Color.business)
                    .frame(width: 32, height: 32)
                    .background(Theme.Color.businessBg)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(proof.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(proof.sub)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                }
                Spacer(minLength: 0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerCardHover()
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Loading + error

struct MyBusinessesSkeleton: View {
    var body: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                Shimmer(width: nil, height: 60, cornerRadius: Radii.lg)
                // The loaded cards' grid: one a row on every iPhone, side by side where two of them fit.
                FoldClearGrid(phone: 1, minimum: MyBusinessesPage.narrowestCard, spacing: Spacing.s3) {
                    ForEach(0..<(WideLayout.isBigScreen ? 2 : 3), id: \.self) { _ in
                        VStack(alignment: .leading, spacing: Spacing.s3) {
                            HStack(spacing: Spacing.s3) {
                                Shimmer(width: 56, height: 56, cornerRadius: Radii.xl)
                                VStack(alignment: .leading, spacing: Spacing.s1) {
                                    Shimmer(width: 160, height: 14)
                                    Shimmer(width: 120, height: 11)
                                    Shimmer(width: 90, height: 18, cornerRadius: Radii.pill)
                                }
                                Spacer()
                            }
                            Shimmer(width: nil, height: 44, cornerRadius: Radii.md)
                        }
                        .padding(Spacing.s3)
                        .background(Theme.Color.appSurface)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                                .stroke(Theme.Color.appBorder, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                    }
                }
            }
            .modifier(MyBusinessesPage(cards: 2))
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
        }
    }
}

struct MyBusinessesErrorView: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load your businesses")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            PrimaryButton(title: "Try again") { await MainActor.run { retry() } }
                .frame(maxWidth: 240)
        }
        .padding(Spacing.s6)
        // Half folded like a book, beside the fold instead of on the crease.
        .centeredClearOfFold()
    }
}
