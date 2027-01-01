//
//  WallPalette.swift
//  Pantopus
//
//  Illustration colours for "On Maria's wall" on a profile: plaster, the brass
//  picture rail, frames, paper and lamp light, in the light of the person's
//  city (`SkyPalette.Phase`). The wall dims in dark mode; what is on paper (a
//  mat, a letter, a label) keeps its colours, as paper does.
//
//  Kept here, like `SkyPalette`, so no hex literal reaches `Features/**`. The
//  values are the web's (`wall.module.css`) and Android's `WallPalette.kt`.
//

import SwiftUI

public enum WallPalette {
    /// One wall in one light.
    public struct Wall: Sendable {
        public let paint: SkyRGB
        /// The title and the owner's note, on the plaster.
        public let ink: SkyRGB
        public let rail: SkyRGB
        public let shade: SkyRGB
        /// Which way shadows fall.
        public let fall: CGSize
    }

    public static func wall(_ light: SkyPalette.Phase, dark: Bool) -> Wall {
        switch light {
        case .day:
            Wall(
                paint: SkyRGB(dark ? 0x37332D : 0xE9E3D8),
                ink: SkyRGB(dark ? 0xE6DFD2 : 0x4B4237),
                rail: SkyRGB(dark ? 0x8A7655 : 0xA5906F),
                shade: dark ? SkyPalette.black : SkyRGB(0x3C2C1A),
                fall: CGSize(width: 7, height: 12)
            )
        case .dawn:
            Wall(
                paint: SkyRGB(dark ? 0x453631 : 0xECD9CB),
                ink: SkyRGB(dark ? 0xF0DFD4 : 0x5B4237),
                rail: SkyRGB(dark ? 0x9A7560 : 0xB0876D),
                shade: dark ? SkyPalette.black : SkyRGB(0x603026),
                fall: CGSize(width: 13, height: 7)
            )
        case .dusk:
            Wall(
                paint: SkyRGB(dark ? 0x4A2C22 : 0xA0674C),
                ink: SkyRGB(dark ? 0xF6E2D2 : 0xFFF1E3),
                rail: SkyRGB(dark ? 0xA9774F : 0xD9A777),
                shade: dark ? SkyPalette.black : SkyRGB(0x2C100E),
                fall: CGSize(width: -13, height: 9)
            )
        case .night:
            Wall(
                paint: SkyRGB(0x18202F),
                ink: SkyRGB(0xD9DEEA),
                rail: SkyRGB(0x7A6545),
                shade: SkyPalette.black,
                fall: CGSize(width: 0, height: 14)
            )
        }
    }

    // Light on the plaster.
    public static let windowLight = SkyRGB(0xFFFCF0)
    public static let dayGlow = SkyRGB(0xFFFDF6)
    public static let dayGlowDark = SkyRGB(0xFFF4DE)
    public static let dayFoot = SkyRGB(0x5A462D)
    public static let dawnGlow = SkyRGB(0xFFF0DC)
    public static let dawnTop = SkyRGB(0xD6A0A0)
    public static let dawnFoot = SkyRGB(0x6E3C32)
    public static let duskGlow = SkyRGB(0xFFBE78)
    public static let duskTop = SkyRGB(0x3C1C2C)
    public static let duskFoot = SkyRGB(0x281012)
    public static let nightTop = SkyRGB(0x0F1522)
    public static let nightFoot = SkyRGB(0x0B101B)
    public static let lamp = SkyRGB(0xFFC470)
    public static let lampGlow = SkyRGB(0xFFD68C)

    // Frames: solid wood (Seen) and brass (Signed); the lamp and the pin are brass too.
    public static let wood: [Gradient.Stop] = [
        .init(color: SkyRGB(0x3A322C).color, location: 0),
        .init(color: SkyRGB(0x14100D).color, location: 0.42),
        .init(color: SkyRGB(0x2C2520).color, location: 0.6),
        .init(color: SkyRGB(0x0E0B09).color, location: 1)
    ]
    public static let brass: [Gradient.Stop] = [
        .init(color: SkyRGB(0xF3DFAF).color, location: 0),
        .init(color: SkyRGB(0xB98D47).color, location: 0.3),
        .init(color: SkyRGB(0xF7E7BF).color, location: 0.48),
        .init(color: SkyRGB(0x9A6F33).color, location: 0.72),
        .init(color: SkyRGB(0xD8B676).color, location: 1)
    ]
    public static let lampBrass: [Color] = [SkyRGB(0xF7E2AD).color, SkyRGB(0xB98D47).color, SkyRGB(0x7C5A26).color]
    public static let pinBrass: [Color] = [SkyRGB(0xFFF6D8).color, SkyRGB(0xD9AD5C).color, SkyRGB(0x8A6128).color]

    // Paper.
    public static let mat = SkyRGB(0xFBF8F1)
    public static let matEdge = SkyRGB(0xF1ECE0)
    public static let photoPaper = SkyRGB(0xFFFFFF)
    public static let photoWaiting = SkyRGB(0xE7E0D2)
    public static let letterPaper: [Color] = [SkyRGB(0xFFFDF7).color, SkyRGB(0xF3ECDD).color]
    public static let labelPaper: [Color] = [SkyRGB(0xFFFDF8).color, SkyRGB(0xF4EFE4).color]
    public static let certificatePaper: [Color] = [SkyRGB(0xFFFDF6).color, SkyRGB(0xF2EAD7).color]
    public static let ringsPaper = SkyRGB(0xFDFBF5)
    public static let ringsGuide = SkyRGB(0xE8E2D4)
    public static let certificateLine = SkyRGB(0x967034)
    public static let seal = SkyRGB(0x0369A1)

    // Ink on paper.
    public static let words = SkyRGB(0x2A241C)
    public static let quietWords = SkyRGB(0x5B5348)
    public static let labelInk = SkyRGB(0x1F2937)
    public static let labelQuiet = SkyRGB(0x5F6775)
    public static let home = SkyRGB(0x15803D)
    public static let work = SkyRGB(0x7C3AED)
    public static let others = SkyRGB(0x0369A1)
}
