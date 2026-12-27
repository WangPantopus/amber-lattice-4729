//
//  StoryReaderSettings.swift
//  Pantopus
//
//  The reader's Aa (Around you Magazine): the paper (Light, Warm Sepia,
//  Dark Ink) and the body size (S, M, L, XL = 14, 16, 18, 20 pt at the
//  default text size, grown with Dynamic Type), kept on this device. Until a
//  paper is picked the reader follows the app's theme.
//

import SwiftUI

enum StoryReaderSettings {
    /// "light", "sepia", "dark", or "" (follow the app's theme).
    static let paperKey = "aroundYou.reader.paper"
    /// 14, 16, 18 or 20.
    static let sizeKey = "aroundYou.reader.textSize"
    static let sizes = [
        ReaderSize(label: "S", size: 14, name: "Small"),
        ReaderSize(label: "M", size: 16, name: "Medium"),
        ReaderSize(label: "L", size: 18, name: "Large"),
        ReaderSize(label: "XL", size: 20, name: "Extra large")
    ]
}

/// One of the Aa sheet's body sizes.
struct ReaderSize: Hashable {
    let label: String
    let size: Double
    let name: String
}

/// The Aa panel: paper and size.
struct StoryReaderAaPanel: View {
    @AppStorage(StoryReaderSettings.paperKey) private var paperRaw = ""
    @AppStorage(StoryReaderSettings.sizeKey) private var textSize = 16.0
    /// The app's own appearance (the reader's paper changes `colorScheme` inside the reader).
    let followedScheme: ColorScheme

    var body: some View {
        let paper = ReaderPaper(rawValue: paperRaw) ?? .following(followedScheme)
        let ink = paper.ink
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Paper")
                    .scaledFont(12, weight: .semibold, relativeTo: .caption)
                    .foregroundStyle(ink.textSecondary)
                HStack(spacing: Spacing.s2) {
                    ForEach(ReaderPaper.allCases) { option in
                        paperButton(option, selected: option == paper, ink: ink)
                    }
                }
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Size")
                    .scaledFont(12, weight: .semibold, relativeTo: .caption)
                    .foregroundStyle(ink.textSecondary)
                HStack(spacing: Spacing.s2) {
                    ForEach(StoryReaderSettings.sizes, id: \.size) { option in
                        sizeButton(option, selected: option.size == textSize, ink: ink)
                    }
                }
            }
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(ink.surfaceRaised)
        .presentationBackground(ink.surfaceRaised)
        .environment(\.colorScheme, paper.colorScheme)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storyReader.aaSheet")
    }

    private func paperButton(_ option: ReaderPaper, selected: Bool, ink: ReaderInk) -> some View {
        let swatch = option.ink
        return Button {
            paperRaw = option.rawValue
        } label: {
            Text(option.label)
                .scaledFont(13, weight: .semibold, relativeTo: .footnote)
                .foregroundStyle(swatch.text)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(swatch.surface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(selected ? ink.primary : swatch.border, lineWidth: selected ? 2 : 1)
                )
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(option.label) paper")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .accessibilityIdentifier("storyReader.paper_\(option.rawValue)")
    }

    private func sizeButton(_ option: ReaderSize, selected: Bool, ink: ReaderInk) -> some View {
        Button {
            textSize = option.size
        } label: {
            Text(option.label)
                .scaledFont(CGFloat(option.size) - 1, weight: .bold, relativeTo: .body)
                .foregroundStyle(ink.text)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(selected ? ink.primaryTint : ink.surface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(selected ? ink.primary : ink.border, lineWidth: selected ? 2 : 1)
                )
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(option.name) text")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .accessibilityIdentifier("storyReader.size_\(option.label)")
    }
}
