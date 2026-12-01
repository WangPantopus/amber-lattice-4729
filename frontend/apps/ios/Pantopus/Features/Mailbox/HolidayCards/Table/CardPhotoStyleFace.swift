//
//  CardPhotoStyleFace.swift
//  Pantopus
//
//  A decorated photo style's face (photo styles, 2026-11-30), drawn from styles.json in the drawing guide's order on a
//  100 by 120 face: the back layer (its stock colour until it comes), the effects at their still frame, the photo in
//  its window and mask, the over layer, the words, the paper grain and the card's soft edges. The table lays the
//  effects' motion over it (`CardPhotoStyleEffect`); everywhere else it is a still picture.
//

import SwiftUI
import UIKit

/// Which part of a style's face to draw: all of it; or, the studio's crop between them, what lies under the photo and
/// what lies over it; or, on the table round the moving effects and foil, the stock and back layer (`ground`), the
/// photo with the art and plain words over it (`top`) and the paper's grain (`finish`).
enum CardPhotoStylePart: Equatable {
    case whole, under, over, ground, top, finish
}

struct CardPhotoStyleFace: View {
    let style: CardPhotoStyle
    let photo: UIImage?
    let aspect: CGFloat
    let caption: String
    let year: Int
    let paperGrain: UIImage?
    let veil: String?
    let leavesPhotoPlace: Bool
    let small: Bool
    var part = CardPhotoStylePart.whole
    @State private var layers: CardPhotoStyleLayerPair

    init(
        style: CardPhotoStyle,
        photo: UIImage?,
        aspect: CGFloat,
        caption: String,
        year: Int,
        paperGrain: UIImage?,
        veil: String?,
        leavesPhotoPlace: Bool,
        small: Bool,
        part: CardPhotoStylePart = .whole
    ) {
        self.style = style
        self.photo = photo
        self.aspect = aspect
        self.caption = caption
        self.year = year
        self.paperGrain = paperGrain
        self.veil = veil
        self.leavesPhotoPlace = leavesPhotoPlace
        self.small = small
        self.part = part
        _layers = State(initialValue: CardPhotoStyleLayers.cached(style, shape: style.shapeKey(aspect: aspect), small: small))
    }

    var body: some View {
        let drawing = CardPhotoStyleDrawing(
            style: style,
            layers: layers,
            photo: photo,
            aspect: aspect,
            caption: caption,
            year: year,
            paperGrain: paperGrain,
            veil: veil,
            leavesPhotoPlace: leavesPhotoPlace,
            part: part
        )
        let shape = style.shapeKey(aspect: aspect)
        Canvas(rendersAsynchronously: false) { context, size in
            drawing.draw(in: context, size: size)
        }
        .task(id: "\(style.id) \(shape) \(small)") {
            let loaded = await CardPhotoStyleLayers.load(style, shape: shape, small: small)
            if loaded != layers { layers = loaded }
        }
        .accessibilityHidden(true)
    }
}

/// The drawing itself, in face units scaled to the face's width.
struct CardPhotoStyleDrawing {
    let style: CardPhotoStyle
    let layers: CardPhotoStyleLayerPair
    let photo: UIImage?
    let aspect: CGFloat
    let caption: String
    let year: Int
    let paperGrain: UIImage?
    let veil: String?
    let leavesPhotoPlace: Bool
    var part = CardPhotoStylePart.whole

    func draw(in context: GraphicsContext, size: CGSize) {
        let u = size.width / 100
        let rect = CGRect(origin: .zero, size: size)
        var face = context
        face.clip(to: Path(roundedRect: rect, cornerRadius: 0.7 * u, style: .continuous))
        if [.whole, .under, .ground].contains(part) {
            if let back = layers.back {
                face.draw(Image(uiImage: back), in: rect)
            } else {
                face.fill(Path(rect), with: .color(MailPaper.styleInk(style.stock)))
            }
        }
        if part == .whole || part == .under { CardPhotoStyleStill.draw(style, sprites: layers.sprites, in: face, u: u) }
        if [.whole, .under, .top].contains(part) { drawPhoto(in: face, u: u) }
        if [.whole, .over, .top].contains(part) {
            if let over = layers.over { face.draw(Image(uiImage: over), in: rect) }
            let letterer = CardPhotoStyleLetterer(book: CardPhotoStyles.book, u: u)
            face.withCGContext { cg in
                // On the table the foil words are drawn apart, in the moving light.
                for word in style.words where part != .top || word.fill.foil == nil {
                    letterer.draw(word, caption: caption, year: year, in: cg)
                }
            }
        }
        if part == .whole || part == .finish, style.grain > 0 {
            face.fillPaperGrain(paperGrain, in: rect, u: u, opacity: style.grain)
        }
        if part == .whole || part == .top { face.strokeCardEdges(in: rect, u: u) }
    }

    /// The same picture as `other` draws (so a part on the table isn't drawn again for nothing).
    func same(as other: Self) -> Bool {
        style == other.style && layers == other.layers && photo === other.photo && aspect == other.aspect
            && caption == other.caption && year == other.year && paperGrain === other.paperGrain && veil == other.veil
            && leavesPhotoPlace == other.leavesPhotoPlace && part == other.part
    }

    // MARK: The photo

    private func drawPhoto(in context: GraphicsContext, u: CGFloat) {
        guard !leavesPhotoPlace else { return }
        let box = CardPhotoFrontLayout.photoBox(frame: style.frame, style: style, aspect: aspect)
        let rect = CGRect(x: box.minX * u, y: box.minY * u, width: box.width * u, height: box.height * u)
        let outline = CardPhotoFrontLayout.outline(rect, frame: style.frame, style: style, u: u)
        if let photo, photo.size.width > 0, photo.size.height > 0 {
            var place = context
            place.clip(to: outline)
            place.addFilter(.contrast(1.02))
            place.addFilter(.saturation(1.03))
            // It fills its box; a full-bleed style crops it at its focus.
            let scale = max(rect.width / photo.size.width, rect.height / photo.size.height)
            let drawn = CGSize(width: photo.size.width * scale, height: photo.size.height * scale)
            let focus = style.window.focus ?? [0.5, 0.5]
            let origin = CGPoint(
                x: rect.minX + (rect.width - drawn.width) * (focus.first ?? 0.5),
                y: rect.minY + (rect.height - drawn.height) * (focus.last ?? 0.5)
            )
            place.draw(Image(uiImage: photo), in: CGRect(origin: origin, size: drawn))
            return
        }
        context.fill(outline, with: .color(MailPaper.cardRowEdge))
        guard let veil else { return }
        // "Tap to view Maya’s photo" in a soft white pill, centred in the window, as the board veils it.
        let font = CardTableSerif.font(size: 3.4 * u)
        let text = context.resolve(Text(veil).font(Font(font)).foregroundColor(MailPaper.cardTextSoft))
        let measured = text.measure(in: CGSize(width: rect.width, height: rect.height))
        let pill = CGRect(
            x: rect.midX - measured.width / 2 - 3.8 * u,
            y: rect.midY - measured.height / 2 - 2 * u,
            width: measured.width + 7.6 * u,
            height: measured.height + 4 * u
        )
        var veiled = context
        veiled.clip(to: outline)
        veiled.fill(Path(roundedRect: pill, cornerRadius: pill.height / 2), with: .color(.white.opacity(0.55)))
        veiled.draw(text, at: CGPoint(x: rect.midX, y: rect.midY), anchor: .center)
    }
}

/// What a style's front says: VoiceOver's words for it.
enum CardPhotoStyleWords {
    /// "A photo card, Red Linen: Merry Christmas, The Huber Family"; a frame: "A photo card: {caption}".
    static func spoken(style: CardPhotoStyle?, caption: String) -> String {
        let line = caption.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard let style else { return line.isEmpty ? "A photo card" : "A photo card: \(line)" }
        return "A photo card, \(style.spoken)" + (line.isEmpty ? "" : ", \(line)")
    }
}
