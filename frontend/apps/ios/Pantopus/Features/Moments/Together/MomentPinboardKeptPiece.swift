//
//  MomentPinboardKeptPiece.swift
//  Pantopus
//
//  "Pulse, reinvented": a pinboard's piece that has ended for everyone (LEAD-9, 11-28 16:2x). A piece stays, kept as a post,
//  but the single-Moment read answers 410 once its time is up and the viewer plays only what is live; so a tap on an ended
//  piece opens it as its kept card, as an ended kept Moment's row does (`ReinventedKeptItem`): the board's prompt, the
//  piece's picture, who added it and when. Nothing more is read: the board's answer carries it.
//

import SwiftUI

struct MomentPinboardKeptPiece: View {
    let piece: PinboardDTO.Piece
    let prompt: String
    let onClose: () -> Void

    var body: some View {
        let big = WideLayout.isBigScreen
        ScrollView {
            // Where the sheet has two halves (an iPad's page sheet, the open Duo's), the picture on the left and who added
            // it on the right; elsewhere one column, as before.
            MomentSheetSides {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text(prompt.isEmpty ? "Pinboard · stays" : "Pinboard · \(prompt)")
                        .pulseFont(12.5, weight: .bold)
                        .foregroundStyle(Theme.Color.primaryTint)
                        .lineLimit(2)
                    Color.clear
                        .frame(maxWidth: .infinity)
                        .frame(height: WideLayout.isPad ? 520 : 420)
                        .background(big ? Color.black : Color.clear)
                        .overlay {
                            // Whole on a big screen, as on the board (`MomentPinboard`); on phones it fills its card, as before.
                            CachedAsyncImage(url: piece.picture, keepsOnDisk: false, maxPixelSize: 1600) { image in
                                image.resizable().aspectRatio(contentMode: big ? .fit : .fill)
                            } placeholder: {
                                Theme.Color.appSurfaceRaised
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .accessibilityHidden(true)
                }
                .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    HStack(spacing: Spacing.s2) {
                        if let author = piece.author {
                            MomentAvatar(author: author, size: 28)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(piece.author?.name ?? "Someone")
                                .pulseFont(15, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(1)
                            if let at = piece.at {
                                Text([ReinventedAtlasModel.dayWords(at), ReinventedAtlasModel.timeWords(at)].filter { !$0.isEmpty }
                                    .joined(separator: " · "))
                                    .pulseFont(12)
                                    .foregroundStyle(Theme.Color.appTextSecondary)
                                    .lineLimit(1)
                            }
                        }
                    }
                    .accessibilityElement(children: .combine)
                    Button("Close", action: onClose)
                        .buttonStyle(.bordered)
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("together.pinboard.keptPiece.close")
                }
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .closesOnEscape(perform: onClose)
        .accessibilityIdentifier("together.pinboard.keptPiece")
    }
}
