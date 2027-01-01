//
//  HolidayCardPhotoCard.swift
//  Pantopus
//
//  A photo as the card's front (cards-next 4.2, only while GET /api/mailbox/cards says `improved` and carries
//  `photo_card`): the studio crops the photo on the phone to one of the server's shapes and uploads it through the card's
//  own photo upload; the card then goes as the photo card's design with `front: { frame, caption }`. It never travels,
//  is never shared, and "Send this card again" opens the studio empty.
//

import CoreGraphics
import Foundation
import ImageIO
import SwiftUI
import UIKit

extension HolidayCardFlowViewModel {
    /// The year-round photo card (G5.3), while it is the photo card to make: the server offers it (never this
    /// phone's clock) and Christmas cards are closed.
    var everydayPhotoSpec: HolidayCardEverydayPhotoSpec? {
        improved ? cards?.everydayPhoto : nil
    }

    /// The server offers the photo card now: the year-round one, else the Christmas one.
    var photoCardSpec: HolidayCardPhotoCardSpec? {
        if let everydayPhotoSpec { return everydayPhotoSpec.photo }
        // Its frames print "CHRISTMAS": none once only thank-you cards are open (Wave 5).
        return improved && cards?.christmasClosed == false ? cards?.photoCard : nil
    }

    /// This card is the year-round photo card.
    var isEverydayPhotoCard: Bool {
        guard let spec = everydayPhotoSpec, let designId else { return false }
        return designId == spec.photo.design
    }

    /// The photo card being offered as a design the flow can hold: the year-round one's stock fields from the server,
    /// else the Christmas one's.
    func photoCardDesign(id: String) -> HolidayCardDesign {
        if let spec = everydayPhotoSpec, spec.photo.design == id { return spec.design }
        return HolidayCardDesign.photoCard(id: id)
    }

    /// The postmark a year-round photo card shows before it is sent: today's, by this phone (the day it would be
    /// mailed, as the web draws it). Nil for the Christmas photo card: its own mark, as before.
    var everydayPostmark: CardPhotoMailed? {
        guard everydayPhotoSpec != nil else { return nil }
        let now = Date()
        return CardPhotoMailed(day: MailDates.postmarkDay(now, calendar: .current), year: Calendar.current.component(.year, from: now))
    }

    /// The year on the studio's postmark.
    var photoCardYear: Int {
        everydayPostmark?.year ?? cards?.year ?? 2026
    }

    /// What the studio and the pill call it: "photo card", by the server's `name` for the year-round one.
    var photoCardName: String {
        everydayPhotoSpec?.name ?? "photo card"
    }

    /// This card is a photo card.
    var isPhotoCard: Bool {
        guard let spec = photoCardSpec, let designId else { return false }
        return designId == spec.design
    }

    /// The front as this sender sees it while sending: their uploaded photo in its frame.
    var photoFrontSpec: CardPhotoFrontSpec? {
        guard isPhotoCard, let front = photoFront else { return nil }
        let stored = attachments.photo?.stored
        let aspect: CGFloat = if let width = stored?.width, let height = stored?.height, height > 0 {
            CGFloat(width) / CGFloat(height)
        } else {
            attachments.photo?.preview.map { $0.size.height > 0 ? $0.size.width / $0.size.height : 0.8 } ?? 0.8
        }
        return CardPhotoFrontSpec(
            frame: CardPhotoFrame(front.frame),
            caption: front.caption ?? "",
            source: stored.map { .own(fileId: $0.fileId) },
            aspect: aspect,
            style: front.style,
            strip: cardStrip,
            mailed: isEverydayPhotoCard ? everydayPostmark : nil
        )
    }

    /// The decorated styles the server offers now that this build can draw (photo styles, 2026-11-30), in studio
    /// order; none with the round's switch off or from a server without them.
    var photoCardStyles: [CardPhotoStyle] {
        (photoCardSpec?.styles ?? []).compactMap(CardPhotoStyles.named)
    }

    /// "Use this photo card": the cropped photo uploads as the card's photo, and the card goes on with its frame (or
    /// decorated style, its frame then the style's fallback) and line, to Who it's for (or Write on the back when
    /// someone is chosen already).
    func usePhotoCard(photo data: Data, frame: CardPhotoFrame, style: CardPhotoStyle? = nil, caption: String) {
        guard let spec = photoCardSpec else { return }
        // One photo per card: the front is the card's photo. A voice greeting stays.
        attachments.remove()
        attachments.add(data)
        designId = spec.design
        let line = caption.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        photoFront = CardFront(
            frame: style?.frame.rawValue ?? frame.rawValue,
            // The limit is in letters as the server counts them (code points), as the note's is.
            caption: String(String.UnicodeScalarView(line.unicodeScalars.prefix(spec.captionLimit))),
            style: style?.id
        )
        largeDesign = nil
        makesPhotoCard = false
        if step == .pick || step == .to { toWrite() }
    }
}

/// The studio's crop: what part of the photo shows in the frame, and the photo cut to it.
enum CardPhotoCrop {
    /// A picked photo read upright, at most 3200 on its long side (enough to crop from and still send 2400).
    nonisolated static func prepared(_ data: Data) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 3200
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: cg)
    }

    /// The photo drawn upright (a picked photo can carry a turn in its data).
    nonisolated static func upright(_ image: UIImage) -> UIImage {
        guard image.imageOrientation != .up else { return image }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = image.scale
        return UIGraphicsImageRenderer(size: image.size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
    }

    /// The photo cut to what shows in a `place`-sized window, zoomed by `zoom` (1 fills it) and moved by `offset`, at
    /// most 2400 on its long side, as a JPEG; nil when it can't be cut.
    nonisolated static func cut(_ image: UIImage, place: CGSize, zoom: CGFloat, offset: CGSize) -> Data? {
        let photo = upright(image)
        guard let cg = photo.cgImage, place.width > 0, place.height > 0 else { return nil }
        let pixels = CGSize(width: cg.width, height: cg.height)
        let scale = max(place.width / pixels.width, place.height / pixels.height) * max(1, zoom)
        let originX = (place.width - pixels.width * scale) / 2 + offset.width
        let originY = (place.height - pixels.height * scale) / 2 + offset.height
        var window = CGRect(x: -originX / scale, y: -originY / scale, width: place.width / scale, height: place.height / scale)
        window = window.intersection(CGRect(origin: .zero, size: pixels)).integral
        guard !window.isNull, let cropped = cg.cropping(to: window) else { return nil }
        let long = max(window.width, window.height)
        let shrink = min(1, 2400 / long)
        let out = CGSize(width: (window.width * shrink).rounded(), height: (window.height * shrink).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: out, format: format).image { _ in
            UIImage(cgImage: cropped).draw(in: CGRect(origin: .zero, size: out))
        }
        return drawn.jpegData(compressionQuality: 0.9)
    }

    /// How far the photo can move each way and still fill the window.
    nonisolated static func limit(_ image: UIImage, place: CGSize, zoom: CGFloat) -> CGSize {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return .zero }
        let scale = max(place.width / size.width, place.height / size.height) * max(1, zoom)
        return CGSize(
            width: max(0, (size.width * scale - place.width) / 2),
            height: max(0, (size.height * scale - place.height) / 2)
        )
    }
}

extension HolidayCardPhotoCardSpec.Shape {
    var title: String {
        switch id {
        case "portrait": "Portrait"
        case "square": "Square"
        case "landscape": "Landscape"
        default: id.capitalized
        }
    }
}

/// The photo's place: a rectangle, Winter Arch's rounded top, or a style's mask, over the window inside the cut.
struct PhotoPlaceShape: Shape {
    let window: CGRect
    let frame: CardPhotoFrame
    let style: CardPhotoStyle?
    let u: CGFloat

    func path(in _: CGRect) -> Path {
        CardPhotoFrontLayout.outline(window, frame: frame, style: style, u: u)
    }
}

/// "Make a photo card" under the Pick a card heading: one quiet cream-paper pill with a small frame.
struct HolidayCardPhotoCardPill: View {
    /// "photo card", or the server's name for the year-round one.
    var name = "photo card"
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(.image, size: 16, strokeWidth: 1.8, color: MailPaper.cardTextSoft)
                Text("Make \(HolidayCardWords.withArticle(name).lowercased())")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(MailPaper.cardText)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 40)
            .background(MailPaper.cardNote, in: Capsule())
            .overlay(Capsule().strokeBorder(MailPaper.cardRowEdge, lineWidth: 1))
            .contentShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("sendCardMakePhotoCard")
    }
}

/// The studio over the send flow while "Make a photo card" is open.
struct HolidayCardPhotoStudioCover: ViewModifier {
    @Bindable var viewModel: HolidayCardFlowViewModel

    func body(content: Content) -> some View {
        content.fullScreenCover(isPresented: Binding(
            get: { viewModel.makesPhotoCard && viewModel.photoCardSpec != nil },
            set: { if !$0 { viewModel.makesPhotoCard = false } }
        )) {
            if let spec = viewModel.photoCardSpec {
                HolidayCardPhotoStudio(viewModel: viewModel, spec: spec, year: viewModel.photoCardYear)
            }
        }
    }
}

/// What the photo studio holds, for one that opens again where it was: the Mail tab draws its page anew under it when an
/// iPad or the open Duo turns.
struct CardPhotoStudioWork: Equatable {
    struct Look: Equatable {
        let frame: CardPhotoFrame
        let styleId: String?
        let caption: String
    }

    /// `offset` is in the points of a card `cardWidth` wide.
    struct Crop: Equatable {
        let zoom: CGFloat
        let offset: CGSize
        let cardWidth: CGFloat
    }

    let image: UIImage?
    let shapeId: String?
    let look: Look
    let crop: Crop
}

extension CardPhotoCrop {
    /// Up to four times as large.
    static func zoom(_ value: CGFloat) -> CGFloat {
        min(4, max(1, value))
    }

    /// A photo's offset, no farther than its frame stays filled.
    static func within(_ value: CGSize, _ image: UIImage, _ place: CGSize, _ scale: CGFloat) -> CGSize {
        let limit = limit(image, place: place, zoom: scale)
        return CGSize(
            width: min(limit.width, max(-limit.width, value.width)),
            height: min(limit.height, max(-limit.height, value.height))
        )
    }
}

/// A heading in the photo studio.
struct HolidayCardPhotoLabel: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .font(.system(size: 12, weight: .semibold))
            .tracking(1.2)
            .foregroundStyle(HolidayCardDesk.muted(.dark))
    }
}
