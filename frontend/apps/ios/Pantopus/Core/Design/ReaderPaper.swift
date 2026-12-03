//
//  ReaderPaper.swift
//  Pantopus
//
//  The Story Reader's paper (Around you Magazine, founder 2026-12-02): Light,
//  Warm Sepia or Dark Ink, chosen in the reader's Aa sheet and kept on this
//  device. These are reader-only tokens from the approved design
//  (`around-you-designs.html`, `.p-theme-light/-sepia/-dark`): the light
//  paper is Pantopus's own light palette, the sepia and dark-ink papers are
//  the design's. They colour the reader surface only; the magazine follows
//  the app's theme.
//

import SwiftUI

/// The reader's paper and the ink on it.
public enum ReaderPaper: String, CaseIterable, Identifiable, Sendable {
    case light
    case sepia
    case dark

    public var id: String {
        rawValue
    }

    /// The paper's name in the Aa sheet.
    public var label: String {
        switch self {
        case .light: "Light"
        case .sepia: "Warm Sepia"
        case .dark: "Dark Ink"
        }
    }

    /// The system appearance the paper reads as: what controls drawn by the system and shared components follow.
    public var colorScheme: ColorScheme {
        self == .dark ? .dark : .light
    }

    /// The paper that follows the app's theme until the person picks one.
    public static func following(_ scheme: ColorScheme) -> ReaderPaper {
        scheme == .dark ? .dark : .light
    }

    public var ink: ReaderInk {
        switch self {
        case .light: .light
        case .sepia: .sepia
        case .dark: .darkInk
        }
    }
}

/// The colours of one paper.
public struct ReaderInk: Sendable {
    /// Behind the page (the reader's chrome sits on `surface`).
    public let background: Color
    public let surface: Color
    public let surfaceRaised: Color
    public let surfaceSunken: Color
    public let border: Color
    public let borderSubtle: Color
    /// Headlines.
    public let text: Color
    /// Body copy.
    public let textStrong: Color
    public let textSecondary: Color
    public let textMuted: Color
    /// Links, citations, the topic pill.
    public let primary: Color
    public let primaryTint: Color
    public let primaryTintStrong: Color
    /// Filled buttons (Repost with your words, Reply).
    public let primaryFill: Color
    public let emerald: Color
    public let emeraldTint: Color
    public let amber: Color
    public let amberTint: Color
    public let amberBorder: Color
    public let red: Color
    public let redTint: Color
    /// "In 15 Seconds" and the waiting brief.
    public let briefBox: Color
    public let briefBorder: Color

    static let light = ReaderInk(
        background: hex(0xF6F7F9),
        surface: hex(0xFFFFFF),
        surfaceRaised: hex(0xF9FAFB),
        surfaceSunken: hex(0xF1F4F8),
        border: hex(0xE5E7EB),
        borderSubtle: hex(0xEEF0F4),
        text: hex(0x111827),
        textStrong: hex(0x374151),
        textSecondary: hex(0x4E5563),
        textMuted: hex(0x5F6775),
        primary: hex(0x0369A1),
        primaryTint: hex(0xF0F9FF),
        primaryTintStrong: hex(0xE0F2FE),
        primaryFill: hex(0x0369A1),
        emerald: hex(0x047857),
        emeraldTint: hex(0xECFDF5),
        amber: hex(0xB45309),
        amberTint: hex(0xFFFBEB),
        amberBorder: hex(0xFDE68A),
        red: hex(0xB91C1C),
        redTint: hex(0xFEF2F2),
        briefBox: hex(0xF4F8FC),
        briefBorder: hex(0xCFE3F5)
    )

    static let sepia = ReaderInk(
        background: hex(0xF4EDE0),
        surface: hex(0xFAF6EE),
        surfaceRaised: hex(0xF5EFE3),
        surfaceSunken: hex(0xECE3D1),
        border: hex(0xE2D6C0),
        borderSubtle: hex(0xEAE0CE),
        text: hex(0x231D15),
        textStrong: hex(0x3C3226),
        textSecondary: hex(0x5A4E3F),
        textMuted: hex(0x706250),
        primary: hex(0x0369A1),
        primaryTint: hex(0xEAEFF3),
        primaryTintStrong: hex(0xDCE6EE),
        primaryFill: hex(0x0369A1),
        emerald: hex(0x047857),
        emeraldTint: hex(0xE5F0EA),
        amber: hex(0x9A4809),
        amberTint: hex(0xF6E9D0),
        amberBorder: hex(0xE5C78F),
        red: hex(0x991B1B),
        redTint: hex(0xF5E2DF),
        briefBox: hex(0xF2EADB),
        briefBorder: hex(0xDECFAF)
    )

    static let darkInk = ReaderInk(
        background: hex(0x080E16),
        surface: hex(0x0F1724),
        surfaceRaised: hex(0x152033),
        surfaceSunken: hex(0x0B121D),
        border: hex(0x223047),
        borderSubtle: hex(0x1A263A),
        text: hex(0xF1F5F9),
        textStrong: hex(0xDCE4F0),
        textSecondary: hex(0xA7B5C9),
        textMuted: hex(0x8494AB),
        primary: hex(0x38BDF8),
        primaryTint: hex(0x0D253D),
        primaryTintStrong: hex(0x133454),
        primaryFill: hex(0x0284C7),
        emerald: hex(0x34D399),
        emeraldTint: hex(0x0B2A22),
        amber: hex(0xFBBF24),
        amberTint: hex(0x2B1F0A),
        amberBorder: hex(0x593D10),
        red: hex(0xF87171),
        redTint: hex(0x2C1216),
        briefBox: hex(0x122136),
        briefBorder: hex(0x1E3A5F)
    )

    private static func hex(_ value: UInt32) -> Color {
        Color(
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}

/// The masthead hero's ink: the design's deep-blue gradient, the same on every paper.
public enum ReaderMasthead {
    public static let gradient = LinearGradient(
        colors: [
            Color(red: 0x0C / 255, green: 0x4A / 255, blue: 0x6E / 255),
            Color(red: 0x0F / 255, green: 0x29 / 255, blue: 0x42 / 255),
            Color(red: 0x17 / 255, green: 0x25 / 255, blue: 0x54 / 255)
        ],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
    public static let eyebrow = Color(red: 0x7D / 255, green: 0xD3 / 255, blue: 0xFC / 255)
    public static let caption = Color(red: 0xF1 / 255, green: 0xF5 / 255, blue: 0xF9 / 255).opacity(0.88)
    public static let callout = Color.white
    /// The label over a map hero ("Columbia Way & Grant St"): white on ink.
    public static let mapLabelBackground = Color(red: 15 / 255, green: 23 / 255, blue: 42 / 255).opacity(0.78)
}
