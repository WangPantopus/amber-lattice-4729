//
//  CardPhotoFront.swift
//  Pantopus
//
//  A photo card's front (cards-next 4.2): the sender's own photo in one of three frames drawn in code, the card's
//  shape and size as every card front (100 by 120). Heirloom Cream: the cotton paper, the photo with a crisp border
//  inset 1.67%, the line by hand in ink, the spaced serif year and the red postmark. Midnight Velvet: dark stock, a thin
//  gold hairline, cream serif line and year, a gold-ink postmark. Winter Arch: an alabaster mat, the photo under a
//  gently rounded top arch, a quiet serif line under it. The table, the send flow and the studio all draw this face.
//  A decorated style (photo styles, 2026-11-30) draws instead when the card names one this build knows
//  (`CardPhotoStyleFace`), its frame then the fallback.
//

import SwiftUI
import UIKit

/// One of the three frames.
enum CardPhotoFrame: String, CaseIterable, Identifiable {
    case heirloom, midnight, arch

    var id: String {
        rawValue
    }

    var title: String {
        switch self {
        case .heirloom: "Heirloom Cream"
        case .midnight: "Midnight Velvet"
        case .arch: "Winter Arch"
        }
    }

    init(_ name: String?) {
        self = CardPhotoFrame(rawValue: name ?? "") ?? .heirloom
    }
}

/// The postmark of a photo card not sent yet: the day and year it would be mailed.
struct CardPhotoMailed: Equatable {
    let day: String
    let year: Int
}

/// What a photo card's front draws: its frame and line, where its photo comes from, and whether it is covered for this
/// reader (a sender who isn't their connection: veiled until a tap).
struct CardPhotoFrontSpec: Equatable {
    /// The photo card's design id as the server names it (`photo_card.design`), for a sealed one that carries no
    /// `front` yet: it is never shared.
    static let designId = "christmas-2026-photo"
    /// The year-round photo card's (`photo_card_everyday.design`, G5.3).
    static let everydayDesignId = "photo-card"

    /// A photo card's design, the Christmas one or the year-round one.
    static func isPhotoCard(design: String?) -> Bool {
        design == designId || design == everydayDesignId
    }

    let frame: CardPhotoFrame
    let caption: String
    /// The photo's bytes; nil while the studio holds it on the phone.
    let source: CardMediaSource?
    /// Width over height of the photo (its shape).
    let aspect: CGFloat
    var covered = false
    /// The decorated style's id (`front.style`); nil for a frame only.
    var style: String?
    /// What the card's read says to print under the photo, verbatim; nil prints "CHRISTMAS, {year}".
    var strip: String?
    /// The year-round photo card before it is sent: its postmark. Nil: the card's own year and mailed day.
    var mailed: CardPhotoMailed?

    /// The decorated style, when this build knows it; nil draws the frame.
    var look: CardPhotoStyle? {
        CardPhotoStyles.named(style)
    }
}

extension CardPhotoFrontSpec {
    /// A read's `front` with its photo (cards-next 4.2); nil for every other card and while sealed (both are null then).
    init?(front: CardFront?, photo: CardPhoto?, covered: Bool = false, strip: String? = nil, source: (CardPhoto) -> CardMediaSource) {
        guard let front, let photo else { return nil }
        self.init(
            frame: CardPhotoFrame(front.frame),
            caption: front.caption ?? "",
            source: source(photo),
            aspect: photo.aspect,
            covered: covered,
            style: front.style,
            strip: strip
        )
    }
}

enum CardPhotoFrontLayout {
    /// The area the photo may fill on a 100 by 120 card, per frame, in card units: the web's (`AREA` in
    /// `PhotoCardFront.tsx`), so a photo card looks the same in both.
    static func area(_ frame: CardPhotoFrame) -> CGRect {
        switch frame {
        case .heirloom: CGRect(x: 1.67, y: 1.67, width: 96.66, height: 103)
        case .midnight: CGRect(x: 5, y: 5, width: 90, height: 96.5)
        case .arch: CGRect(x: 9, y: 7, width: 82, height: 92)
        }
    }

    /// The photo's box: as large as fits in its frame's area at the photo's own shape, centred (the web's `photoBox`).
    static func photoBox(frame: CardPhotoFrame, aspect: CGFloat) -> CGRect {
        fitted(in: area(frame), aspect: aspect)
    }

    /// The photo's box in a style's window: styles.json's box for the photo's shape (the whole face for a full-bleed
    /// style), else as large as fits in the window at the photo's own shape. Without a style, the frame's.
    static func photoBox(frame: CardPhotoFrame, style: CardPhotoStyle?, aspect: CGFloat) -> CGRect {
        guard let style else { return photoBox(frame: frame, aspect: aspect) }
        if let box = style.window.boxes[style.shapeKey(aspect: aspect)] { return box.rect }
        return style.fit == .cover ? style.window.area.rect : fitted(in: style.window.area.rect, aspect: aspect)
    }

    /// What the studio cuts the photo to: the photo's box, or for a full-bleed style the box at the photo's shape that
    /// just covers the window, placed at the style's focus (the face crops the photo there the same way).
    static func cutBox(frame: CardPhotoFrame, style: CardPhotoStyle?, aspect: CGFloat) -> CGRect {
        guard let style, style.fit == .cover else { return photoBox(frame: frame, style: style, aspect: aspect) }
        let window = photoBox(frame: frame, style: style, aspect: aspect)
        let shape = aspect > 0 ? aspect : 4 / 5
        let size = shape >= window.width / window.height
            ? CGSize(width: window.height * shape, height: window.height)
            : CGSize(width: window.width, height: window.width / shape)
        let focus = style.window.focus ?? [0.5, 0.5]
        return CGRect(
            x: window.minX + (window.width - size.width) * (focus.first ?? 0.5),
            y: window.minY + (window.height - size.height) * (focus.last ?? 0.5),
            width: size.width,
            height: size.height
        )
    }

    /// The photo window's outline in points (`u` a unit): a frame's rectangle or arch, or a style's mask over its box.
    static func outline(_ box: CGRect, frame: CardPhotoFrame, style: CardPhotoStyle?, u: CGFloat) -> Path {
        guard let style else { return frame == .arch ? archPath(box) : Path(box) }
        return switch style.window.mask {
        case .rect: Path(box)
        case .round: Path(ellipseIn: box)
        case .arch: roundTopPath(box, foot: 0.5 * u)
        }
    }

    /// A style's arch, as the guide rounds it: a half circle across the box's width on top, its foot's corners `foot`.
    static func roundTopPath(_ box: CGRect, foot: CGFloat) -> Path {
        let radius = min(box.width / 2, box.height)
        var path = Path()
        path.move(to: CGPoint(x: box.minX, y: box.minY + radius))
        path.addArc(
            center: CGPoint(x: box.midX, y: box.minY + radius),
            radius: radius,
            startAngle: .degrees(180),
            endAngle: .degrees(0),
            clockwise: false
        )
        path.addLine(to: CGPoint(x: box.maxX, y: box.maxY - foot))
        path.addQuadCurve(to: CGPoint(x: box.maxX - foot, y: box.maxY), control: CGPoint(x: box.maxX, y: box.maxY))
        path.addLine(to: CGPoint(x: box.minX + foot, y: box.maxY))
        path.addQuadCurve(to: CGPoint(x: box.minX, y: box.maxY - foot), control: CGPoint(x: box.minX, y: box.maxY))
        path.closeSubpath()
        return path
    }

    private static func fitted(in area: CGRect, aspect: CGFloat) -> CGRect {
        let shape = aspect > 0 ? aspect : 4 / 5
        if shape >= area.width / area.height {
            let height = area.width / shape
            return CGRect(x: area.minX, y: area.minY + (area.height - height) / 2, width: area.width, height: height)
        }
        let width = area.height * shape
        return CGRect(x: area.minX + (area.width - width) / 2, y: area.minY, width: width, height: area.height)
    }

    /// The arch's outline, as the web rounds it: the top two corners are quarter ellipses half the box wide and 24% of
    /// it high, meeting at the top in one wide curve.
    static func archPath(_ box: CGRect) -> Path {
        var path = Path()
        let rx = box.width / 2
        let ry = box.height * 0.24
        let k: CGFloat = 0.5523
        path.move(to: CGPoint(x: box.minX, y: box.maxY))
        path.addLine(to: CGPoint(x: box.minX, y: box.minY + ry))
        path.addCurve(
            to: CGPoint(x: box.midX, y: box.minY),
            control1: CGPoint(x: box.minX, y: box.minY + ry - k * ry),
            control2: CGPoint(x: box.midX - k * rx, y: box.minY)
        )
        path.addCurve(
            to: CGPoint(x: box.maxX, y: box.minY + ry),
            control1: CGPoint(x: box.midX + k * rx, y: box.minY),
            control2: CGPoint(x: box.maxX, y: box.minY + ry - k * ry)
        )
        path.addLine(to: CGPoint(x: box.maxX, y: box.maxY))
        path.closeSubpath()
        return path
    }
}

/// The face itself. `photo` nil draws the frame with its photo place empty (still loading, or veiled with `veil`). With
/// a `style`, the style is drawn instead, in its own art and words (`CardPhotoStyleFace`).
struct CardPhotoFrontFace: View, Equatable {
    let frame: CardPhotoFrame
    let photo: UIImage?
    /// Width over height of the photo place (the photo's shape).
    let aspect: CGFloat
    let caption: String
    let year: Int
    let mailedOn: String?
    var paperGrain: UIImage?
    var grainOpacity = 0.5
    /// "Tap to view Maya’s photo": drawn over the empty photo place while the photo is covered.
    var veil: String?
    /// The studio lays its own crop over the photo place.
    var leavesPhotoPlace = false
    /// A decorated style this build knows; nil draws the frame.
    var style: CardPhotoStyle?
    /// A small face (a list, the mantel, the studio's row): the style's art at its small size.
    var small = false
    /// A style's face in two parts round the studio's crop.
    var part = CardPhotoStylePart.whole
    /// What the card's read says to print under the photo, verbatim; nil prints "CHRISTMAS, {year}" as before.
    var strip: String?

    /// The line under the photo.
    private var yearLine: String {
        strip ?? "CHRISTMAS, \(String(year))"
    }

    var body: some View {
        if let style {
            CardPhotoStyleFace(
                style: style,
                photo: photo,
                aspect: aspect,
                caption: caption,
                year: year,
                paperGrain: paperGrain,
                veil: veil,
                leavesPhotoPlace: leavesPhotoPlace,
                small: small,
                part: part
            )
        } else {
            frameFace
        }
    }

    private var frameFace: some View {
        Canvas(rendersAsynchronously: false) { context, size in
            let u = size.width / 100
            let rect = CGRect(origin: .zero, size: size)
            var face = context
            face.clip(to: Path(roundedRect: rect, cornerRadius: 0.7 * u, style: .continuous))
            face.fill(Path(rect), with: .color(stock))
            let box = CardPhotoFrontLayout.photoBox(frame: frame, aspect: aspect)
            let photoRect = CGRect(x: box.minX * u, y: box.minY * u, width: box.width * u, height: box.height * u)
            if frame == .midnight {
                // The gold hairline 1.6 out from the photo, as the web draws it.
                face.stroke(
                    Path(photoRect.insetBy(dx: -1.6 * u, dy: -1.6 * u)),
                    with: .color(MailPaper.photoGold.opacity(0.9)),
                    lineWidth: 0.28 * u
                )
            }
            drawPhoto(in: face, rect: photoRect, u: u)
            drawWords(in: face, photoRect: photoRect, u: u)
            face.fillPaperGrain(paperGrain, in: rect, u: u, opacity: frame == .midnight ? grainOpacity * 0.4 : grainOpacity)
            face.strokeCardEdges(in: rect, u: u)
        }
        .accessibilityHidden(true)
    }

    private var stock: Color {
        switch frame {
        case .heirloom: MailPaper.photoHeirloom
        case .midnight: MailPaper.photoMidnight
        case .arch: MailPaper.photoArch
        }
    }

    private func outline(_ rect: CGRect) -> Path {
        frame == .arch ? CardPhotoFrontLayout.archPath(rect) : Path(rect)
    }

    private func drawPhoto(in context: GraphicsContext, rect: CGRect, u: CGFloat) {
        let shape = outline(rect)
        guard !leavesPhotoPlace else { return }
        if let photo, photo.size.width > 0, photo.size.height > 0 {
            var place = context
            place.clip(to: shape)
            let scale = max(rect.width / photo.size.width, rect.height / photo.size.height)
            let drawn = CGSize(width: photo.size.width * scale, height: photo.size.height * scale)
            place.draw(
                Image(uiImage: photo),
                in: CGRect(x: rect.midX - drawn.width / 2, y: rect.midY - drawn.height / 2, width: drawn.width, height: drawn.height)
            )
        } else {
            context.fill(shape, with: .color(frame == .midnight ? MailPaper.photoCream.opacity(0.12) : MailPaper.cardRowEdge))
            if let veil {
                let font = CardTableSerif.font(size: 3.4 * u)
                context.drawText(
                    Text(veil).font(Font(font)).foregroundColor(frame == .midnight ? MailPaper.photoCream : MailPaper.cardTextSoft),
                    centeredOn: rect.midX,
                    baseline: rect.midY + CardTableType.baseline(font, lineHeight: 3.4 * u) / 2
                )
            }
        }
        // A crisp border round the photo (Heirloom), a gold hairline (Midnight), a soft line on the arch.
        let edge: Color = switch frame {
        case .heirloom: MailPaper.tablePhotoEdge
        case .midnight: MailPaper.photoGold
        case .arch: MailPaper.cardRowEdge
        }
        context.stroke(shape, with: .color(edge), lineWidth: (frame == .midnight ? 0.3 : 0.25) * u)
    }

    private func drawWords(in context: GraphicsContext, photoRect _: CGRect, u: CGFloat) {
        switch frame {
        case .heirloom:
            if !caption.isEmpty {
                // By hand, smaller for a long line so it stops before the postmark.
                let start = CardTableType.captionSize(caption) * u
                let size = fitted(start, room: 72 * u, in: context) { CardTableType.caption(caption, size: $0) }
                let hand = CardTableType.caption(caption, size: size)
                context.drawText(
                    Text(caption).font(Font(hand)).foregroundColor(MailPaper.cardCaptionInk),
                    x: 4.2 * u,
                    baseline: 107.4 * u + CardTableType.baseline(hand, lineHeight: size)
                )
            }
            drawYear(in: context, x: 4.2 * u, baseline: 114.2 * u, ink: MailPaper.cardYearInk, u: u)
            drawPostmark(in: context, u: u, ink: MailPaper.cardPostmark)
        case .midnight:
            // Where the web sets them: the line in italic serif from 105.6 down, the year from 113.6, 5 in.
            if !caption.isEmpty {
                let size = fitted(serifSize * u, room: 72 * u, in: context) { Self.italicSerif($0) }
                let font = Self.italicSerif(size)
                context.drawText(
                    Text(caption).font(Font(font)).foregroundColor(MailPaper.photoCream),
                    x: 5 * u,
                    baseline: 105.6 * u + CardTableType.baseline(font, lineHeight: size)
                )
            }
            drawYear(in: context, x: 5 * u, baseline: 113.6 * u, ink: MailPaper.photoCream.opacity(0.85), u: u)
            drawPostmark(in: context, u: u, ink: MailPaper.photoGold)
        case .arch:
            // Centred: the line in italic serif from 103.4 down, the year from 112.6, spaced wider. No postmark.
            if !caption.isEmpty {
                let size = fitted(serifSize * u, room: 84 * u, in: context) { Self.italicSerif($0) }
                let font = Self.italicSerif(size)
                context.drawText(
                    Text(caption).font(Font(font)).foregroundColor(MailPaper.cardTextSoft),
                    centeredOn: 50 * u,
                    baseline: 103.4 * u + CardTableType.baseline(font, lineHeight: size)
                )
            }
            let yearFont = CardTableSerif.font(size: 2.2 * u)
            context.drawText(
                Text(yearLine)
                    .font(Font(yearFont))
                    .tracking(2.2 * u * 0.5)
                    .foregroundColor(MailPaper.cardYearInk.opacity(0.7)),
                centeredOn: 50 * u,
                baseline: 112.6 * u + CardTableType.baseline(yearFont, lineHeight: 2.2 * u)
            )
        }
    }

    /// The serif line's size in card units, as the web sizes it for its length.
    private var serifSize: CGFloat {
        min(4.2, 82 / max(1, CGFloat(caption.count) * 0.55))
    }

    /// The serif in italic, for Midnight's and the arch's line.
    private static func italicSerif(_ size: CGFloat) -> UIFont {
        let serif = CardTableSerif.font(size: size)
        guard let italic = serif.fontDescriptor.withSymbolicTraits(.traitItalic) else { return serif }
        return UIFont(descriptor: italic, size: size)
    }

    /// The caption's size, made smaller (to half at most) when the line is wider than `room`.
    private func fitted(_ size: CGFloat, room: CGFloat, in context: GraphicsContext, font: (CGFloat) -> UIFont) -> CGFloat {
        let wide = context.resolve(Text(caption).font(Font(font(size)))).measure(in: CGSize(width: 100_000, height: 100_000)).width
        guard wide > room, wide > 0 else { return size }
        return max(size * 0.5, size * room / wide)
    }

    private func drawYear(in context: GraphicsContext, x: CGFloat, baseline: CGFloat, ink: Color, u: CGFloat) {
        let yearFont = CardTableSerif.font(size: 2.2 * u)
        context.drawText(
            Text(yearLine).font(Font(yearFont)).tracking(2.2 * u * 0.42).foregroundColor(ink),
            x: x,
            baseline: baseline + CardTableType.baseline(yearFont, lineHeight: 2.2 * u)
        )
    }

    private func drawPostmark(in context: GraphicsContext, u: CGFloat, ink: Color) {
        var mark = context
        let box = CGRect(x: 77.5 * u, y: 106.2 * u, width: 20 * u, height: 12 * u)
        mark.translateBy(x: box.midX, y: box.midY)
        mark.rotate(by: .degrees(-3))
        mark.translateBy(x: -box.width / 2, y: -box.height / 2)
        CardTablePostmark.draw(in: mark, width: box.width, day: mailedOn, year: year, ink: ink)
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.frame == rhs.frame && lhs.photo === rhs.photo && lhs.aspect == rhs.aspect && lhs.caption == rhs.caption
            && lhs.year == rhs.year && lhs.mailedOn == rhs.mailedOn && lhs.paperGrain === rhs.paperGrain
            && lhs.grainOpacity == rhs.grainOpacity && lhs.veil == rhs.veil && lhs.leavesPhotoPlace == rhs.leavesPhotoPlace
            && lhs.style == rhs.style && lhs.small == rhs.small && lhs.part == rhs.part && lhs.strip == rhs.strip
    }
}

/// The face off the table (the send flow, Look it over): loads the photo from its route or this phone's upload.
struct CardPhotoFrontPage: View {
    let spec: CardPhotoFrontSpec
    let year: Int
    let mailedOn: String?
    /// The photo on this phone (the sender's, while it uploads), drawn until the stored copy is read.
    var preview: UIImage?
    /// Drawn small (the chosen card beside Who it's for): a style's art at its small size.
    var small = false
    @State private var photo: UIImage?

    var body: some View {
        CardPhotoFrontFace(
            frame: spec.frame,
            photo: photo ?? preview,
            aspect: spec.aspect,
            caption: spec.caption,
            year: spec.mailed?.year ?? year,
            mailedOn: mailedOn ?? spec.mailed?.day,
            paperGrain: CardTableSmallArt.shared.paperGrain,
            grainOpacity: 0.25,
            style: spec.look,
            small: small,
            strip: spec.strip
        )
        .equatable()
        .aspectRatio(CardTableShape.aspect, contentMode: .fit)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(CardPhotoStyleWords.spoken(style: spec.look, caption: spec.caption))
        .task(id: spec.source?.fileId) {
            await CardTableSmallArt.shared.load()
            guard !spec.covered else { return }
            photo = await CardPhotoFrontImage.load(spec.source)
        }
    }
}

/// A photo card's photo as a picture, from memory or its route; nil when it can't be read.
@MainActor
enum CardPhotoFrontImage {
    static func load(_ source: CardMediaSource?) async -> UIImage? {
        guard let source, let data = try? await HolidayCardMediaStore.shared.data(for: source) else { return nil }
        return UIImage(data: data)
    }
}

extension CardTableModel {
    /// A photo card's front is still veiled for this reader.
    var photoFrontVeiled: Bool {
        content.photoFront?.covered == true && !photoFrontUncovered
    }

    /// "Tap to view {first name}’s photo": the photo loads and the front shows it.
    func uncoverPhotoFront() {
        guard let front = content.photoFront, !photoFrontUncovered else { return }
        photoFrontUncovered = true
        Task { @MainActor [weak self] in
            self?.photoFrontImage = await CardPhotoFrontImage.load(front.source)
            // Read for them, the photo is theirs to see in the list and on the mantel too (`front_thumb`, the round on):
            // the Mailbox reads its rows again when it's back.
            if HolidayCardDoors.shared.improved, case let .piece(mailId, _) = front.source {
                NotificationCenter.default.post(name: .mailboxMailChanged, object: mailId)
            }
        }
    }
}
