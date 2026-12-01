//
//  CardPhotoStyleType.swift
//  Pantopus
//
//  The photo styles' lettering (photo styles, 2026-11-30): Pinyon Script, Cormorant Garamond (roman with its weights,
//  and italic) and the caption's hand, Nothing You Could Do; all SIL Open Font License (Resources/Fonts). Each line is
//  set where styles.json says the board's browser set it: on its measured baseline, centred in (or starting at) its box,
//  letter-spaced in em after every letter. A family line too wide shrinks to its fit, never below its own floor; a verse
//  comes in its given lines; the plaid tag's lines are turned; Isaiah's names run round a circle. Drawn with Core Text
//  into the face's context, so foil and gold can fill the letters.
//

import CoreText
import SwiftUI
import UIKit

enum CardPhotoStyleType {
    static let scriptName = "PinyonScript-Regular"
    static let serifName = "CormorantGaramond-Regular"
    static let serifItalicName = "CormorantGaramond-Italic"

    /// The font for a line or run: `script`, `serif` (with its weight and italic) or `pen`.
    static func font(_ family: String, weight: Int?, italic: Bool, size: CGFloat) -> UIFont {
        switch family {
        case "script":
            UIFont(name: scriptName, size: size) ?? UIFont(name: "SnellRoundhand", size: size) ?? .italicSystemFont(ofSize: size)
        case "pen":
            CardTableType.hand(size)
        default:
            serif(weight: weight ?? 400, italic: italic, size: size)
        }
    }

    /// Cormorant Garamond at a weight (its variable `wght` axis, 300 to 700); the system serif if it isn't there.
    static func serif(weight: Int, italic: Bool, size: CGFloat) -> UIFont {
        if let base = UIFont(name: italic ? serifItalicName : serifName, size: size) {
            let wght = 0x7767_6874 // 'wght'
            let varied = base.fontDescriptor.addingAttributes([
                UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): [wght: weight]
            ])
            return UIFont(descriptor: varied, size: size)
        }
        let fallback = CardTableSerif.font(size: size, weight: weight >= 600 ? .semibold : .regular)
        guard italic, let slanted = fallback.fontDescriptor.withSymbolicTraits(.traitItalic) else { return fallback }
        return UIFont(descriptor: slanted, size: size)
    }

    /// A line's words with the family line and year put in; nil when the line is left out (a family line without a
    /// caption, unless it also prints the year).
    static func text(_ word: CardPhotoStyle.Word, caption: String, year: Int) -> String? {
        let family = caption.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        var text = word.text
        if word.role == "family", family.isEmpty {
            guard let without = word.withoutFamily else { return nil }
            text = without
        }
        let digits = String(year)
        text = text
            .replacingOccurrences(of: "{family}", with: family)
            .replacingOccurrences(of: "{year}", with: digits)
            .replacingOccurrences(of: "{yearHead}", with: String(digits.prefix(2)))
            .replacingOccurrences(of: "{yearTail}", with: String(digits.suffix(2)))
        return word.uppercase == true ? text.uppercased() : text
    }

    /// The line as attributed text at `u` points a unit, its runs (the ampersands) set apart.
    static func attributed(_ word: CardPhotoStyle.Word, text: String, u: CGFloat) -> NSAttributedString {
        let size = word.size * u
        let ink = MailPaper.styleUIColor(word.fill.color) ?? .black
        guard let runs = word.runs, word.text == runs.map(\.text).joined() else {
            return NSAttributedString(string: text, attributes: attributes(word, size: size, ink: ink, spacing: word.letterSpacing ?? 0))
        }
        let out = NSMutableAttributedString()
        for run in runs {
            let runSize = size * (run.sizeScale ?? 1)
            let font = font(
                run.font ?? word.font,
                weight: run.weight ?? word.weight,
                italic: run.italic ?? (word.italic == true),
                size: runSize
            )
            let spacing = run.letterSpacing ?? word.letterSpacing ?? 0
            let cased = (run.uppercase ?? (word.uppercase == true)) ? run.text.uppercased() : run.text
            var each = attributes(word, size: runSize, ink: MailPaper.styleUIColor(run.color) ?? ink, spacing: spacing)
            each[.font] = font
            if let shift = run.baselineShift { each[.baselineOffset] = -shift * runSize }
            let piece = NSMutableAttributedString(string: cased, attributes: each)
            if let padding = run.padding, piece.length > 0 {
                // Room either side of the run: after the letter before it, and after its own last letter.
                if out.length > 0 {
                    let before = (out.attribute(.kern, at: out.length - 1, effectiveRange: nil) as? CGFloat) ?? 0
                    out.addAttribute(.kern, value: before + padding * runSize, range: NSRange(location: out.length - 1, length: 1))
                }
                piece.addAttribute(
                    .kern,
                    value: spacing * runSize + padding * runSize,
                    range: NSRange(location: piece.length - 1, length: 1)
                )
            }
            out.append(piece)
        }
        return out
    }

    private static func attributes(
        _ word: CardPhotoStyle.Word,
        size: CGFloat,
        ink: UIColor,
        spacing: CGFloat
    ) -> [NSAttributedString.Key: Any] {
        [
            .font: font(word.font, weight: word.weight, italic: word.italic == true, size: size),
            .kern: spacing * size,
            .foregroundColor: ink
        ]
    }
}

/// Draws one style line into a Core Graphics context whose y runs down.
struct CardPhotoStyleLetterer {
    let book: CardPhotoStyleBook?
    let u: CGFloat
    /// Where the foil's light is (0 to 1); 0.3 at rest.
    var foil: CGFloat = CardPhotoFoil.rest

    func draw(_ word: CardPhotoStyle.Word, caption: String, year: Int, in cg: CGContext) {
        guard let text = CardPhotoStyleType.text(word, caption: caption, year: year), !text.isEmpty else { return }
        cg.saveGState()
        defer { cg.restoreGState() }
        if let turn = word.rotate, turn.origin.count == 2 {
            let origin = CGPoint(x: turn.origin[0] * u, y: turn.origin[1] * u)
            cg.translateBy(x: origin.x, y: origin.y)
            cg.rotate(by: turn.angle * .pi / 180)
            cg.translateBy(x: -origin.x, y: -origin.y)
        }
        cg.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        if let circle = word.path {
            drawRing(word, text: text, circle: circle, in: cg)
            return
        }
        let lines = (word.lines?.isEmpty == false ? word.lines : nil)?
            .map { word.uppercase == true ? $0.uppercased() : $0 } ?? [text]
        let placed = lines.enumerated().map { index, line in
            place(word, line: CTLineCreateWithAttributedString(CardPhotoStyleType.attributed(word, text: line, u: u)), index: index)
        }
        paint(word, in: cg, bounds: bounds(word, placed: placed)) { cg in
            for each in placed {
                cg.saveGState()
                cg.translateBy(x: each.origin.x, y: each.origin.y)
                cg.scaleBy(x: each.scale, y: each.scale)
                cg.textPosition = .zero
                CTLineDraw(each.line, cg)
                cg.restoreGState()
            }
        }
    }

    // MARK: Placing

    private struct Placed {
        let line: CTLine
        /// Where its baseline starts, in points.
        let origin: CGPoint
        let width: CGFloat
        let scale: CGFloat
    }

    /// A line on its baseline: centred in its box or starting at it; a family line too wide shrinks about the box's
    /// middle to its fit, never below its floor.
    private func place(_ word: CardPhotoStyle.Word, line: CTLine, index: Int) -> Placed {
        let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        let box = word.box ?? CardPhotoStyle.Word.Span(x: 0, w: 100)
        var scale: CGFloat = 1
        if let fit = word.fit, width > fit.width * u, width > 0 {
            scale = max(fit.min, fit.width * u / width)
        }
        let drawn = width * scale
        let x = word.align == "left" ? box.x * u : (box.x + box.w / 2) * u - drawn / 2
        let step = (word.lineHeight ?? 1) * word.size * u * CGFloat(index)
        return Placed(line: line, origin: CGPoint(x: x, y: (word.baseline ?? 0) * u + step), width: drawn, scale: scale)
    }

    /// The box a fill spans: the board's line box, `lineHeight` sizes tall from `top`, as wide as its box.
    private func bounds(_ word: CardPhotoStyle.Word, placed: [Placed]) -> CGRect {
        let box = word.box ?? CardPhotoStyle.Word.Span(x: 0, w: 100)
        let height = (word.lineHeight ?? 1) * word.size * u
        let top = word.top.map { $0 * u } ?? (word.baseline ?? 0) * u - height * 0.75
        return CGRect(x: box.x * u, y: top, width: box.w * u, height: height * CGFloat(max(1, placed.count)))
    }

    // MARK: Painting

    /// Paints `glyphs` in the line's fill, once under each of its shadows (the letters' own shadows, as the board's
    /// text-shadow and drop-shadow cast them).
    private func paint(_ word: CardPhotoStyle.Word, in cg: CGContext, bounds: CGRect, glyphs: (CGContext) -> Void) {
        let shadows: [CardPhotoStyle.Word.Shadow?] = (word.shadows ?? []).isEmpty ? [nil] : (word.shadows ?? [])
        for shadow in shadows {
            cg.saveGState()
            if let shadow {
                cg.setShadow(
                    offset: CGSize(width: shadow.x * u, height: shadow.y * u),
                    blur: shadow.blur * u,
                    color: MailPaper.styleUIColor(shadow.color)?.cgColor
                )
            }
            cg.beginTransparencyLayer(auxiliaryInfo: nil)
            glyphs(cg)
            if word.fill.color == nil {
                cg.setBlendMode(.sourceIn)
                if let kind = word.fill.foil {
                    CardPhotoFoil.fill(cg, box: bounds, foil: book?.foil?[kind], position: foil)
                } else if let name = word.fill.gradient, let gradient = book?.gradients[name] {
                    CardPhotoStyleInk.linear(gradient, in: cg, box: bounds)
                }
            }
            cg.endTransparencyLayer()
            cg.restoreGState()
        }
    }

    /// Isaiah's names round the circle, clockwise from its top, standing on it, spread to the text's length.
    private func drawRing(_ word: CardPhotoStyle.Word, text: String, circle: CardPhotoStyle.Word.Circle, in cg: CGContext) {
        let size = word.size * u
        let font = CardPhotoStyleType.font(word.font, weight: word.weight, italic: word.italic == true, size: size)
        let ink = MailPaper.styleUIColor(word.fill.color) ?? .black
        let letters = text.map { String($0) }
        let lines = letters.map { letter in
            CTLineCreateWithAttributedString(NSAttributedString(string: letter, attributes: [.font: font, .foregroundColor: ink]))
        }
        let advances = lines.map { CGFloat(CTLineGetTypographicBounds($0, nil, nil, nil)) }
        let spacing = (word.letterSpacingUnits ?? 0) * u
        let natural = advances.reduce(0, +) + spacing * CGFloat(letters.count)
        let extra = letters.isEmpty ? 0 : (circle.textLength * u - natural) / CGFloat(letters.count)
        let radius = circle.r * u
        let center = CGPoint(x: circle.cx * u, y: circle.cy * u)
        let ring = CGRect(x: center.x - radius - size, y: center.y - radius - size, width: 2 * (radius + size), height: 2 * (radius + size))
        paint(word, in: cg, bounds: ring) { cg in
            var along: CGFloat = 0
            for (index, line) in lines.enumerated() {
                let middle = along + advances[index] / 2
                // From the top, clockwise: the angle from straight up, as the letter's middle reaches it.
                let angle = middle / radius
                cg.saveGState()
                cg.translateBy(x: center.x + radius * sin(angle), y: center.y - radius * cos(angle))
                cg.rotate(by: angle)
                cg.textPosition = CGPoint(x: -advances[index] / 2, y: 0)
                CTLineDraw(line, cg)
                cg.restoreGState()
                along += advances[index] + spacing + extra
            }
        }
    }
}

/// The foil's gold, as the board's `.foil`: a gradient at its angle, 3.2 times as wide as the line's box, slid across
/// it by `position` (0 to 1, the board's background-position): 0.3 at rest; the table's light moves it.
enum CardPhotoFoil {
    static let rest: CGFloat = 0.3

    static func fill(_ cg: CGContext, box: CGRect, foil: CardPhotoStyleBook.Foil?, position: CGFloat) {
        guard let foil, let gradient = CardPhotoStyleInk.gradient(foil.stops) else { return }
        let sheet = CGRect(x: box.minX - 2.2 * box.width * position, y: box.minY, width: 3.2 * box.width, height: box.height)
        let points = CardTableGradientPoints(degrees: foil.angle, width: sheet.width, height: sheet.height)
        cg.drawLinearGradient(
            gradient,
            start: CGPoint(x: sheet.minX + points.start.x * sheet.width, y: sheet.minY + points.start.y * sheet.height),
            end: CGPoint(x: sheet.minX + points.end.x * sheet.width, y: sheet.minY + points.end.y * sheet.height),
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
    }
}

/// Gradients from the table: `[location, colour, alpha]` stops.
enum CardPhotoStyleInk {
    static func gradient(_ stops: [[CardPhotoStyleValue]]) -> CGGradient? {
        var colors: [CGColor] = []
        var locations: [CGFloat] = []
        for stop in stops {
            guard stop.count > 1, let location = stop[0].number, let color = MailPaper.styleUIColor(stop[1].text) else { continue }
            let alpha = stop.count > 2 ? stop[2].number ?? 1 : 1
            colors.append(color.withAlphaComponent(alpha).cgColor)
            locations.append(location)
        }
        return CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: locations)
    }

    static func gradient(_ named: CardPhotoStyleBook.Gradient) -> CGGradient? {
        gradient(named.stops)
    }

    /// The same stops as a SwiftUI gradient.
    static func swiftGradient(_ stops: [[CardPhotoStyleValue]]) -> Gradient {
        Gradient(stops: stops.compactMap { stop in
            guard stop.count > 1, let location = stop[0].number, let color = MailPaper.styleUIColor(stop[1].text) else { return nil }
            let alpha = stop.count > 2 ? stop[2].number ?? 1 : 1
            return Gradient.Stop(color: Color(uiColor: color.withAlphaComponent(alpha)), location: location)
        })
    }

    /// A linear gradient across `box`, from and to as shares of it.
    static func linear(_ named: CardPhotoStyleBook.Gradient, in cg: CGContext, box: CGRect) {
        guard let gradient = gradient(named) else { return }
        let from = named.from ?? [0, 0]
        let to = named.to ?? [1, 1]
        cg.drawLinearGradient(
            gradient,
            start: CGPoint(x: box.minX + from[0] * box.width, y: box.minY + from[1] * box.height),
            end: CGPoint(x: box.minX + to[0] * box.width, y: box.minY + to[1] * box.height),
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
    }
}
