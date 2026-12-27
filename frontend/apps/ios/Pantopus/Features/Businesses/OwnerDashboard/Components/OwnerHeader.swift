//
//  OwnerHeader.swift
//  Pantopus
//
//  A10.7 — the owner / edit frame's chrome above the scroll body:
//    · `OwnerTopBar`   — "Business" + violet "Owner view" eyebrow + chart /
//                        settings actions.
//    · `OwnerLiveBar`  — live-status dot + "Edited …" meta + a "View as
//                        neighbor" eye button that flips into preview mode.
//    · `OwnerHeaderBanner` — the `BizBannerHeader` look with edit fabs
//                        overlaid (camera on the banner, pencil on the logo,
//                        pencil beside the name), each opening Edit Business
//                        Page.
//
//  Business violet throughout. Design reference:
//  `docs/designs/A10/business-owner-frames.jsx` (OwnerTopBar / OwnerLiveBar /
//  OwnerHeader).
//

import SwiftUI

// MARK: - Top bar

@MainActor
struct OwnerTopBar: View {
    let onBack: @MainActor () -> Void
    /// Business Mode's Home: ☰ in place of Back (NAV-7).
    @Environment(\.ownerIsTabRoot) private var isTabRoot
    /// Nil hides the Insights action (no native Insights screen yet).
    var onOpenInsights: (@MainActor () -> Void)?
    /// Wave E — the staff coupon scanner; nil (the switch is off, or the member doesn't serve customers) hides it.
    var onScanCoupon: (@MainActor () -> Void)?
    let onOpenSettings: @MainActor () -> Void
    var canEdit = false
    var roleLabel = "BUSINESS"

    var body: some View {
        HStack(spacing: Spacing.s0) {
            if isTabRoot {
                NavigationMenuButton(accessibilityIdentifier: "business.businessHome.menu")
            } else {
                iconButton(.chevronLeft, label: "Back", action: onBack)
            }
            VStack(spacing: 1) {
                Text("Business")
                    .font(.system(size: 14, weight: .semibold))
                    .tracking(-0.15)
                    .foregroundStyle(Theme.Color.appText)
                HStack(spacing: 3) {
                    Icon(.edit2, size: 9, strokeWidth: 2.5, color: Theme.Color.business)
                    Text(roleLabel)
                        .font(.system(size: 10, weight: .bold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.Color.business)
                }
            }
            .frame(maxWidth: .infinity)
            if let onScanCoupon {
                iconButton(.scanLine, label: "Scan coupon", action: onScanCoupon)
                    .accessibilityIdentifier("businessOwner.scanCoupon")
            }
            if let onOpenInsights {
                iconButton(.barChart3, label: "Insights", action: onOpenInsights)
            }
            iconButton(.slidersHorizontal, label: "Settings", action: onOpenSettings)
                .disabled(!canEdit)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
        .accessibilityIdentifier("businessOwner.topBar")
    }

    private func iconButton(
        _ icon: PantopusIcon,
        label: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            Icon(icon, size: 19, color: Theme.Color.appText)
                .frame(width: 34, height: 34)
                .pointerClickArea()
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

// MARK: - Live status bar

@MainActor
struct OwnerLiveBar: View {
    let isLive: Bool
    let editedMeta: String
    /// Nil where the dock's Preview, which does the same, is in view with it (a big screen).
    let onPreview: (@MainActor () -> Void)?

    var body: some View {
        HStack(spacing: 7) {
            Circle()
                .fill(isLive ? Theme.Color.success : Theme.Color.appTextMuted)
                .frame(width: 8, height: 8)
            Text(isLive ? "Page is live" : "Draft")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Circle()
                .fill(Theme.Color.appTextMuted)
                .frame(width: 3, height: 3)
            Text(editedMeta)
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s2)
            if let onPreview {
                Button { onPreview() } label: {
                    HStack(spacing: Spacing.s1) {
                        Icon(.eye, size: 13, color: Theme.Color.appText)
                        Text("View as the public")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                    }
                    .padding(.horizontal, 11)
                    .padding(.vertical, 6)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("View as the public")
                .accessibilityIdentifier("businessOwner.viewAsNeighbor")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier("businessOwner.liveBar")
    }
}

// MARK: - Banner header (with edit fabs)

@MainActor
struct OwnerHeaderBanner: View {
    let name: String
    let handle: String
    let locality: String
    let logoIcon: PantopusIcon?
    let status: BizStatusBadge?
    /// "Business · Verified" only for a verified business; otherwise the
    /// "Verification pending" state the My businesses card uses.
    let isVerified: Bool
    var logoImageURL: URL?
    var bannerImageURL: URL?
    /// A card at the head of the page's own column, on a wide window, with more of the picture; elsewhere it runs from
    /// edge to edge over the dashboard.
    var isCard = false
    /// Opens Edit Business Page (shared by the camera / logo / name fabs).
    let onEdit: @MainActor () -> Void

    var body: some View {
        if isCard {
            let card = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
            parts
                .clipShape(card)
                .overlay(card.stroke(Theme.Color.appBorder, lineWidth: 1))
                .accessibilityIdentifier("businessOwner.header")
        } else {
            parts
                .overlay(alignment: .bottom) {
                    Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
                }
                .accessibilityIdentifier("businessOwner.header")
        }
    }

    private var parts: some View {
        VStack(spacing: Spacing.s0) {
            banner
            content
        }
        .background(Theme.Color.appSurface)
    }

    /// In a column a picture has nearly its own shape (the editor crops it to 1600 by 700); without one it is only colour.
    private var bannerHeight: CGFloat {
        isCard && bannerImageURL != nil ? 160 : 116
    }

    private var banner: some View {
        LinearGradient(
            colors: [Theme.Color.businessDark, Theme.Color.business],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .frame(height: bannerHeight)
        .overlay { BusinessHeaderImage(url: bannerImageURL) }
        .overlay(
            LinearGradient(
                colors: [Color.black.opacity(0), Color.black.opacity(0.18)],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .overlay(alignment: .topTrailing) {
            EditFab(icon: .camera, diameter: 28, action: onEdit)
                .accessibilityLabel("Edit banner")
                .padding(Spacing.s3)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            logo
                .padding(.top, -34)
                .padding(.bottom, 10)
            nameRow
            metaRow
                .padding(.top, Spacing.s1)
            chipRow
                .padding(.top, 11)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 18)
        .padding(.bottom, Spacing.s4)
    }

    private var logo: some View {
        ZStack(alignment: .bottomTrailing) {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [Theme.Color.business, Theme.Color.businessDark],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: 68, height: 68)
                .overlay(logoMonogram)
                .overlay {
                    BusinessHeaderImage(url: logoImageURL)
                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(Theme.Color.appSurface, lineWidth: 3)
                )
                .shadow(color: Color.black.opacity(0.18), radius: 6, y: 4)
            EditFab(icon: .pencil, diameter: 24, action: onEdit)
                .accessibilityLabel("Edit logo")
                .offset(x: 6, y: 6)
        }
    }

    @ViewBuilder private var logoMonogram: some View {
        if let logoIcon {
            Icon(logoIcon, size: 30, strokeWidth: 2, color: Theme.Color.appTextInverse)
        } else {
            Text(resolvedInitials)
                .font(.system(size: 26, weight: .black))
                .tracking(-0.5)
                .foregroundStyle(Theme.Color.appTextInverse)
        }
    }

    private var nameRow: some View {
        Button { onEdit() } label: {
            HStack(spacing: 7) {
                Text(name)
                    .font(.system(size: 20, weight: .heavy))
                    .tracking(-0.5)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                Icon(.pencil, size: 14, color: Theme.Color.business)
            }
            .pointerHighlight(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Edit name, \(name)")
    }

    private var metaRow: some View {
        HStack(spacing: Spacing.s2) {
            Text(handle)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInkStrong)
            // A business without a location yet shows no pin with nothing beside it.
            if !locality.isEmpty {
                Circle().fill(Theme.Color.appTextMuted).frame(width: 3, height: 3)
                HStack(spacing: 3) {
                    Icon(.mapPin, size: 11, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                    Text(locality)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
    }

    private var chipRow: some View {
        HStack(spacing: 6) {
            if isVerified {
                chip(
                    icon: .shieldCheck,
                    dot: nil,
                    text: "Business · Verified",
                    background: Theme.Color.businessBg,
                    foreground: Theme.Color.businessInk
                )
            } else {
                chip(
                    icon: .hourglass,
                    dot: nil,
                    text: "Verification pending",
                    background: Theme.Color.warningBg,
                    foreground: Theme.Color.warning
                )
            }
            if let status {
                chip(
                    icon: nil,
                    dot: status.foreground,
                    text: status.label,
                    background: status.background,
                    foreground: status.foreground
                )
            }
        }
    }

    private func chip(
        icon: PantopusIcon?,
        dot: Color?,
        text: String,
        background: Color,
        foreground: Color
    ) -> some View {
        HStack(spacing: Spacing.s1) {
            if let dot {
                Circle().fill(dot).frame(width: 6, height: 6)
            }
            if let icon {
                Icon(icon, size: 11, strokeWidth: 2.2, color: foreground)
            }
            Text(text)
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(foreground)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, Spacing.s1)
        .background(background)
        .clipShape(Capsule())
    }

    private var resolvedInitials: String {
        let parts = name.split(separator: " ").prefix(2)
        let derived = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return derived.isEmpty ? "?" : derived
    }
}

// MARK: - Edit fab

/// A frosted dark circular edit affordance overlaid on the banner / logo.
@MainActor
private struct EditFab: View {
    let icon: PantopusIcon
    let diameter: CGFloat
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: {
            Icon(icon, size: diameter * 0.5, color: Theme.Color.appTextInverse)
                .frame(width: diameter, height: diameter)
                .background(Theme.Color.appText.opacity(0.55), in: Circle())
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .overlay(
                    Circle().stroke(Theme.Color.appTextInverse.opacity(0.9), lineWidth: 1.5)
                )
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
    }
}

#Preview("Owner header chrome") {
    VStack(spacing: Spacing.s0) {
        OwnerTopBar(onBack: {}, onOpenInsights: {}, onOpenSettings: {})
        OwnerLiveBar(isLive: true, editedMeta: "Edited 3d ago") {}
        OwnerHeaderBanner(
            name: "Marlow & Co. Cleaning",
            handle: "@marlowco",
            locality: "Elm Park",
            logoIcon: .sparkles,
            status: .open("Open now"),
            isVerified: true
        ) {}
        Spacer()
    }
    .background(Theme.Color.appBg)
}
