//
//  MyBookingsParts.swift
//  Pantopus
//
//  Two parts of My bookings (`MyBookingsView`): the "Session packages" row it
//  shows in "Orders, bookings & rewards", and the rows it shows while it
//  loads.
//

import SwiftUI

/// Sessions bought ahead and not used up: how many are left, opening them.
struct SessionPackagesRow: View {
    let left: Int
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.package, size: 18, strokeWidth: 2, color: Theme.Color.primary600)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Session packages")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(left == 1 ? "1 session left" : "\(left) sessions left")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("activityHub.packages")
    }
}

/// Two bookings still to come under the bar of their heading.
struct MyBookingsLoadingGroup: View {
    let overlineWidth: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: overlineWidth, height: 9)
            ForEach(0..<2, id: \.self) { _ in row }
        }
    }

    private var row: some View {
        HStack(spacing: 11) {
            Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 42, height: 42)
            VStack(alignment: .leading, spacing: 7) {
                Shimmer(width: 120, height: 11)
                Shimmer(width: 160, height: 9)
            }
            Spacer(minLength: Spacing.s2)
            Shimmer(width: 54, height: 16)
        }
        .padding(.horizontal, 13)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .edgeShadow(.sm)
    }
}
