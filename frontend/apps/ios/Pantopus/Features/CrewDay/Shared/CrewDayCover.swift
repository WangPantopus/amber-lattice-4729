//
//  CrewDayCover.swift
//  Pantopus
//
//  Solid boxes over parts of a photo. What is under one isn't in the new picture any more: it is drawn and written anew on
//  this phone, and the first picture goes nowhere.
//

import UIKit

/// A box over a photo, each number a part of its width or height, 0 to 1.
struct CrewDayCover: Hashable {
    static let least: CGFloat = 0.02
    static let middle = CrewDayCover(x: 0.4, y: 0.4, w: 0.2, h: 0.2)

    var x: CGFloat
    var y: CGFloat
    var w: CGFloat
    var h: CGFloat

    /// Moved, or made larger or smaller, and still inside the photo.
    func changed(x: CGFloat = 0, y: CGFloat = 0, w: CGFloat = 0, h: CGFloat = 0) -> CrewDayCover {
        let wide = min(1, max(Self.least, self.w + w))
        let high = min(1, max(Self.least, self.h + h))
        return CrewDayCover(x: min(1 - wide, max(0, self.x + x)), y: min(1 - high, max(0, self.y + y)), w: wide, h: high)
    }

    func holds(_ point: CGPoint, in size: CGSize) -> Bool {
        rect(in: size).contains(point)
    }

    func rect(in size: CGSize) -> CGRect {
        CGRect(x: x * size.width, y: y * size.height, width: w * size.width, height: h * size.height)
    }

    /// The box between two points of a photo drawn at `size`; nil for a tap, which is none.
    static func between(_ first: CGPoint, _ last: CGPoint, in size: CGSize) -> CrewDayCover? {
        guard size.width > 0, size.height > 0 else { return nil }
        let part = { (value: CGFloat, whole: CGFloat) in min(1, max(0, value / whole)) }
        let (left, right) = (part(min(first.x, last.x), size.width), part(max(first.x, last.x), size.width))
        let (top, bottom) = (part(min(first.y, last.y), size.height), part(max(first.y, last.y), size.height))
        guard right - left >= least || bottom - top >= least else { return nil }
        return CrewDayCover(x: left, y: top, w: right - left, h: bottom - top).changed()
    }

    /// The photo as it is seen, with its boxes, as a new picture. Nil when this phone couldn't make it.
    nonisolated static func drawn(_ boxes: [CrewDayCover], on jpeg: Data) -> Data? {
        guard let image = UIImage(data: jpeg) else { return nil }
        let size = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        guard size.width >= 1, size.height >= 1 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.92) { context in
            image.draw(in: CGRect(origin: .zero, size: size))
            UIColor.black.setFill()
            // To whole pixels outward: no half-covered edge.
            for box in boxes {
                context.fill(box.rect(in: size).integral, blendMode: .copy)
            }
        }
    }
}
