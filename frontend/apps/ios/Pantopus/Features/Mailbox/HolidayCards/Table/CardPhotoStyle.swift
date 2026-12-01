//
//  CardPhotoStyle.swift
//  Pantopus
//
//  The decorated photo-card styles (photo styles, 2026-11-30): a style prints its own greeting and the year around the
//  sender's photo, and the caption becomes the family line. Every app reads the same table, bundled byte for byte:
//  `CardPhotoStyles.json` is the contract's `styles.json`, written from the board by the web (its drawing guide is the
//  contract's STYLES-JSON.md). It holds each style's name, family, fallback frame, mood, photo window per shape, art
//  layer files per shape, words and effects, in face units (100 by 120). A card carries its style in `front.style` and
//  its fallback in `front.frame`; a style this build doesn't know draws as that frame.
//

import CoreGraphics
import Foundation

/// The whole table: the styles, and what they share (files, gradients, foil, timings, snow).
struct CardPhotoStyleBook: Decodable {
    struct Files: Decodable {
        let base: String
        let sizes: [Int]
    }

    struct Gradient: Decodable {
        let kind: String
        /// `[location, colour, alpha]`.
        let stops: [[CardPhotoStyleValue]]
        let from: [CGFloat]?
        let to: [CGFloat]?
    }

    struct Foil: Decodable {
        let angle: Double
        /// `[location, colour]`.
        let stops: [[CardPhotoStyleValue]]
    }

    /// The two foils (on dark stock and on light), beside the notes on how they move.
    struct Foils: Decodable {
        let dark: Foil?
        let light: Foil?

        subscript(kind: String) -> Foil? {
            kind == "light" ? light : dark
        }
    }

    /// A timing's keyframes: `[at, value…]` (CSS: the easing runs within each segment).
    struct Keyframes: Decodable {
        let frames: [[CGFloat]]?
        let from: CardPhotoStyleValue?
        let to: CardPhotoStyleValue?
    }

    struct Snow: Decodable {
        struct Dot: Decodable {
            let stops: [[CardPhotoStyleValue]]
        }

        struct Flake: Decodable {
            struct Arm: Decodable {
                let d: String
                let rotate: Double
            }

            let stroke: String
            let width: CGFloat
            let paths: [Arm]
        }

        let dot: Dot
        let flake1: Flake
        let flake2: Flake
        let flake3: Flake
    }

    let files: Files
    let gradients: [String: Gradient]
    let foil: Foils?
    /// The effects' timings and the snow's flakes: only the table's moving effects need them.
    let keyframes: [String: CardPhotoStyleKeyframesOrNote]
    let snow: Snow?
    let families: [String]
    let photoOnly: [String]
    let styles: [CardPhotoStyle]

    private enum CodingKeys: String, CodingKey {
        case files, gradients, foil, keyframes, snow, families, photoOnly, styles
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        files = try c.decode(Files.self, forKey: .files)
        // Each entry on its own, so one this build can't read leaves the rest.
        gradients = ((try? c.decode([String: CardPhotoStyleLenient<Gradient>].self, forKey: .gradients)) ?? [:])
            .compactMapValues(\.value)
        foil = try? c.decode(Foils.self, forKey: .foil)
        keyframes = (try? c.decode([String: CardPhotoStyleKeyframesOrNote].self, forKey: .keyframes)) ?? [:]
        snow = try? c.decode(Snow.self, forKey: .snow)
        families = (try? c.decode([String].self, forKey: .families)) ?? []
        photoOnly = (try? c.decode([String].self, forKey: .photoOnly)) ?? []
        styles = try c.decode([CardPhotoStyle].self, forKey: .styles)
    }

    /// The layer files' widths: the large for the table and pages, the small for lists.
    func size(small: Bool) -> Int {
        (small ? files.sizes.min() : files.sizes.max()) ?? (small ? 480 : 1440)
    }
}

/// A value, or nil where the table holds something this build can't read (a note beside the values).
struct CardPhotoStyleLenient<Value: Decodable>: Decodable {
    let value: Value?

    init(from decoder: any Decoder) throws {
        value = try? Value(from: decoder)
    }
}

/// A keyframes entry, or the note beside them.
enum CardPhotoStyleKeyframesOrNote: Decodable {
    case keyframes(CardPhotoStyleBook.Keyframes)
    case note

    init(from decoder: any Decoder) throws {
        if let frames = try? CardPhotoStyleBook.Keyframes(from: decoder) {
            self = .keyframes(frames)
        } else {
            self = .note
        }
    }

    var frames: CardPhotoStyleBook.Keyframes? {
        if case let .keyframes(frames) = self { return frames }
        return nil
    }
}

/// A number or a string, as the table's mixed arrays hold them (gradient stops, `from`/`to`).
enum CardPhotoStyleValue: Decodable, Hashable {
    case number(CGFloat)
    case text(String)
    case numbers([CGFloat])

    init(from decoder: any Decoder) throws {
        let one = try decoder.singleValueContainer()
        if let number = try? one.decode(CGFloat.self) {
            self = .number(number)
        } else if let text = try? one.decode(String.self) {
            self = .text(text)
        } else {
            self = try .numbers(one.decode([CGFloat].self))
        }
    }

    var number: CGFloat? {
        if case let .number(number) = self { return number }
        return nil
    }

    var text: String? {
        if case let .text(text) = self { return text }
        return nil
    }
}

/// One decorated style.
struct CardPhotoStyle: Decodable, Identifiable, Hashable {
    enum Shape: String, Decodable {
        case portrait, square, landscape, any
    }

    enum Fit: String, Decodable {
        case contain, cover
    }

    enum Mask: String, Decodable {
        case rect, arch, round
    }

    let id: String
    let name: String
    let family: String
    /// The frame a build or a reader that doesn't know this style draws instead.
    let fallback: String
    /// The table it opens on: `nostalgia` or `reverence`.
    let mood: String
    /// Whose art files it uses (Joy, Noel and Peace share Joy's).
    let art: String
    let shape: Shape
    let fit: Fit
    /// The face's colour until its back layer comes.
    let stock: String
    /// "Red Linen: Merry Christmas": what VoiceOver says of the front before the family line.
    let spoken: String
    let window: Window
    /// File stems by the photo's shape.
    let layers: [String: Layers]
    let words: [Word]
    let effects: [Effect]
    /// The paper grain's opacity; 0 for none.
    let grain: Double
    /// Gilded Word's three ids share a group, one tile named `groupName`, picked by `word`.
    let group: String?
    let groupName: String?
    let word: String?

    var frame: CardPhotoFrame {
        CardPhotoFrame(fallback)
    }

    /// The studio tile's name.
    var title: String {
        groupName ?? name
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
    }

    /// The shape its files and window are drawn for: its own, or the photo's nearest of 4:5, 1:1 and 4:3.
    func shapeKey(aspect: CGFloat) -> String {
        if shape != .any { return shape.rawValue }
        let shapes: [(String, CGFloat)] = [("portrait", 4 / 5), ("square", 1), ("landscape", 4 / 3)]
        let ratio = aspect > 0 ? aspect : 4 / 5
        return shapes.min { abs(log($0.1 / ratio)) < abs(log($1.1 / ratio)) }?.0 ?? "portrait"
    }

    struct Box: Decodable, Hashable {
        let x: CGFloat
        let y: CGFloat
        let w: CGFloat
        let h: CGFloat

        var rect: CGRect {
            CGRect(x: x, y: y, width: w, height: h)
        }
    }

    /// The photo window: its area, its outline, the photo's box per shape and, full-bleed, where it is cropped.
    struct Window: Decodable, Hashable {
        let area: Box
        let mask: Mask
        let boxes: [String: Box]
        let focus: [CGFloat]?
    }

    struct Layers: Decodable, Hashable {
        let back: String?
        let over: String?
    }

    /// One line of words (or a verse broken into lines, or the ring of names).
    struct Word: Decodable, Hashable {
        struct Fill: Decodable, Hashable {
            let color: String?
            /// `dark` or `light`.
            let foil: String?
            let gradient: String?
        }

        struct Shadow: Decodable, Hashable {
            let kind: String
            let x: CGFloat
            let y: CGFloat
            let blur: CGFloat
            let color: String
        }

        struct Span: Decodable, Hashable {
            let x: CGFloat
            let w: CGFloat
        }

        struct Fitting: Decodable, Hashable {
            let width: CGFloat
            let min: CGFloat
        }

        struct Run: Decodable, Hashable {
            let text: String
            let font: String?
            let weight: Int?
            let italic: Bool?
            let uppercase: Bool?
            let letterSpacing: CGFloat?
            let color: String?
            let sizeScale: CGFloat?
            let baselineShift: CGFloat?
            let padding: CGFloat?
        }

        struct Rotation: Decodable, Hashable {
            let angle: CGFloat
            let origin: [CGFloat]
        }

        struct Circle: Decodable, Hashable {
            let cx: CGFloat
            let cy: CGFloat
            let r: CGFloat
            let textLength: CGFloat
        }

        /// `words`, `family`, `year`, `verse` or `ring`.
        let role: String
        let text: String
        /// `script`, `serif` or `pen`.
        let font: String
        let weight: Int?
        let italic: Bool?
        let uppercase: Bool?
        let size: CGFloat
        /// In em, after every letter.
        let letterSpacing: CGFloat?
        /// The ring's spacing, in face units.
        let letterSpacingUnits: CGFloat?
        let fill: Fill
        let shadows: [Shadow]?
        let lineHeight: CGFloat?
        /// The top of its line box, and where its glyphs sit (measured in the board's browser).
        let top: CGFloat?
        let baseline: CGFloat?
        let align: String?
        let box: Span?
        let fit: Fitting?
        let runs: [Run]?
        let rotate: Rotation?
        /// A verse, broken into exactly these lines.
        let lines: [String]?
        /// What a family line that also prints the year prints without a caption.
        let withoutFamily: String?
        let path: Circle?
    }

    /// One effect, still everywhere but the card table. Which fields it carries depends on its type.
    struct Effect: Decodable, Hashable {
        struct Flake: Decodable, Hashable {
            struct Timing: Decodable, Hashable {
                let duration: Double
                let delay: Double
            }

            let left: CGFloat
            let size: CGFloat
            let opacity: Double
            /// `dot`, `flake1`, `flake2` or `flake3`.
            let kind: String
            let fall: Timing
            let sway: Timing
        }

        /// `snow`, `twinkle`, `glow`, `starTwinkle`, `windowGlow`, `ring`, `candle` or `foil`.
        let type: String
        let flakes: [Flake]?
        let cx: CGFloat?
        let cy: CGFloat?
        let rx: CGFloat?
        let ry: CGFloat?
        let r: CGFloat?
        let x: CGFloat?
        let y: CGFloat?
        let w: CGFloat?
        let h: CGFloat?
        let duration: Double?
        let delay: Double?
        let gradient: String?
        let color: String?
        let opacity: Double?
        let stroke: String?
        let width: CGFloat?
        let dash: [CGFloat]?
        /// `rays` or `warm`: a picture over the whole face.
        let sprite: String?
        /// `normal` or `softLight`.
        let blend: String?
    }
}

/// The bundled table, read once.
enum CardPhotoStyles {
    static let book: CardPhotoStyleBook? = {
        guard let url = Bundle.main.url(forResource: "CardPhotoStyles", withExtension: "json"),
              let data = try? Data(contentsOf: url)
        else { return nil }
        do {
            return try JSONDecoder().decode(CardPhotoStyleBook.self, from: data)
        } catch {
            assertionFailure("CardPhotoStyles.json: \(error)")
            return nil
        }
    }()

    /// Every style, in studio order.
    static var all: [CardPhotoStyle] {
        book?.styles ?? []
    }

    private static let byId: [String: CardPhotoStyle] = Dictionary(all.map { ($0.id, $0) }) { first, _ in first }

    /// The style with this id, when this build knows it.
    static func named(_ id: String?) -> CardPhotoStyle? {
        id.flatMap { byId[$0] }
    }

    /// The styles in the same group as this one (itself alone when it has none), in studio order.
    static func group(of style: CardPhotoStyle) -> [CardPhotoStyle] {
        guard let group = style.group else { return [style] }
        return all.filter { $0.group == group }
    }
}
