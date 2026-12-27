//
//  PostcardCodeSide.swift
//  Pantopus
//
//  The side of the mailed postcard that has the code, with its place marked: beside the code's box on a big screen, so
//  people know where on the card to look. The digits are dots; only the card in the mailbox has them.
//

import SwiftUI

struct PostcardCodeSide: View {
    /// The card with a square to scan: its code is at the left, under "Your code".
    var hasSquare = false

    var body: some View {
        PostcardFitting { width in card(width: width) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(
                hasSquare
                    ? "The code is on the left of your postcard's back, beside the square to scan"
                    : "The code is the six digits on the back of your postcard"
            )
            .accessibilityIdentifier("homePostalCodeSide")
    }

    /// A six by four inch card, everything on it in proportion.
    private func card(width: CGFloat) -> some View {
        let scale = width / 320
        let shape = RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
        return Group {
            if hasSquare { scanSide(scale) } else { codeSide(scale) }
        }
        .frame(width: width, height: width * 4 / 6)
        // The card's own shadow, not one under each thing on it.
        .background(shape.fill(Theme.Color.appSurface).shadow(color: Color.black.opacity(0.10), radius: 14, x: 0, y: 8))
        .overlay(shape.strokeBorder(Theme.Color.appBorder, lineWidth: 1))
    }

    private func codeSide(_ scale: CGFloat) -> some View {
        VStack(spacing: 10 * scale) {
            label("Your verification code", scale)
            code(scale, dot: 11, gap: 12, inset: 20)
            // The rest of the card's words, as lines.
            VStack(spacing: 6 * scale) {
                ForEach([190, 150], id: \.self) { line($0, scale) }
            }
            .padding(.top, 8 * scale)
        }
    }

    private func scanSide(_ scale: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 16 * scale) {
            VStack(alignment: .leading, spacing: 8 * scale) {
                line(110, scale)
                label("Your code", scale)
                    .padding(.top, 6 * scale)
                code(scale, dot: 9, gap: 8, inset: 12)
                ForEach([150, 140, 90], id: \.self) { line($0, scale) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            VStack(spacing: 5 * scale) {
                Icon(.qrCode, size: 92 * scale, color: Theme.Color.appText)
                Text("Scan to finish")
                    .font(.system(size: 10 * scale, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            }
        }
        .padding(18 * scale)
    }

    private func label(_ words: String, _ scale: CGFloat) -> some View {
        Text(words)
            .font(.system(size: 11 * scale, weight: .medium))
            .textCase(.uppercase)
            .tracking(scale)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    /// Where the digits are, marked.
    private func code(_ scale: CGFloat, dot: CGFloat, gap: CGFloat, inset: CGFloat) -> some View {
        HStack(spacing: gap * scale) {
            ForEach(0..<6, id: \.self) { _ in
                Circle().fill(Theme.Color.appText).frame(width: dot * scale, height: dot * scale)
            }
        }
        .padding(.horizontal, inset * scale)
        .padding(.vertical, 14 * scale)
        .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.primary50))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .strokeBorder(Theme.Color.primarySolid, lineWidth: 2)
        )
    }

    private func line(_ length: CGFloat, _ scale: CGFloat) -> some View {
        Capsule().fill(Theme.Color.appSurfaceMuted).frame(width: length * scale, height: 5 * scale)
    }
}

/// A drawn postcard at the widest of a few widths that its column holds, in line with the words above it.
struct PostcardFitting<Card: View>: View {
    @ViewBuilder let card: (_ width: CGFloat) -> Card

    var body: some View {
        ViewThatFits(in: .horizontal) {
            card(440)
            card(380)
            card(320)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
