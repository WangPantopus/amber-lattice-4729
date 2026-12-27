//
//  StampBookTile.swift
//  Pantopus
//
//  A stamp book in the stamp books sheet (`StampBooksSheet`): its fanned
//  stamps, and, on a big screen (an iPad, the open iPhone Duo), the book as a
//  card beside the others, so the three are compared at a glance instead of
//  read one under the other.
//

import SwiftUI

/// A fanned book of stamps; bigger books fan more stamps.
struct StampBooklet: View {
    let credits: Int
    /// Drawn larger on a book's own card (`StampBookTile`).
    var scale: CGFloat = 1

    var body: some View {
        let shown = credits >= 50 ? 4 : credits >= 20 ? 3 : 2
        ZStack {
            ForEach(0..<shown, id: \.self) { index in
                let turn = (Double(index) - Double(shown - 1) / 2) * 9
                if let art = StampArt.image(index) {
                    Image(uiImage: art)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 38 * scale, height: 47 * scale)
                        .shadow(color: MailPaper.cardShadow.opacity(0.28), radius: 1.5, y: 2)
                        .rotationEffect(.degrees(turn), anchor: .bottom)
                        .offset(x: turn * 0.9 * scale)
                }
            }
        }
        .frame(width: 60 * scale, height: 58 * scale)
        .accessibilityHidden(true)
    }
}

/// One stamp book as a card beside the others: its stamps, how many cards they send, what one costs, and Buy.
struct StampBookTile: View {
    let credits: Int
    /// What one card costs in this book, in the store's own currency.
    let perCard: String?
    let price: String
    let isBusy: Bool
    let buy: () -> Void

    var body: some View {
        Button(action: buy) {
            VStack(spacing: Spacing.s1) {
                StampBooklet(credits: credits, scale: 1.4)
                    .padding(.bottom, Spacing.s2)
                Text("\(credits) stamps")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(MailPaper.cardText)
                Text("Send \(credits) digital cards")
                    .font(.system(size: 13))
                    .foregroundStyle(MailPaper.cardTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
                if let perCard {
                    Text(perCard)
                        .font(.system(size: 13))
                        .foregroundStyle(MailPaper.cardTextMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s3)
                Text("Buy \(price)")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(MailPaper.waxText)
                    .padding(.horizontal, 14)
                    .padding(.vertical, Spacing.s2)
                    .background(MailPaper.wax, in: Capsule())
            }
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s4)
            .frame(minWidth: Self.minimumWidth, idealWidth: Self.minimumWidth, maxWidth: .infinity, maxHeight: .infinity)
            .background(MailPaper.cardField, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(credits == 20 ? MailPaper.wax.opacity(0.45) : MailPaper.cardRowLine, lineWidth: 1))
            .contentShape(Rectangle())
            .mailPaperHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .disabled(isBusy)
        .accessibilityIdentifier("stampBook.\(credits)")
    }

    /// Three fit across the open Duo's sheet (about 650 pt) and an iPad's page-wide card.
    private static let minimumWidth: CGFloat = 170
}
