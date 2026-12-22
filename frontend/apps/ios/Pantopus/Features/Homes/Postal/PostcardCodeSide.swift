//
//  PostcardCodeSide.swift
//  Pantopus
//
//  The side of the mailed postcard that has the code, with its place marked: beside the code's box on a big screen, so
//  people know where on the card to look. The digits are dots; only the card in the mailbox has them.
//

import SwiftUI

struct PostcardCodeSide: View {
    var body: some View {
        PostcardFitting { width in card(width: width) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("The code is the six digits on the back of your postcard")
            .accessibilityIdentifier("homePostalCodeSide")
    }

    /// A six by four inch card, everything on it in proportion.
    private func card(width: CGFloat) -> some View {
        let scale = width / 320
        let shape = RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
        return VStack(spacing: 10 * scale) {
            Text("Your verification code")
                .font(.system(size: 11 * scale, weight: .medium))
                .textCase(.uppercase)
                .tracking(scale)
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: 12 * scale) {
                ForEach(0..<6, id: \.self) { _ in
                    Circle().fill(Theme.Color.appText).frame(width: 11 * scale, height: 11 * scale)
                }
            }
            .padding(.horizontal, 20 * scale)
            .padding(.vertical, 14 * scale)
            .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.primary50))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(Theme.Color.primarySolid, lineWidth: 2)
            )
            // The rest of the card's words, as lines.
            VStack(spacing: 6 * scale) {
                ForEach([190, 150], id: \.self) { (length: CGFloat) in
                    Capsule().fill(Theme.Color.appSurfaceMuted).frame(width: length * scale, height: 5 * scale)
                }
            }
            .padding(.top, 8 * scale)
        }
        .frame(width: width, height: width * 4 / 6)
        // The card's own shadow, not one under each thing on it.
        .background(shape.fill(Theme.Color.appSurface).shadow(color: Color.black.opacity(0.10), radius: 14, x: 0, y: 8))
        .overlay(shape.strokeBorder(Theme.Color.appBorder, lineWidth: 1))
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
