//
//  HolidayCardFrontThumb.swift
//  Pantopus
//
//  A photo card's own photo, small, where the card shows in a list (the
//  read's `front_thumb`, only while the card round is on; the founder's
//  review of November 29): the Mailbox row of an opened card, the mantel and
//  Sent rows. Shown: the sender's photo in its frame with its caption, drawn
//  as the table draws it. Covered (a stranger's photo the reader hasn't
//  uncovered on the table) and absent (sealed, every other card, the round
//  off): the stock picture, as before.
//

import SwiftUI
import UIKit

/// The photo card's front, small: its frame, caption and photo, filling the width it is given (5:6). Until the photo
/// has come, the frame and caption with the photo's place empty. Decorative: the row, the mantel's button and Sent's link
/// say what the card is.
struct CardFrontThumbFace: View {
    let thumb: CardFrontThumb
    let year: Int
    var mailedOn: String?
    /// What the card's read says to print under the photo, verbatim; nil prints "CHRISTMAS, {year}".
    var strip: String?
    @State private var photo: UIImage?

    var body: some View {
        CardPhotoFrontFace(
            frame: CardPhotoFrame(thumb.frame),
            photo: photo,
            aspect: thumb.aspect,
            caption: thumb.caption ?? "",
            year: year,
            mailedOn: mailedOn,
            paperGrain: CardTableSmallArt.shared.paperGrain,
            grainOpacity: 0.25,
            // A decorated style this build knows (photo styles), else its fallback frame.
            style: CardPhotoStyles.named(thumb.style),
            small: true,
            strip: strip
        )
        .equatable()
        .aspectRatio(CardTableShape.aspect, contentMode: .fit)
        .accessibilityHidden(true)
        .task(id: thumb.url) {
            await CardTableSmallArt.shared.load()
            guard let url = thumb.url, let data = try? await HolidayCardMediaStore.shared.smallData(url: url) else { return }
            photo = UIImage(data: data)
        }
    }
}

extension CardFrontThumb {
    /// The front to draw, when the read gives it shown.
    static func shown(_ thumb: CardFrontThumb?) -> CardFrontThumb? {
        thumb?.shown == true ? thumb : nil
    }
}
