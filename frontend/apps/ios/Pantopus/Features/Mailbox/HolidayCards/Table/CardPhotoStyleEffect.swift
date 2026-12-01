//
//  CardPhotoStyleEffect.swift
//  Pantopus
//
//  A decorated photo style on the card table (photo styles, 2026-11-30): its effects move, as styles.json times them
//  (the board's CSS keyframes: each element its own duration and delay, the easing within each segment), and its foil
//  follows the table's tilt light. Snow falls over the face, the bulbs twinkle, a star glows, the small stars and Silent
//  Night's windows breathe, a light travels round Isaiah's ring, and Glory's rays and warmth flicker; all of it under
//  the photo, so nothing moves over a face. With Reduce Motion or Low Power Mode, and everywhere off the table, the
//  still frame (`CardPhotoStyleStill`).
//

import SwiftUI
import UIKit

/// The style's front on the table: the stock and art under everything, the moving effects, the photo with the art and
/// words over it, the foil in the light, and the paper's grain over all.
struct CardPhotoStyleTableFront: View {
    let style: CardPhotoStyle
    let photo: UIImage?
    let aspect: CGFloat
    let caption: String
    let year: Int
    let paperGrain: UIImage?
    let veil: String?
    /// The effects move (the table is up, its moods move, the front faces you).
    let live: Bool
    /// Where the foil's light is, 0 to 1 (0.3 at rest).
    let foil: CGFloat
    @State private var layers: CardPhotoStyleLayerPair

    init(
        style: CardPhotoStyle,
        photo: UIImage?,
        aspect: CGFloat,
        caption: String,
        year: Int,
        paperGrain: UIImage?,
        veil: String?,
        live: Bool,
        foil: CGFloat
    ) {
        self.style = style
        self.photo = photo
        self.aspect = aspect
        self.caption = caption
        self.year = year
        self.paperGrain = paperGrain
        self.veil = veil
        self.live = live
        self.foil = foil
        _layers = State(initialValue: CardPhotoStyleLayers.cached(style, shape: style.shapeKey(aspect: aspect), small: false))
    }

    var body: some View {
        let shape = style.shapeKey(aspect: aspect)
        ZStack {
            CardPhotoStyleLayerCanvas(drawing: drawing(.ground)).equatable()
            CardPhotoStyleMotion(style: style, sprites: layers.sprites, live: live)
            CardPhotoStyleLayerCanvas(drawing: drawing(.top)).equatable()
            if style.words.contains(where: { $0.fill.foil != nil }) {
                CardPhotoStyleFoilCanvas(style: style, caption: caption, year: year, position: live ? foil : CardPhotoFoil.rest)
                    .equatable()
            }
            if style.grain > 0 {
                CardPhotoStyleLayerCanvas(drawing: drawing(.finish)).equatable()
                    .blendMode(.multiply)
            }
        }
        .task(id: "\(style.id) \(shape)") {
            let loaded = await CardPhotoStyleLayers.load(style, shape: shape, small: false)
            if loaded != layers { layers = loaded }
        }
        .accessibilityHidden(true)
    }

    private func drawing(_ part: CardPhotoStylePart) -> CardPhotoStyleDrawing {
        CardPhotoStyleDrawing(
            style: style,
            layers: layers,
            photo: photo,
            aspect: aspect,
            caption: caption,
            year: year,
            paperGrain: paperGrain,
            veil: veil,
            leavesPhotoPlace: false,
            part: part
        )
    }
}

extension CardPhotoStyleTableFront {
    /// A style's front on the card table: veiled while covered; its effects move only while the moods move (not with
    /// Reduce Motion or Low Power Mode), the card is out, its front faces up and it isn't being sealed (the reader's table
    /// and "Open it the way they will" only); its foil follows the table's light.
    @MainActor
    init(
        style: CardPhotoStyle,
        front: CardPhotoFrontSpec,
        content: CardTableContent,
        model: CardTableModel,
        pose: CardTablePose,
        paperGrain: UIImage?
    ) {
        self.init(
            style: style,
            photo: model.photoFrontImage,
            aspect: front.aspect,
            caption: front.caption,
            year: content.year,
            paperGrain: paperGrain,
            veil: model.photoFrontVeiled ? "Tap to view \(content.firstName)’s photo" : nil,
            live: model.moodMoves && model.isReady && model
                .sendingSetup == nil && (pose.spread > 0 || cos(pose.cardAngle * .pi / 180) >= 0),
            foil: min(1, max(0, 0.5 + pose.lightX * 0.45))
        )
    }
}

/// One still part of the face, drawn again only when what it shows changes.
private struct CardPhotoStyleLayerCanvas: View, Equatable {
    let drawing: CardPhotoStyleDrawing

    var body: some View {
        Canvas(rendersAsynchronously: false) { context, size in
            drawing.draw(in: context, size: size)
        }
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.drawing.same(as: rhs.drawing)
    }
}

/// The foil words alone, their gold slid to the light.
private struct CardPhotoStyleFoilCanvas: View, Equatable {
    let style: CardPhotoStyle
    let caption: String
    let year: Int
    let position: CGFloat

    var body: some View {
        Canvas(rendersAsynchronously: false) { context, size in
            let u = size.width / 100
            var letterer = CardPhotoStyleLetterer(book: CardPhotoStyles.book, u: u)
            letterer.foil = position
            context.withCGContext { cg in
                for word in style.words where word.fill.foil != nil {
                    letterer.draw(word, caption: caption, year: year, in: cg)
                }
            }
        }
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.style == rhs.style && lhs.caption == rhs.caption && lhs.year == rhs.year && abs(lhs.position - rhs.position) < 0.002
    }
}

/// The effects, moving at up to 30 frames a second while `live`, else at their still frame.
private struct CardPhotoStyleMotion: View {
    let style: CardPhotoStyle
    let sprites: [String: UIImage]
    let live: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !live)) { timeline in
            let time = timeline.date.timeIntervalSinceReferenceDate
            ZStack {
                Canvas(rendersAsynchronously: true) { context, size in
                    let u = size.width / 100
                    let face = Self.clipped(context, size: size)
                    if live, let snow = style.effects.first(where: { $0.type == "snow" }) {
                        CardPhotoStyleSnow.draw(snow, at: time, in: face, u: u)
                    }
                    CardPhotoStyleStill.draw(style, sprites: sprites, in: face, u: u, softLight: false) { effect in
                        live ? CardPhotoStyleTiming.moment(effect, at: time) : nil
                    }
                }
                if style.effects.contains(where: { $0.blend == "softLight" }) {
                    // Glory's warmth blends in soft light with the card under it.
                    Canvas(rendersAsynchronously: true) { context, size in
                        let face = Self.clipped(context, size: size)
                        CardPhotoStyleStill.draw(style, sprites: sprites, in: face, u: size.width / 100, softLight: true) { effect in
                            live ? CardPhotoStyleTiming.moment(effect, at: time) : nil
                        }
                    }
                    .blendMode(.softLight)
                }
            }
        }
        .allowsHitTesting(false)
    }

    private static func clipped(_ context: GraphicsContext, size: CGSize) -> GraphicsContext {
        var face = context
        face.clip(to: Path(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: size.width * 0.007, style: .continuous))
        return face
    }
}

/// The board's keyframes, played: each element loops on its own duration, started `delay` in (a negative delay starts
/// it that far through), eased within each segment.
enum CardPhotoStyleTiming {
    static func moment(_ effect: CardPhotoStyle.Effect, at time: Double) -> CardPhotoStyleStill.Moment? {
        guard let duration = effect.duration, duration > 0 else { return nil }
        let phase = progress(time, duration: duration, delay: effect.delay ?? 0)
        guard let frames = CardPhotoStyles.book?.keyframes[effect.type]?.frames else { return nil }
        if effect.type == "ring" {
            // The dash's offset 0 to −236, linear: the light runs clockwise round the ring.
            let to = frames.to?.number ?? -236
            return CardPhotoStyleStill.Moment(offset: CGFloat(phase) * to)
        }
        guard let keys = frames.frames, !keys.isEmpty else { return nil }
        let values = value(keys, at: CGFloat(phase))
        return CardPhotoStyleStill.Moment(
            opacity: Double(values.first ?? 1),
            scale: values.count > 1 ? values[1] : 1
        )
    }

    /// Where a loop is (0 to 1) at `time`.
    static func progress(_ time: Double, duration: Double, delay: Double) -> Double {
        let elapsed = time - delay
        let turns = elapsed / duration
        return turns - floor(turns)
    }

    /// The values at `at` between keyframes `[at, value…]`, eased in and out within the segment.
    static func value(_ keys: [[CGFloat]], at progress: CGFloat) -> [CGFloat] {
        guard let first = keys.first else { return [] }
        var previous = first
        for key in keys.dropFirst() {
            guard let at = key.first, let from = previous.first else { continue }
            if progress <= at {
                let span = max(0.0001, at - from)
                let eased = easeInOut((progress - from) / span)
                return zip(previous.dropFirst(), key.dropFirst()).map { $0 + ($1 - $0) * eased }
            }
            previous = key
        }
        return Array(previous.dropFirst())
    }

    /// CSS `ease-in-out`: cubic-bezier(0.42, 0, 0.58, 1).
    static func easeInOut(_ x: CGFloat) -> CGFloat {
        let x = min(1, max(0, x))
        // Solve the bezier's x for its parameter, then read its y.
        var t = x
        for _ in 0..<6 {
            let current = bezier(t, 0.42, 0.58) - x
            let slope = bezierSlope(t, 0.42, 0.58)
            guard abs(slope) > 1e-5 else { break }
            t -= current / slope
        }
        return bezier(min(1, max(0, t)), 0, 1)
    }

    private static func bezier(_ t: CGFloat, _ p1: CGFloat, _ p2: CGFloat) -> CGFloat {
        let u = 1 - t
        return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t
    }

    private static func bezierSlope(_ t: CGFloat, _ p1: CGFloat, _ p2: CGFloat) -> CGFloat {
        let u = 1 - t
        return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2)
    }
}

/// Snowfall's flakes: each falls from above the face to below it in its own time and sways side to side, a soft dot
/// or a six-armed flake.
enum CardPhotoStyleSnow {
    static func draw(_ effect: CardPhotoStyle.Effect, at time: Double, in context: GraphicsContext, u: CGFloat) {
        guard let flakes = effect.flakes, let snow = CardPhotoStyles.book?.snow else { return }
        let dot = CardPhotoStyleInk.swiftGradient(snow.dot.stops)
        for flake in flakes {
            let fall = CardPhotoStyleTiming.progress(time, duration: flake.fall.duration, delay: flake.fall.delay)
            // Alternate: there and back, eased each way.
            let swayTurn = CardPhotoStyleTiming.progress(time, duration: flake.sway.duration * 2, delay: flake.sway.delay)
            let swing = CardPhotoStyleTiming.easeInOut(CGFloat(swayTurn < 0.5 ? swayTurn * 2 : 2 - swayTurn * 2))
            let side = -2.2 + 4.4 * swing
            let turn = -20 + 40 * swing
            let box = flake.kind == "dot" ? flake.size : flake.size * 1.7
            let center = CGPoint(x: (flake.left + side + box / 2) * u, y: (-14 + 146 * CGFloat(fall) + box / 2) * u)
            var each = context
            each.opacity = flake.opacity
            if flake.kind == "dot" {
                let radius = 0.7071 * flake.size * u
                each.fill(
                    Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)),
                    with: .radialGradient(dot, center: center, startRadius: 0, endRadius: radius)
                )
                continue
            }
            let glyph = flake.kind == "flake2" ? snow.flake2 : flake.kind == "flake3" ? snow.flake3 : snow.flake1
            each.translateBy(x: center.x, y: center.y)
            each.rotate(by: .degrees(Double(turn)))
            let scale = box * u / 20
            each.scaleBy(x: scale, y: scale)
            for arm in glyph.paths {
                var turned = each
                turned.rotate(by: .degrees(arm.rotate))
                turned.stroke(
                    CardPhotoStyleSnowPath.path(arm.d),
                    with: .color(MailPaper.styleInk(glyph.stroke)),
                    style: StrokeStyle(lineWidth: glyph.width, lineCap: .round)
                )
            }
        }
    }
}
