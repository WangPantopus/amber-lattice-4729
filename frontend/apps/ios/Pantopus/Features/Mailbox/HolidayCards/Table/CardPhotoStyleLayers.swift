//
//  CardPhotoStyleLayers.swift
//  Pantopus
//
//  A photo style's art (photo styles, 2026-11-30): the layer under the photo and the one over it, transparent WebP the
//  website serves at `/cards/photo-styles/{stem}-{size}.webp`, the stems named per photo shape in styles.json (never
//  made from the id), loaded the way card pictures are and kept in the same cache. The small size for a list, the
//  mantel and the studio's row; the large for the table, its larger view, Look it over, Sent's page and the joined
//  card. Glory's rays and warmth are two more pictures. Until a layer comes the face draws its stock colour, the photo
//  and the words: never a broken picture.
//

import UIKit

/// A style's pictures at one size; nil while one hasn't come (or the style has none).
struct CardPhotoStyleLayerPair: Equatable {
    var back: UIImage?
    var over: UIImage?
    /// Effect pictures by sprite name (Glory's `rays` and `warm`).
    var sprites: [String: UIImage] = [:]

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.back === rhs.back && lhs.over === rhs.over && lhs.sprites.keys == rhs.sprites.keys
            && lhs.sprites.allSatisfy { key, image in rhs.sprites[key] === image }
    }
}

@MainActor
enum CardPhotoStyleLayers {
    /// A style's file stems at a photo shape: its back and over layers, and its effect pictures by name.
    struct Stems {
        let back: String?
        let over: String?
        let sprites: [String: String]
    }

    static func stems(_ style: CardPhotoStyle, shape: String) -> Stems {
        let layers = style.layers[shape] ?? style.layers.values.first
        var sprites: [String: String] = [:]
        for effect in style.effects {
            if let sprite = effect.sprite { sprites[sprite] = "\(style.art)-fx-\(sprite)" }
        }
        return Stems(back: layers?.back, over: layers?.over, sprites: sprites)
    }

    /// The pictures last loaded for a style at a shape and size: a face made again (on the table, every frame) finds
    /// them at once. Let go under memory pressure.
    private final class Kept {
        let pair: CardPhotoStyleLayerPair

        init(_ pair: CardPhotoStyleLayerPair) {
            self.pair = pair
        }
    }

    private static let kept = NSCache<NSString, Kept>()

    private static func key(_ style: CardPhotoStyle, shape: String, small: Bool) -> NSString {
        "\(style.id) \(shape) \(small)" as NSString
    }

    /// The pictures already at hand (the app's cache), so a face shown again draws them at once.
    static func cached(_ style: CardPhotoStyle, shape: String, small: Bool) -> CardPhotoStyleLayerPair {
        if let held = kept.object(forKey: key(style, shape: shape, small: small)) { return held.pair }
        let stems = stems(style, shape: shape)
        func cached(_ stem: String?) -> UIImage? {
            url(stem, small: small).flatMap { PantopusImagePipeline.shared.cachedImage(for: $0) }
        }
        return CardPhotoStyleLayerPair(
            back: cached(stems.back),
            over: cached(stems.over),
            sprites: stems.sprites.compactMapValues { cached($0) }
        )
    }

    /// The pictures from the cache or the website; one that can't load stays nil.
    static func load(_ style: CardPhotoStyle, shape: String, small: Bool) async -> CardPhotoStyleLayerPair {
        let stems = stems(style, shape: shape)
        async let back = image(url(stems.back, small: small))
        async let over = image(url(stems.over, small: small))
        var sprites: [String: UIImage] = [:]
        for (name, stem) in stems.sprites {
            if let picture = await image(url(stem, small: small)) { sprites[name] = picture }
        }
        let pair = await CardPhotoStyleLayerPair(back: back, over: over, sprites: sprites)
        let complete = (stems.back == nil || pair.back != nil) && (stems.over == nil || pair.over != nil)
            && pair.sprites.count == stems.sprites.count
        if complete { kept.setObject(Kept(pair), forKey: key(style, shape: shape, small: small)) }
        return pair
    }

    private static func image(_ url: URL?) async -> UIImage? {
        guard let url else { return nil }
        return await PantopusImagePipeline.shared.image(for: url)
    }

    /// Where the website keeps a picture: `{base}{stem}-{size}.webp` on this build's web origin. Nil for no picture.
    static func url(_ stem: String?, small: Bool) -> URL? {
        guard let stem, let book = CardPhotoStyles.book,
              stem.range(of: #"^[a-z0-9][a-z0-9-]{0,63}$"#, options: .regularExpression) != nil else { return nil }
        let path = "\(book.files.base)\(stem)-\(book.size(small: small)).webp"
        return URL(string: InviteLinks.publicPageURLString(path: path))
    }
}
