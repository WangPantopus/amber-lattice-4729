//
//  CeremonialLetterParts.swift
//  Pantopus
//
//  The pieces of a ceremonial letter its reader draws, shared with the compose
//  wizard's live preview on a big screen (2026-12-21): the sealed envelope, the
//  porch behind it, the paper and the letter's words. One drawing for both, so
//  what a writer sees beside the step is what their reader gets.
//

import SwiftUI

/// The porch the envelope arrives on, in the stationery's colors.
struct CeremonialPorchBackground: View {
    let stationery: CeremonialMailStationeryTone

    var body: some View {
        // Radial sweep top + bottom + vignette
        ZStack {
            LinearGradient(
                colors: [stationery.porchTopColor, stationery.porchBottomColor],
                startPoint: .top,
                endPoint: .bottom
            )
            Color.black.opacity(0.18)
                .blendMode(.multiply)
        }
    }
}

/// The porch's words over the envelope.
struct CeremonialArrivalTitle: View {
    let size: CGFloat

    var body: some View {
        Text("A letter has\narrived for you")
            .font(.system(size: size, weight: .medium, design: .serif))
            .multilineTextAlignment(.center)
    }
}

/// The paper a letter is read on.
struct CeremonialPaperBackground: View {
    let stationery: CeremonialMailStationeryTone

    var body: some View {
        stationery.paperColor
            .overlay(
                LinearGradient(
                    colors: [Color.white.opacity(0.5), Color.clear],
                    startPoint: .top,
                    endPoint: .center
                )
            )
    }
}

/// The envelope: the stationery's paper, its flap and the wax seal with the sender's initial. As the seal breaks the
/// flap lifts and the letter peeks out.
struct CeremonialEnvelope: View {
    let letter: CeremonialMailLetter
    var phase: CeremonialMailPhase = .sealed
    /// Drawn this many times a phone's size, every line and letter of it sharp (`scaleEffect` would blur them).
    var scale: CGFloat = 1

    var body: some View {
        ZStack(alignment: .bottom) {
            RoundedRectangle(cornerRadius: Radii.md * scale, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [letter.stationery.paperColor, letter.stationery.paperEdgeColor],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 240 * scale, height: 158 * scale)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md * scale)
                        .stroke(Color.black.opacity(0.22), lineWidth: 1)
                )
            // Flap triangle (closed: pointing down)
            Triangle()
                .fill(letter.stationery.paperEdgeColor)
                .frame(width: 240 * scale, height: (phase == .sealed ? 80 : 30) * scale)
                .offset(y: (phase == .sealed ? -78 : -8) * scale)
                .opacity(phase == .sealed ? 1 : 0)
                .animation(.easeOut(duration: 0.45), value: phase)
            // Wax seal medallion (centered on the closed flap fold)
            sealMedallion
                .offset(y: (phase == .sealed ? -55 : -82) * scale)
                .scaleEffect(phase == .sealed ? 1 : 0.7)
                .opacity(phase == .sealed ? 1 : 0.85)
                .animation(.easeOut(duration: 0.45), value: phase)
            // Letter paper peeking up
            if phase == .breaking {
                RoundedRectangle(cornerRadius: 3 * scale, style: .continuous)
                    .fill(Color(red: 250 / 255, green: 239 / 255, blue: 215 / 255))
                    .frame(width: 196 * scale, height: 96 * scale)
                    .offset(y: -42 * scale)
                    .overlay(
                        VStack(spacing: Spacing.s2 * scale) {
                            ForEach(0..<4, id: \.self) { _ in
                                Rectangle()
                                    .fill(Color(red: 60 / 255, green: 40 / 255, blue: 20 / 255).opacity(0.25))
                                    .frame(height: 1)
                                    .frame(maxWidth: .infinity)
                                    .padding(.horizontal, Spacing.s4 * scale)
                            }
                        }
                        .frame(width: 196 * scale, height: 96 * scale)
                        .offset(y: -42 * scale)
                    )
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .frame(width: 240 * scale, height: 158 * scale)
        .rotationEffect(.degrees(-3))
    }

    private var sealMedallion: some View {
        ZStack {
            Circle()
                .fill(letter.seal.color)
                .frame(width: 38 * scale, height: 38 * scale)
                .overlay(Circle().stroke(Color.black.opacity(0.28), lineWidth: 0.6 * scale))
            Text(String(letter.sender.displayName.prefix(1)))
                .font(.system(size: 18 * scale, weight: .medium, design: .serif))
                .italic()
                .foregroundColor(Color.white.opacity(0.94))
        }
    }
}

private struct Triangle: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        p.closeSubpath()
        return p
    }
}

/// The letter's words: a rule in the seal's color, the greeting, the note, the closing and the sender's signature. The
/// greeting and the closing are the reader's own, on every letter.
struct CeremonialLetterWords: View {
    let letter: CeremonialMailLetter
    /// Shown faintly where the note goes while nothing is written yet (the wizard's preview); the reader has none.
    var emptyNote: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ornament
            salutation
            bodyParagraphs
            signature
        }
    }

    private var ornament: some View {
        HStack(spacing: 10) {
            Rectangle().fill(letter.seal.color.opacity(0.4)).frame(height: 1)
            Circle().fill(letter.seal.color).frame(width: 4, height: 4)
            Rectangle().fill(letter.seal.color.opacity(0.4)).frame(height: 1)
        }
        .padding(.vertical, 18)
    }

    private var salutation: some View {
        Text("Dearest reader,")
            .font(.system(size: 19, weight: .medium, design: .serif))
            .italic()
            .padding(.bottom, 14)
    }

    private var bodyParagraphs: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let emptyNote, letter.bodyParagraphs.isEmpty {
                Text(emptyNote)
                    .font(.system(size: 15, design: .serif))
                    .opacity(0.5)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(Array(letter.bodyParagraphs.enumerated()), id: \.offset) { _, paragraph in
                Text(paragraph)
                    .font(.system(size: 15, design: .serif))
                    .lineSpacing(5)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityIdentifier("ceremonialMailPaperBody")
    }

    private var signature: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("With warmth,")
                .font(.system(size: 15, design: .serif))
                .italic()
            Text(letter.sender.displayName.split(separator: " ").first.map(String.init) ?? letter.sender.displayName)
                .font(.custom("Snell Roundhand", size: 28))
                .foregroundStyle(letter.seal.color)
        }
        .padding(.top, Spacing.s2)
    }
}
