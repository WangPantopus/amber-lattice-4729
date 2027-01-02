//
//  PantopusMark.swift
//  Pantopus
//
//  Pantopus C / Curl — the waving octopus brand identity.
//  Renders directly from the original vector SVG assets in Assets.xcassets
//  (docs/brand/pantopus-c/):
//    - `.auto`:    Pantopus Red (#F0323B) in light mode (Red on White),
//                  pure white (#FFFFFF) in dark mode (White on Black).
//    - `.reverse`: Pure white (#FFFFFF) for dark or coloured grounds.
//    - `.tile`:    Primary identity tile — white octopus on Pantopus Red (#F0323B).
//    - `.blue`:    Official secondary light variant — Pantopus Blue (#1555FF).
//

import SwiftUI

// MARK: - PantopusMark

/// The Pantopus waving-octopus brand mark sized to fit within `size` × `size` points.
///
/// Labelled for assistive tech by default (it stands alone at most call
/// sites). Where it sits beside a "Pantopus" wordmark it is decorative —
/// `PantopusLockup` renders the official horizontal lockup with one combined
/// accessibility label.
public struct PantopusMark: View {
    /// Colour build for the brand mark.
    public enum Variant {
        /// Red on White in light mode (`#F0323B`); White on Black in dark mode (`#FFFFFF`).
        case auto
        /// Pure white mark (`#FFFFFF`) for dark or coloured grounds.
        case reverse
        /// Primary identity tile: white octopus on Pantopus Red (`#F0323B`).
        case tile
        /// Official secondary light variant: Pantopus Blue (`#1555FF`).
        case blue
    }

    private let size: CGFloat
    private let variant: Variant

    public init(size: CGFloat, variant: Variant = .auto) {
        self.size = size
        self.variant = variant
    }

    public var body: some View {
        Image(assetName, bundle: Theme.bundle)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityElement()
            .accessibilityLabel("Pantopus")
            .accessibilityIdentifier("pantopusMark")
    }

    private var assetName: String {
        switch variant {
        case .auto: "PantopusMark"
        case .reverse: "PantopusMarkWhite"
        case .tile: "PantopusTile"
        case .blue: "PantopusMarkBlue"
        }
    }
}

// MARK: - PantopusLockup

/// The official Pantopus C horizontal lockup (waving octopus + outlined "Pantopus" wordmark)
/// from the Logo Kit. Light mode (`.auto`) renders Red on White; dark mode renders White on Black.
public struct PantopusLockup: View {
    private let size: CGFloat
    private let variant: PantopusMark.Variant

    public init(size: CGFloat, variant: PantopusMark.Variant = .auto) {
        self.size = size
        self.variant = variant
    }

    public var body: some View {
        Image(assetName, bundle: Theme.bundle)
            .resizable()
            .scaledToFit()
            .frame(height: size * 1.12)
            .accessibilityElement()
            .accessibilityLabel("Pantopus")
            .accessibilityIdentifier("pantopusLockup")
    }

    private var assetName: String {
        switch variant {
        case .auto, .tile: "PantopusLogo"
        case .reverse: "PantopusLogoWhite"
        case .blue: "PantopusLogoBlue"
        }
    }
}

// MARK: - Preview

#Preview("Mark — sizes and variants") {
    VStack(spacing: Spacing.s5) {
        HStack(alignment: .bottom, spacing: Spacing.s4) {
            PantopusMark(size: 16)
            PantopusMark(size: 20)
            PantopusMark(size: 28)
            PantopusMark(size: 48)
            PantopusMark(size: 64)
        }
        PantopusMark(size: 96, variant: .tile)
        PantopusLockup(size: 28)
        PantopusLockup(size: 36)
    }
    .padding(Spacing.s5)
    .background(Theme.Color.appBg)
}
