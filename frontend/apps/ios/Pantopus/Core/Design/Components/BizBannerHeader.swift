//
//  BizBannerHeader.swift
//  Pantopus
//
//  Profile header for business surfaces: an identity-tinted cover banner with a
//  rounded logo overlapping its lower edge, the name + handle + locality, a
//  verified disc, and a verified-identity chip beside an optional Open / Closed
//  status chip. Backs A10.6 Business profile (public) and A10.7 owner view.
//
//  Design reference: `docs/designs/A10/business-frames.jsx` (BizHeader) and
//  `docs/new-design-parity-batch2.md` § A10.6.
//
//  Business-violet by default; pass `identity` to retint the banner, logo, and
//  verified chip for personal / home reuse.
//

import SwiftUI
import UIKit

/// Open / Closed (or neutral) status chip shown beside the verified chip.
public struct BizStatusBadge: Hashable, Sendable {
    public enum Tone: Sendable, Hashable {
        case open
        case closed
        case neutral
    }

    public let label: String
    public let tone: Tone

    public init(label: String, tone: Tone) {
        self.label = label
        self.tone = tone
    }

    public static func open(_ label: String) -> BizStatusBadge {
        .init(label: label, tone: .open)
    }

    public static func closed(_ label: String) -> BizStatusBadge {
        .init(label: label, tone: .closed)
    }

    var background: Color {
        switch tone {
        case .open: Theme.Color.successBg
        case .closed: Theme.Color.warningBg
        case .neutral: Theme.Color.appSurfaceSunken
        }
    }

    var foreground: Color {
        switch tone {
        case .open: Theme.Color.success
        case .closed: Theme.Color.warning
        case .neutral: Theme.Color.appTextSecondary
        }
    }
}

/// Cover-banner + overlapping-logo profile header.
///
/// - Parameters:
///   - identity: Banner / logo / verified tint. Defaults to `.business`.
///   - name: Business display name.
///   - handle: `@handle` (rendered in the sky link color); nil on a page still being made, before one is chosen.
///   - locality: Neighbourhood / city, shown with a map-pin glyph; nil on a page still being made, before it has one.
///   - logoInitials: Logo monogram. Falls back to initials derived from `name`.
///   - logoIcon: Optional glyph rendered in the logo instead of initials.
///   - verified: Shows the logo verified disc + "· Verified" chip suffix.
///   - chipIcon: Icon on the identity chip; `nil` shows the label alone.
///   - status: Optional Open / Closed chip.
///   - topInset: Height of the status bar the banner runs under; the banner grows by it so the logo stays below
///     controls floating over the banner.
///   - wide: On a page wide enough for two columns, the name beside a larger logo. Nil everywhere else.
@MainActor
public struct BizBannerHeader: View {
    /// A page wide enough for two columns: a taller banner, the margin of the columns under it, and room kept clear at the
    /// trailing end of what stands under the banner, for what the page lays there (its numbers).
    public struct Wide: Hashable, Sendable {
        public let bannerHeight: CGFloat
        public let margin: CGFloat
        public let trailingRoom: CGFloat

        public init(bannerHeight: CGFloat, margin: CGFloat, trailingRoom: CGFloat) {
            self.bannerHeight = bannerHeight
            self.margin = margin
            self.trailingRoom = trailingRoom
        }
    }

    private let identity: IdentityPillar
    private let name: String
    private let handle: String?
    private let locality: String?
    private let logoInitials: String?
    private let logoIcon: PantopusIcon?
    private let logoImageURL: URL?
    /// A logo picked and not uploaded yet (a page still being made).
    private let logoImage: UIImage?
    private let bannerImageURL: URL?
    private let verified: Bool
    private let status: BizStatusBadge?
    /// Icon on the identity chip. Callers showing an unverified business
    /// pass `nil`: the shield reads as a verification mark.
    private let chipIcon: PantopusIcon?
    private let topInset: CGFloat
    private let wide: Wide?
    private let shopCoverHeight: CGFloat?

    public init(
        identity: IdentityPillar = .business,
        name: String,
        handle: String?,
        locality: String?,
        logoInitials: String? = nil,
        logoIcon: PantopusIcon? = nil,
        logoImageURL: URL? = nil,
        logoImage: UIImage? = nil,
        bannerImageURL: URL? = nil,
        verified: Bool = true,
        status: BizStatusBadge? = nil,
        chipIcon: PantopusIcon? = .shieldCheck,
        topInset: CGFloat = 0,
        wide: Wide? = nil,
        shopCoverHeight: CGFloat? = nil
    ) {
        self.identity = identity
        self.name = name
        self.handle = handle
        self.locality = locality
        self.logoInitials = logoInitials
        self.logoIcon = logoIcon
        self.logoImageURL = logoImageURL
        self.logoImage = logoImage
        self.bannerImageURL = bannerImageURL
        self.verified = verified
        self.status = status
        self.chipIcon = chipIcon
        self.topInset = topInset
        self.wide = wide
        self.shopCoverHeight = shopCoverHeight
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            banner
            content
        }
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(height: 1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityIdentifier("bizBannerHeader")
    }

    private var banner: some View {
        LinearGradient(
            colors: [identity.deepColor, identity.color],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .frame(height: shopCoverHeight.map { max($0, topInset + 100) } ?? ((wide?.bannerHeight ?? 116) + topInset))
        .overlay { BusinessHeaderImage(url: bannerImageURL) }
        .overlay(
            LinearGradient(
                colors: [Color.black.opacity(0), Color.black.opacity(0.18)],
                startPoint: .top,
                endPoint: .bottom
            )
        )
    }

    private var content: some View {
        let layout = wide == nil
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s0))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s4))
        return layout {
            logo
                .padding(.top, -logoSize / 2)
                .padding(.bottom, wide == nil ? 10 : 0)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(name)
                    .font(nameFont)
                    .tracking(-0.5)
                    .foregroundStyle(Theme.Color.appText)
                metaRow
                    .padding(.top, Spacing.s1)
                chipRow
                    .padding(.top, 11)
            }
            .padding(.top, wide == nil ? 0 : Spacing.s3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, wide?.margin ?? 18)
        .padding(.trailing, wide?.trailingRoom ?? 18)
        .padding(.bottom, Spacing.s4)
    }

    private var nameFont: Font {
        if shopCoverHeight != nil { return .system(size: 26, weight: .bold) }
        return .system(size: wide == nil ? 20 : 24, weight: .heavy)
    }

    /// Half of it stands over the banner.
    private var logoSize: CGFloat {
        shopCoverHeight == nil ? (wide == nil ? 68 : 96) : 76
    }

    private var logoCorner: CGFloat {
        wide == nil || shopCoverHeight != nil ? 18 : 24
    }

    private var logo: some View {
        ZStack(alignment: .bottomTrailing) {
            RoundedRectangle(cornerRadius: logoCorner, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [identity.color, identity.deepColor],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: logoSize, height: logoSize)
                .overlay(logoMonogram)
                .overlay {
                    BusinessHeaderImage(url: logoImageURL)
                        .clipShape(RoundedRectangle(cornerRadius: logoCorner, style: .continuous))
                }
                .overlay {
                    if let logoImage {
                        Image(uiImage: logoImage)
                            .resizable()
                            .scaledToFill()
                            .frame(width: logoSize, height: logoSize)
                            .clipShape(RoundedRectangle(cornerRadius: logoCorner, style: .continuous))
                    }
                }
                .overlay(
                    RoundedRectangle(cornerRadius: logoCorner, style: .continuous)
                        .stroke(Theme.Color.appSurface, lineWidth: 3)
                )
                .shadow(color: Color.black.opacity(0.18), radius: 6, y: 4)

            if verified {
                VerifiedBadge(size: 18, tint: identity.color)
                    .offset(x: 3, y: 3)
            }
        }
    }

    @ViewBuilder private var logoMonogram: some View {
        if let logoIcon {
            Icon(logoIcon, size: wide == nil ? 30 : 42, strokeWidth: 2, color: Theme.Color.appTextInverse)
        } else {
            Text(resolvedInitials)
                .font(.system(size: wide == nil ? 26 : 36, weight: .black))
                .tracking(-0.5)
                .foregroundStyle(Theme.Color.appTextInverse)
        }
    }

    @ViewBuilder private var metaRow: some View {
        if handle != nil || locality != nil {
            HStack(spacing: Spacing.s2) {
                if let handle {
                    Text(handle)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                }
                if handle != nil, locality != nil {
                    Circle()
                        .fill(Theme.Color.appTextMuted)
                        .frame(width: 3, height: 3)
                }
                if let locality {
                    HStack(spacing: 3) {
                        Icon(.mapPin, size: 11, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        Text(locality)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
        }
    }

    @ViewBuilder private var chipRow: some View {
        if wide == nil {
            HStack(spacing: 6) { chips }
        } else {
            // Under each other where the numbers or the Duo's fold leave them no room beside each other.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) { chips }
                VStack(alignment: .leading, spacing: 6) { chips }
            }
        }
    }

    @ViewBuilder private var chips: some View {
        verifiedChip
        if let status {
            statusChip(status)
        }
    }

    private var verifiedChip: some View {
        chip(
            icon: chipIcon,
            dot: nil,
            text: verified ? "\(identity.displayName) · Verified" : identity.displayName,
            background: identity.backgroundColor,
            foreground: identity.chipInk
        )
    }

    private func statusChip(_ status: BizStatusBadge) -> some View {
        chip(
            icon: nil,
            dot: status.foreground,
            text: status.label,
            background: status.background,
            foreground: status.foreground
        )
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
        if let logoInitials, !logoInitials.isEmpty { return logoInitials }
        let parts = name.split(separator: " ").prefix(2)
        let derived = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return derived.isEmpty ? "?" : derived
    }

    private var accessibilityLabel: String {
        var label = "\(name), \(identity.displayName)"
        if verified { label += ", verified" }
        if let locality { label += ", \(locality)" }
        if let status { label += ", \(status.label)" }
        return label
    }
}

// MARK: - Identity helpers (file-private)

private extension IdentityPillar {
    /// Dark gradient stop for the banner / logo, paired with `color`.
    var deepColor: Color {
        switch self {
        case .personal: Theme.Color.primary800
        case .home: Theme.Color.homeDark
        case .business: Theme.Color.businessDark
        }
    }

    /// The identity chip's label: the deep stop in light, as before. In dark the deep stop stays dark
    /// and sinks into the dark tint (Business measured 1.9:1), so the chip takes the pillar's label
    /// ink, which lightens there.
    var chipInk: Color {
        let light = UIColor(deepColor)
        let dark = UIColor(color)
        return Color(uiColor: UIColor { traits in
            (traits.userInterfaceStyle == .dark ? dark : light).resolvedColor(with: traits)
        })
    }

    var displayName: String {
        switch self {
        case .personal: "Personal"
        case .home: "Home"
        case .business: "Business"
        }
    }
}

/// Render stored business artwork inside the existing header bounds. The
/// underlying gradient/monogram remains visible for missing or failed images.
@MainActor
struct BusinessHeaderImage: View {
    let url: URL?

    var body: some View {
        GeometryReader { geometry in
            CachedAsyncImage(url: url) { phase in
                if let image = phase.image {
                    image
                        .resizable()
                        .scaledToFill()
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .clipped()
                } else {
                    Color.clear
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

#Preview("BizBannerHeader — open + closed") {
    VStack(spacing: Spacing.s4) {
        BizBannerHeader(
            identity: .business,
            name: "Marlow & Co. Cleaning",
            handle: "@marlowco",
            locality: "Elm Park",
            logoIcon: .sparkles,
            status: .open("Open now")
        )
        BizBannerHeader(
            identity: .business,
            name: "Tide Pool Pet Care",
            handle: "@tidepoolpets",
            locality: "Cedar Heights",
            logoIcon: .pawPrint,
            status: .closed("Closed · opens 8 AM")
        )
    }
    .padding(.vertical, Spacing.s4)
    .background(Theme.Color.appBg)
}
