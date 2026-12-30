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
    /// Points on the screen.
    static let finger: CGFloat = 24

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

    /// The box around a finger's way over a photo drawn at `size`, never thinner than the finger. Nil for a tap, which is none.
    static func around(_ way: CGRect, in size: CGSize) -> CrewDayCover? {
        guard size.width > 0, size.height > 0, max(way.width, way.height) >= 8 else { return nil }
        let wide = way.insetBy(dx: min(0, (way.width - finger) / 2), dy: min(0, (way.height - finger) / 2))
        let box = wide.intersection(CGRect(origin: .zero, size: size))
        guard !box.isNull, box.width > 0, box.height > 0 else { return nil }
        return CrewDayCover(
            x: box.minX / size.width, y: box.minY / size.height, w: box.width / size.width, h: box.height / size.height
        ).changed()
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

/// Where a person is with the photos that wait: which one is in front, and what is drawn on it. Kept with the photos and not in
/// the page, which is built anew when an open Duo or an iPad is turned.
struct CrewDayPhotoLook {
    var shown = 0
    /// The photo that is being covered.
    var covering: UUID? {
        didSet { (boxes, chosen, earlier, isMoving) = ([], nil, [], false) }
    }

    private(set) var boxes: [CrewDayCover] = []
    private(set) var chosen: Int?
    /// The boxes before each step, for "Undo". Moving one box, however far, is one step.
    private(set) var earlier: [[CrewDayCover]] = []
    private var isMoving = false

    mutating func put(_ now: [CrewDayCover], choosing index: Int? = nil) {
        earlier.append(boxes)
        boxes = now
        choose(index)
    }

    mutating func choose(_ index: Int?) {
        (chosen, isMoving) = (index, false)
    }

    mutating func change(_ index: Int, _ by: (CrewDayCover) -> CrewDayCover) {
        guard boxes.indices.contains(index) else { return }
        if !isMoving { earlier.append(boxes) }
        isMoving = true
        boxes[index] = by(boxes[index])
    }

    mutating func undo() {
        guard let before = earlier.popLast() else { return }
        boxes = before
        choose(nil)
    }
}
