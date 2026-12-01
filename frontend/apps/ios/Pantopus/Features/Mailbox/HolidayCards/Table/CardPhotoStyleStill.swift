//
//  CardPhotoStyleStill.swift
//  Pantopus
//
//  A style's effects at their still frame (photo styles, 2026-11-30), under the photo, as every face but the live
//  table shows them: String Lights' bulb glows lit, a star's glow, the small stars at their own brightness, Silent
//  Night's lit windows, the light at the start of Isaiah's ring and Glory's rays and warmth. Snow shows no flakes
//  still; foil rests at 0.3 (in the words). `opacity` and `scale` let the table move each one (nil: still).
//

import SwiftUI
import UIKit

enum CardPhotoStyleStill {
    /// Each effect's look at a moment: its opacity and scale (glows), and the ring's light's offset along it.
    struct Moment {
        var opacity: Double = 1
        var scale: CGFloat = 1
        var offset: CGFloat = 0
    }

    /// `softLight`: only the effects that blend in soft light (Glory's warmth), else only the rest; nil: all of them, each
    /// in its own blend (a whole face).
    static func draw(
        _ style: CardPhotoStyle,
        sprites: [String: UIImage],
        in context: GraphicsContext,
        u: CGFloat,
        softLight: Bool? = nil,
        moment: (CardPhotoStyle.Effect) -> Moment? = { _ in nil }
    ) {
        for effect in style.effects {
            let soft = effect.blend == "softLight"
            if let softLight, soft != softLight { continue }
            var layer = context
            if soft, softLight == nil { layer.blendMode = .softLight }
            draw(effect, sprites: sprites, in: layer, u: u, moment: moment(effect))
        }
    }

    static func draw(
        _ effect: CardPhotoStyle.Effect,
        sprites: [String: UIImage],
        in context: GraphicsContext,
        u: CGFloat,
        moment: Moment?
    ) {
        switch effect.type {
        case "twinkle", "glow":
            drawGlow(effect, in: context, u: u, moment: moment ?? Moment())
        case "starTwinkle":
            drawStar(effect, in: context, u: u, opacity: moment?.opacity ?? effect.opacity ?? 1)
        case "windowGlow":
            drawWindow(effect, in: context, u: u, opacity: moment?.opacity ?? 1)
        case "ring":
            drawRing(effect, in: context, u: u, offset: moment?.offset ?? 0)
        case "candle":
            drawSprite(effect, sprites: sprites, in: context, u: u, opacity: moment?.opacity ?? 1)
        default:
            break
        }
    }

    /// A radial glow filling its ellipse, scaled about its centre.
    private static func drawGlow(_ effect: CardPhotoStyle.Effect, in context: GraphicsContext, u: CGFloat, moment: Moment) {
        guard let cx = effect.cx, let cy = effect.cy, let rx = effect.rx, let ry = effect.ry,
              let name = effect.gradient, let gradient = CardPhotoStyles.book?.gradients[name] else { return }
        let center = CGPoint(x: cx * u, y: cy * u)
        let radius = CGSize(width: rx * u * moment.scale, height: ry * u * moment.scale)
        let rect = CGRect(x: center.x - radius.width, y: center.y - radius.height, width: radius.width * 2, height: radius.height * 2)
        var glow = context
        glow.opacity = moment.opacity
        // An ellipse's gradient: a circle's, stretched to it.
        glow.translateBy(x: center.x, y: center.y)
        glow.scaleBy(x: 1, y: radius.height / max(0.001, radius.width))
        glow.translateBy(x: -center.x, y: -center.y)
        let circle = CGRect(x: rect.minX, y: center.y - radius.width, width: rect.width, height: rect.width)
        glow.fill(
            Path(ellipseIn: circle),
            with: .radialGradient(CardPhotoStyleInk.swiftGradient(gradient.stops), center: center, startRadius: 0, endRadius: radius.width)
        )
    }

    private static func drawStar(_ effect: CardPhotoStyle.Effect, in context: GraphicsContext, u: CGFloat, opacity: Double) {
        guard let cx = effect.cx, let cy = effect.cy, let rx = effect.rx else { return }
        let ry = effect.ry ?? rx
        var star = context
        star.opacity = opacity
        star.fill(
            Path(ellipseIn: CGRect(x: (cx - rx) * u, y: (cy - ry) * u, width: rx * 2 * u, height: ry * 2 * u)),
            with: .color(MailPaper.styleInk(effect.color))
        )
    }

    private static func drawWindow(_ effect: CardPhotoStyle.Effect, in context: GraphicsContext, u: CGFloat, opacity: Double) {
        guard let x = effect.x, let y = effect.y, let w = effect.w, let h = effect.h else { return }
        var lit = context
        lit.opacity = opacity
        let rect = CGRect(x: x * u, y: y * u, width: w * u, height: h * u)
        let corner = CGSize(width: (effect.rx ?? 0) * u, height: (effect.ry ?? effect.rx ?? 0) * u)
        lit.fill(Path(roundedRect: rect, cornerSize: corner), with: .color(MailPaper.styleInk(effect.color)))
    }

    /// The ring's light: a short dash on the circle, from its rightmost point clockwise, moved along by `offset`.
    private static func drawRing(_ effect: CardPhotoStyle.Effect, in context: GraphicsContext, u: CGFloat, offset: CGFloat) {
        guard let cx = effect.cx, let cy = effect.cy, let r = effect.r else { return }
        var circle = Path()
        circle.addArc(center: CGPoint(x: cx * u, y: cy * u), radius: r * u, startAngle: .zero, endAngle: .degrees(360), clockwise: false)
        let dash = (effect.dash ?? [18, 218]).map { $0 * u }
        // The board's dash offset, as a phase into the pattern (kept positive).
        let period = max(1, dash.reduce(0, +))
        var phase = (offset * u).truncatingRemainder(dividingBy: period)
        if phase < 0 { phase += period }
        context.stroke(
            circle,
            with: .color(MailPaper.styleInk(effect.stroke)),
            style: StrokeStyle(lineWidth: (effect.width ?? 0.7) * u, lineCap: .round, dash: dash, dashPhase: phase)
        )
    }

    /// One of Glory's pictures over the whole face (the caller sets the warmth's soft light).
    private static func drawSprite(
        _ effect: CardPhotoStyle.Effect,
        sprites: [String: UIImage],
        in context: GraphicsContext,
        u: CGFloat,
        opacity: Double
    ) {
        guard let name = effect.sprite, let picture = sprites[name] else { return }
        var layer = context
        layer.opacity = opacity
        layer.draw(Image(uiImage: picture), in: CGRect(x: 0, y: 0, width: 100 * u, height: 120 * u))
    }
}
