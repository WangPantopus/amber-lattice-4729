//
//  PlaceComponents.swift
//  Pantopus
//
//  Place — shared product-UI atoms, ported 1:1 from the design kit
//  `reference/address-anchored/place-components.jsx` (+ the `.pl-*`
//  CSS in the compiled screens). Home-green accent, sky CTAs.
//
//  Design-token mapping (design constant → app token):
//    INK → appText · INK2 → appTextStrong
//    MUTE → appTextSecondary · FAINT → appTextMuted
//    BORDER → appBorder · HOME_GREEN → home
//    HOME_GREEN_BG → homeBg · SKY → primary600
//

import SwiftUI

// MARK: - Card container (`.pl-card`)

/// White card surface: 1px border, radius 16, soft shadow.
struct PlaceCardStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.04), radius: 3, x: 0, y: 1)
    }
}

extension View {
    /// `.pl-card` — the Place card surface.
    func placeCard() -> some View {
        modifier(PlaceCardStyle())
    }

    /// The card surface, or none for a row inside a group's own surface.
    @ViewBuilder
    func placeCard(_ on: Bool) -> some View {
        if on { placeCard() } else { self }
    }
}

// MARK: - Icon tile (`IconTile`)

/// Rounded-square section icon. Tones: home (green), muted, sky.
struct PlaceIconTile: View {
    /// `neutral`: a navigation row inside a group (the color stays for status, with its label).
    enum Tone { case home, muted, sky, neutral }

    let icon: PantopusIcon
    var tone: Tone = .home
    var size: CGFloat = 34

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(background)
            Icon(icon, size: (size * 0.56).rounded(), strokeWidth: 2, color: foreground)
        }
        .frame(width: size, height: size)
    }

    private var background: Color {
        switch tone {
        case .home: Theme.Color.homeBg
        case .muted, .neutral: Theme.Color.appSurfaceSunken
        case .sky: Theme.Color.primary100
        }
    }

    private var foreground: Color {
        switch tone {
        case .home: Theme.Color.home
        case .muted: Theme.Color.appTextMuted
        case .sky: Theme.Color.primary600
        case .neutral: Theme.Color.appTextSecondary
        }
    }
}

// MARK: - Chevron

/// Right-pointing affordance chevron (18pt, faint).
struct PlaceChevron: View {
    var size: CGFloat = 18

    var body: some View {
        Icon(.chevronRight, size: size, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
    }
}

// MARK: - Semantic chip (`Chip`)

/// Bordered semantic pill — 12pt semibold, tinted bg/fg/border.
struct PlaceChipModel: Equatable {
    enum Tone { case success, warning, error, sky, neutral }

    var tone: Tone = .neutral
    var text: String
    var icon: PantopusIcon?
}

struct PlaceChip: View {
    let model: PlaceChipModel
    /// The icon alone, for a row with no room for the words; the row reads them
    /// out instead.
    var iconOnly = false

    var body: some View {
        HStack(spacing: 4) {
            if let icon = model.icon {
                Icon(icon, size: 13, strokeWidth: 2.25, color: foreground)
            }
            if !iconOnly || model.icon == nil {
                Text(model.text)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
            }
        }
        .foregroundStyle(foreground)
        .padding(.leading, model.icon != nil ? 7 : 9)
        .padding(.trailing, iconOnly && model.icon != nil ? 7 : 9)
        .padding(.vertical, 3)
        .background(background)
        .clipShape(Capsule())
        .overlay(Capsule().strokeBorder(border, lineWidth: 1))
    }

    private var background: Color {
        switch model.tone {
        case .success: Theme.Color.successBg
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        case .sky: Theme.Color.infoBg
        case .neutral: Theme.Color.appSurfaceSunken
        }
    }

    private var foreground: Color {
        switch model.tone {
        case .success: Theme.Color.success
        case .warning: Theme.Color.warning
        case .error: Theme.Color.error
        case .sky: Theme.Color.primary700
        case .neutral: Theme.Color.appTextSecondary
        }
    }

    private var border: Color {
        switch model.tone {
        case .success: Theme.Color.successLight
        case .warning: Theme.Color.warningLight
        case .error: Theme.Color.errorLight
        case .sky: Theme.Color.primary200
        case .neutral: Theme.Color.appBorder
        }
    }
}

// MARK: - Sky text button (`TextButton`)

/// Verbs-first sky CTA — 14pt semibold, optional trailing arrow.
struct PlaceTextButton: View {
    let title: String
    var arrow: Bool = true
    /// The room the line takes (44 pt where it stands on its own). Without it the tap area alone is 44 pt tall.
    var minHeight: CGFloat = 0
    var action: () -> Void = {}

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Text(title)
                    .font(.system(size: 14, weight: .semibold))
                if arrow {
                    Icon(.arrowRight, size: 15, strokeWidth: 2.25, color: Theme.Color.primaryInk)
                }
            }
            .foregroundStyle(Theme.Color.primaryInk)
            .frame(minHeight: minHeight)
            .contentShape(Rectangle())
            .pointerHighlightsWords()
            .hitArea(vertical: minHeight < 44 ? 14 : 0)
        }
        .buttonStyle(.plain)
    }
}

// MARK: - The iPad's pointer

extension View {
    /// A card, or the same card drawn as a bare row in a group, that answers the pointer only while it opens something.
    @ViewBuilder
    func placeCardHover(opens: Bool, isCard: Bool, cornerRadius: CGFloat = Radii.xl) -> some View {
        if !opens {
            self
        } else if isCard {
            pointerCardHover(cornerRadius: cornerRadius)
        } else {
            pointerTextRowHover()
        }
    }
}

// MARK: - Notifications bell

/// The header bell: a 48pt target with a 20pt icon, and the Hub bell's red dot while anything is unread.
struct PlaceBellButton: View {
    let unreadCount: Int
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Icon(.bell, size: 20, color: Theme.Color.appText)
                .overlay(alignment: .topTrailing) {
                    if unreadCount > 0 {
                        Circle()
                            .fill(Theme.Color.errorSolid)
                            .frame(width: 8, height: 8)
                            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    }
                }
                .frame(width: Spacing.s12, height: Spacing.s12)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Notifications")
        .accessibilityValue(unreadCount > 0 ? "\(unreadCount) unread" : "")
        .accessibilityIdentifier("place.notifications")
    }
}

// MARK: - Shimmer skeleton (`Skel` / `.pl-skel`)

/// Shimmering placeholder bar. Static under Reduce Motion.
struct PlaceSkeleton: View {
    var width: CGFloat?
    var widthFraction: CGFloat?
    var height: CGFloat = 12
    var radius: CGFloat = 6

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var phase: CGFloat = -1

    var body: some View {
        GeometryReader { proxy in
            let resolvedWidth = width ?? (widthFraction.map { proxy.size.width * $0 } ?? proxy.size.width)
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .frame(width: resolvedWidth, height: height)
                .overlay(
                    RoundedRectangle(cornerRadius: radius, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [.clear, Theme.Color.appSurface.opacity(0.65), .clear],
                                startPoint: .leading,
                                endPoint: .trailing
                            )
                        )
                        .frame(width: resolvedWidth, height: height)
                        .offset(x: phase * resolvedWidth)
                        .clipped()
                )
                .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        }
        .frame(height: height)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.linear(duration: 1.5).repeatForever(autoreverses: false)) {
                phase = 1
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Group label (`GroupLabel`)

/// Uppercase overline above a card group.
struct PlaceGroupLabel: View {
    let text: String

    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .bold))
            .kerning(0.88)
            .foregroundStyle(Theme.Color.appTextMuted)
            .padding(.horizontal, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Density dots (`DensityDots`)

/// Four-dot activity meter — filled dots = bucket level, never a count.
struct PlaceDensityDots: View {
    let level: Int

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<4, id: \.self) { index in
                Circle()
                    .fill(index < level ? Theme.Color.home : Theme.Color.appBorder)
                    .frame(width: 8, height: 8)
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Previews

#Preview("Place atoms") {
    ScrollView {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            PlaceGroupLabel(text: "Atoms")
            HStack(spacing: Spacing.s3) {
                PlaceIconTile(icon: .wind, tone: .home)
                PlaceIconTile(icon: .lock, tone: .muted)
                PlaceIconTile(icon: .mapPin, tone: .sky)
                PlaceChevron()
            }
            HStack(spacing: Spacing.s2) {
                PlaceChip(model: PlaceChipModel(tone: .success, text: "All clear", icon: .check))
                PlaceChip(model: PlaceChipModel(tone: .warning, text: "Air quality", icon: .wind))
                PlaceChip(model: PlaceChipModel(tone: .sky, text: "Verified"))
                PlaceChip(model: PlaceChipModel(tone: .neutral, text: "Current"))
            }
            PlaceTextButton(title: "Be one of the first to verify on your block")
            PlaceSkeleton(widthFraction: 0.62, height: 15)
            PlaceSkeleton(widthFraction: 0.84, height: 12)
            PlaceDensityDots(level: 2)
        }
        .padding(Spacing.s4)
    }
    .background(Theme.Color.appBg)
}
