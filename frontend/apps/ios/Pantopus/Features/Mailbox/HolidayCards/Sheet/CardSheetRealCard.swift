//
//  CardSheetRealCard.swift
//  Pantopus
//
//  A real card at the top of the sheet (the founder's "Real cards first",
//  December 23, 2026): its picture, what it's for and when. One's own
//  picture is the frame it goes in, still empty.
//

import SwiftUI

struct CardSheetRealCard: View {
    /// What it shows: the server's picture, or an empty frame.
    enum Front {
        case picture(CardSheetList.Kind)
        case frame
    }

    let front: Front
    let name: String
    let line: String
    /// The line is its day.
    var isDay = false
    /// It lies across its row, its words beside the picture.
    var isAcross = false
    /// The picture whole, where there is room.
    var isWhole = false
    let id: String
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Width over height: the pictures' own, or a little lower, so four cards and the first stamps are on a phone's first
    /// screen.
    private static let whole: CGFloat = 360 / 384
    private static let low: CGFloat = 20 / 19

    var body: some View {
        let layout = isAcross ? AnyLayout(HStackLayout(spacing: 14)) : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
        Button(action: onOpen) {
            layout {
                picture
                    .frame(width: isAcross ? (typeSize.isAccessibilitySize ? 104 : 148) : nil)
                words
            }
            .padding(Spacing.s2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: isAcross ? .leading : .top)
            .cardSheetPaper()
            .shadow(color: MailPaper.cardShadow.opacity(0.1), radius: 8, y: 4)
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(id)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            if isAcross {
                Text(name).scaledFont(22, design: .serif).foregroundStyle(MailPaper.cardText)
            } else {
                Text(name).scaledFont(15, weight: .semibold).foregroundStyle(MailPaper.cardText)
            }
            if !line.isEmpty {
                Text(line)
                    .scaledFont(isAcross ? 14 : 13)
                    .foregroundStyle(isDay ? MailPaper.wax : MailPaper.cardTextSoft)
            }
            if case let .picture(kind) = front, let note = kind.picture?.note {
                Text(note).scaledFont(11).foregroundStyle(MailPaper.cardTextMuted)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var picture: some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
        return Color.clear
            .aspectRatio(isWhole ? Self.whole : Self.low, contentMode: .fit)
            .overlay {
                switch front {
                case let .picture(kind): art(kind)
                case .frame: CardSheetEmptyFrame()
                }
            }
            .clipShape(shape)
            .shadow(color: MailPaper.cardShadow.opacity(0.3), radius: 3, y: 2)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func art(_ kind: CardSheetList.Kind) -> some View {
        if let design = kind.picture?.design {
            HolidayCardPictureImage(design: design, thumb: true) { image in
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    MailPaper.cardPressed
                }
            }
        } else {
            // A server that names no picture for it: its stamp.
            CardStamp(file: kind.stamp).padding(Spacing.s3)
        }
    }
}

/// The frame one's own picture goes in, still empty.
private struct CardSheetEmptyFrame: View {
    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 5) {
                Icon(.image, size: 28, color: MailPaper.cardTextSoft)
                Text("Your photo here")
                    .font(.system(size: 12))
                    .foregroundStyle(MailPaper.cardTextSoft)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .frame(width: geo.size.width * 0.86, height: geo.size.height * 0.86)
            .background(MailPaper.cardRowLine)
            .border(MailPaper.cardFieldEdge, width: 1)
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .background(MailPaper.cardPressed)
    }
}
