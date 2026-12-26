//
//  ScalesGlyph.swift
//  Pantopus
//
//  The scales of justice (Lucide "scale"), as the web and Android draw it. Apple's symbols have a weight under that name and no
//  scales, so `Icon` draws this one itself.
//

import SwiftUI

/// The scales on a 24-unit grid: a post on its foot, a beam and two pans.
struct ScalesGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = rect.width / 24
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * unit, y: rect.minY + y * unit)
        }
        var path = Path()
        path.move(to: point(12, 3))
        path.addLine(to: point(12, 21))
        path.move(to: point(7, 21))
        path.addLine(to: point(17, 21))
        path.move(to: point(3, 7))
        path.addLine(to: point(4, 7))
        path.addQuadCurve(to: point(12, 5), control: point(8.4, 6.9))
        path.addQuadCurve(to: point(20, 7), control: point(15.6, 6.9))
        path.addLine(to: point(21, 7))
        for x in [CGFloat(5), 19] {
            path.move(to: point(x, 7))
            path.addLine(to: point(x, 8))
            path.addLine(to: point(x + 3, 16))
            path.addQuadCurve(to: point(x - 3, 16), control: point(x, 18))
            path.addLine(to: point(x, 8))
        }
        return path
    }
}
